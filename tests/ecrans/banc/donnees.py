"""Données et comptes fictifs des parcours d'écran, pour un bench Frappe de développement.

Depuis le dossier `sites` du bench :
    ../env/bin/python <dépôt>/tests/ecrans/banc/donnees.py gestion-dev /chemin/hors-depot/comptes.json [--courriel]

Le fichier des comptes est celui que lit EMELA_COMPTES. Les mots de passe sont tirés ici, écrits en 600, jamais
affichés. Relancé, le script garde les comptes et ôte ce que les parcours précédents ont laissé.
"""

import json
import os
import secrets
import sys
from pathlib import Path

import frappe
from frappe.installer import update_site_config
from frappe.utils.password import update_password

COURRIEL = "--courriel" in sys.argv
if len(sys.argv) != 3 + COURRIEL:
    sys.exit(__doc__)
SITE, COMPTES = sys.argv[1], Path(sys.argv[2]).resolve()
if not SITE.endswith(("-dev", "-test")):
    sys.exit("Refusé : ces données ne vont que sur un site de développement, « …-dev » ou « …-test ».")
if any((dossier / ".git").exists() for dossier in COMPTES.parents):
    sys.exit("Refusé : le fichier des comptes porte des mots de passe, il reste hors de tout dépôt.")

SOCIETE = "Universite LaNEM"
FERIES = "RF-G 2026-2027"
CONGE = "Congé annuel"
ESSAI_CONGE = "Parcours d’écran"  # le motif posé par conges.spec.ts
ESSAI_CONTRAT = "Parcours%"  # le profil de paie posé par contrats.spec.ts

frappe.init(site=SITE)
frappe.connect()
frappe.flags.mute_emails = True
comptes = json.loads(COMPTES.read_text()) if COMPTES.exists() else {}


def creer(doctype, **champs):
    doc = frappe.get_doc({"doctype": doctype, **champs})
    # Le calendrier des congés se choisit à deux (MANDAT-G27) : ici, l'accord est donné.
    doc.flags.two_people = doctype == "Holiday List" or "holiday_list" in champs
    return doc.insert(ignore_permissions=True)


def adresse(cle):
    return f"rf-g-{cle}@exemple.test"


def poser_mot_de_passe(cle):
    comptes.setdefault(cle, "Rf-" + secrets.token_urlsafe(18) + "-9z")
    update_password(adresse(cle), comptes[cle])


def compte(cle, nom, *roles):
    if not frappe.db.exists("User", adresse(cle)):
        frappe.flags.in_import = True  # le site limite le nombre de comptes créés par heure
        creer("User", email=adresse(cle), first_name="Rf-g", last_name=nom, send_welcome_email=0, enabled=1)
        frappe.flags.in_import = False
    frappe.get_doc("User", adresse(cle)).add_roles(*roles)
    poser_mot_de_passe(cle)


def salarie(cle, nom, rang, *roles, responsable=None):
    """Un compte relié à sa fiche d'employé."""
    compte(cle, nom, "Employee", *roles)
    fiche = frappe.db.get_value("Employee", {"user_id": adresse(cle)})
    return fiche or creer(
        "Employee",
        custom_person_id=f"PERS-{90000 + rang:05d}",
        first_name="Rf-g",
        last_name=nom,
        gender="Female",
        date_of_birth="1990-01-01",
        date_of_joining="2024-01-15",
        company=SOCIETE,
        status="Active",
        user_id=adresse(cle),
        reports_to=responsable,
        holiday_list=FERIES,
        # Coché, ce champ limite le compte à sa seule fiche : un gestionnaire RH ne verrait personne.
        create_user_permission=0 if {"HR User", "HR Manager"} & {*roles} else 1,
    ).name


# --- Ce que les parcours précédents ont laissé ---
for nom in frappe.get_all("Leave Application", {"description": ESSAI_CONGE}, pluck="name"):
    demande = frappe.get_doc("Leave Application", nom)
    if demande.docstatus == 1:
        demande.cancel()
    frappe.delete_doc("Leave Application", nom, force=1, ignore_permissions=True)
for nom in frappe.get_all(
    "Localized Contract", {"payroll_profile": ["like", ESSAI_CONTRAT]}, order_by="creation desc", pluck="name"
):
    frappe.db.delete("Avenant", {"contract": nom})  # le numéro du contrat resservira : ses avenants passeraient au suivant
    frappe.delete_doc("Localized Contract", nom, force=1, ignore_permissions=True)

# --- L'équipe ---
if not frappe.db.exists("Holiday List", FERIES):
    creer("Holiday List", holiday_list_name=FERIES, from_date="2026-01-01", to_date="2027-12-31")
direction = salarie("direction", "Direction", 1, "Director")
salarie("rh", "Ressources", 2, "HR User", "HR Manager", responsable=direction)
salarie("paie", "Paie", 3, "Payment User", responsable=direction)
responsable = salarie("responsable", "Responsable", 5, responsable=direction)
employe = salarie("salarie", "Salarie", 6, responsable=responsable)
salarie("autre", "Autre", 7, responsable=direction)

# --- Des droits à congé, pour deux ans ---
for personne in (employe, responsable):
    for annee in ("2026", "2027"):
        debut = f"{annee}-01-01"
        if not frappe.db.exists("Leave Allocation", {"employee": personne, "from_date": debut, "docstatus": 1}):
            creer(
                "Leave Allocation",
                employee=personne,
                leave_type=CONGE,
                from_date=debut,
                to_date=f"{annee}-12-31",
                new_leaves_allocated=24,
            ).submit()

# Un congé du salarié : chacun-le-sien.spec.ts prouve qu'un compte RH ne le voit pas dans son propre espace.
if not frappe.db.exists("Leave Application", {"employee": employe, "from_date": "2027-12-01", "docstatus": ["<", 2]}):
    creer(
        "Leave Application",
        employee=employe,
        leave_type=CONGE,
        from_date="2027-12-01",
        to_date="2027-12-02",
        status="Open",
    )

# --- Une ligne de chaque sorte, pour que pages.spec.ts mesure des listes remplies ---
for doctype, champs in (
    ("Acompte", {"amount": 50000, "request_date": "2026-11-16", "repayment_month": "12", "repayment_year": "2026"}),
    ("Note De Frais", {"expense_date": "2026-11-06", "category": "Transport", "amount": 12500}),
    ("Heures Supplementaires", {"period_month": "11", "period_year": "2026", "h_41_48": 4}),
    ("Attestation", {"attestation_type": "Travail", "request_date": "2026-11-07"}),
):
    if not frappe.db.exists(doctype, {"employee": employe}):
        creer(doctype, employee=employe, **champs)
if not frappe.db.exists("Onboarding Request", {"candidate_name": "Rf-g Candidate"}):
    creer("Onboarding Request", candidate_name="Rf-g Candidate", status="Demande")
if not frappe.db.exists("Beneficiaire Externe", {"nom_complet": "Rf-g Prestataire"}):
    creer(
        "Beneficiaire Externe",
        type_beneficiaire="Prestataire",
        nom_complet="Rf-g Prestataire",
        ifu="0000000000000",
        statut_beneficiaire="Actif",
    )
prestataire = frappe.db.get_value("Beneficiaire Externe", {"nom_complet": "Rf-g Prestataire"})
if not frappe.db.exists("Facture Externe", {"beneficiaire": prestataire}):
    creer(
        "Facture Externe",
        beneficiaire=prestataire,
        montant=150000,
        periode="Novembre 2026",
        date_facture="2026-11-30",
        statut="Soumise",
    )
if not frappe.db.exists("HR Letter", {"employee": employe}):
    from benin_hr.api.courriers_rh import create_letter_from_template, diffuser_lettre, signer_lettre, valider_lettre

    modele = frappe.get_all("HR Letter Template", pluck="name", limit=1)[0]
    lettre = create_letter_from_template(modele, employe)["name"]
    for geste in (valider_lettre, signer_lettre, diffuser_lettre):
        geste(lettre)

# --- L'administrateur, et celui qui ouvre les accès ---
salarie("admin", "Admin", 38, "System Manager")   # rouvrir revient à une autre personne : il y faut deux dossiers
compte("gestion", "Gestion", "Gestion SM")

# --- comptes.spec.ts : un second administrateur, et trois comptes qu'on retire, ferme et rouvre ---
salarie("admin2", "Second admin", 39, "System Manager")
compte("oublieux", "Oublieux", "Payment User")
compte("partant", "Partant", "HR User", "Payroll User")
compte("endormi", "Endormi", "HR User")
for cle in ("oublieux", "partant", "endormi"):
    frappe.db.set_value("User", adresse(cle), {"enabled": 1, "reset_password_key": ""})
    frappe.db.delete("Access Review", {"account": adresse(cle)})
    frappe.clear_cache(user=adresse(cle))
frappe.db.sql(
    "update tabUser set creation = '2026-01-05', last_login = null, last_active = null where name = %s", adresse("endormi")
)
frappe.cache.delete_keys("mot-de-passe:")
# Le lien du courriel mène ici. Le courriel, lui, n'est réglé que pendant le parcours, vers une boîte de la machine.
update_site_config("password_page_url", "http://127.0.0.1:4321/mot-de-passe")
# Un site « -dev » est muet. Le parcours du mot de passe a besoin d'un vrai départ : `--courriel` lève le silence, si aucun
# compte ne mène hors de la machine. Sans l'option, le silence revient.
dehors = frappe.get_all("Email Account", {"enable_outgoing": 1, "smtp_server": ["!=", "127.0.0.1"]}, pluck="name")
assert not dehors, f"ces comptes de courriel sortent de la machine : {dehors}"
update_site_config("mute_emails", 0 if COURRIEL else 1)
for nom in frappe.get_all("Email Account", {"enable_outgoing": 1, "name": ["!=", "Parcours"]}, pluck="name", limit=1):
    frappe.db.set_value("Email Account", nom, "default_outgoing", 0 if COURRIEL else 1)  # celui du banc ne mène à rien
if not frappe.db.exists("Email Account", "Parcours"):
    creer(
        "Email Account", email_account_name="Parcours", email_id="parcours@exemple.test", enable_outgoing=0,
        smtp_server="127.0.0.1", smtp_port="8025", no_smtp_authentication=1,
    )
# par la base : la fiche vérifierait la boîte, qui n'est ouverte que pendant le parcours
frappe.db.set_value("Email Account", "Parcours", {"enable_outgoing": COURRIEL, "default_outgoing": COURRIEL})

# --- La paie : ceux qui valident, et quatre salariés payés à part, que les autres parcours ne touchent pas ---
salarie("finance", "Finance", 30, "Payment Manager", responsable=direction)
compte("compta", "Comptable", "Accounts User")
payes = {
    "paye": salarie("paye", "Paye", 31, responsable=direction),
    "collegue": salarie("collegue", "Collegue", 32, responsable=direction),
}
for cle, nom, rang in (("fini", "Contrat fini", 33), ("nu", "Sans contrat", 34)):
    payes[cle] = frappe.db.get_value("Employee", {"last_name": nom, "first_name": "Rf-g"}) or creer(
        "Employee",
        custom_person_id=f"PERS-{90000 + rang:05d}",
        first_name="Rf-g",
        last_name=nom,
        gender="Female",
        date_of_birth="1990-01-01",
        date_of_joining="2024-01-15",
        company=SOCIETE,
        status="Active",
        holiday_list=FERIES,
    ).name

# --- Deux mois au compte rendu posé d'avance, pour voir ce que le banc ne produit pas : plus de dix personnes,
#     un code que l'écran ne connaît pas, un acompte trop gros ; puis un mois où il n'y a rien à dire.
#     En 2028 : aucun parcours ne conduit ces mois-là. ---
RIEN = {
    "at": "2026-12-30 08:00:00", "by": adresse("paie"), "created": 3, "updated": 0, "removed": 0,
    "skipped": [], "warnings": [], "vacataires": [], "deferred_acomptes": [], "carried_acomptes": [],
    "unpaid_overtime": [], "pay_changes": [], "previous_month": None,
}  # fmt: skip
UNE = {"employee": payes["nu"], "employee_name": "Rf-g Sans contrat"}
CHARGE = {
    **RIEN,
    "skipped": [
        {"employee": f"EMP-9{n:04d}", "employee_name": f"Rf-g Personne {n}", "code": "NO_CONTRACT", "reason": "Aucun contrat"}
        for n in range(1, 13)
    ] + [{**UNE, "code": "CODE_NOUVEAU", "reason": "Une raison que l’écran ne connaît pas encore"}],
    "deferred_acomptes": [
        {**UNE, "acompte": "ACPT-ESSAI-1", "code": "QUOTA", "due": "2028-10", "reason": "Quotité", "amount": 900000,
         "exceeds_quota": True, "last_pay": True},
        {**UNE, "acompte": "ACPT-ESSAI-2", "code": "QUOTA", "due": "2028-10", "exceeds_quota": True, "last_pay": False},
    ],
    "unpaid_overtime": [{**UNE, "overtime": "HS-ESSAI-1", "period": "2028-09"}],
}  # fmt: skip
for mois, compte_rendu in (("10", CHARGE), ("11", RIEN)):
    cle_mois = {"period_year": "2028", "period_month": mois, "status": ["!=", "Annulee"]}
    campagne = frappe.db.get_value("Payroll Run", cle_mois) or creer(
        "Payroll Run", company=SOCIETE, period_year="2028", period_month=mois, status="Preparation"
    ).name
    frappe.db.set_value("Payroll Run", campagne, "generation_report", json.dumps(compte_rendu, ensure_ascii=False))

# --- Deux comptes ouverts par `provision_user`, comme en service : le dossier d'abord, à la même adresse ---
from benin_hr.api.provisioning import provision_user  # noqa: E402  (se lit une fois le site ouvert)

for cle, nom, rang, role in (
    ("gestrh", "Gestionnaire", 20, "HR User"),
    ("gestpaie", "Gestion paie", 21, "Payroll User"),
):
    fiche = frappe.db.get_value("Employee", {"company_email": adresse(cle)}) or creer(
        "Employee",
        custom_person_id=f"PERS-{90000 + rang:05d}",
        first_name="Rf-g",
        last_name=nom,
        gender="Female",
        date_of_birth="1990-01-01",
        date_of_joining="2024-01-15",
        company=SOCIETE,
        status="Active",
        company_email=adresse(cle),
        holiday_list=FERIES,
        create_user_permission=0,
    ).name
    frappe.set_user(adresse("gestion"))
    provision_user(adresse(cle), f"Rf-g {nom}", ["Employee", role], employee=fiche)
    frappe.set_user("Administrator")
    poser_mot_de_passe(cle)

# --- Un contrat actif, et deux campagnes générées d'un bulletin ---
if not frappe.db.exists("Localized Contract", {"employee": employe, "status": "Actif"}):
    contrat = creer(
        "Localized Contract",
        employee=employe,
        contract_type="CDI",
        start_date="2024-01-15",
        base_salary=250000,
        payroll_profile="Administratif",
        status="Brouillon",
    )
    contrat.status = "Actif"
    contrat.save(ignore_permissions=True)

# Le contrat de « fini » s'arrête en février 2027 : le compte rendu de ce mois le signale.
for cle, base, fin in (("paye", 300000, None), ("collegue", 420000, None), ("fini", 250000, "2027-02-15")):
    if not frappe.db.exists("Localized Contract", {"employee": payes[cle]}):
        contrat = creer(
            "Localized Contract",
            employee=payes[cle],
            contract_type="CDD" if fin else "CDI",
            start_date="2026-01-05",
            end_date=fin,
            base_salary=base,
            payroll_profile="Administratif",
            status="Brouillon",
        )
        contrat.status = "Actif"
        contrat.save(ignore_permissions=True)
# Payés en août 2027 seulement, calcul.spec.ts : arrivée le 12, partie le 20, trois jours sans solde,
# et une personne dont le départ se demande à l'écran. Tous à 300 000 F.
for cle, nom, rang, debut, fin in (("entree", "Entree", 70, "2027-08-12", "2027-08-31"), ("sortie", "Sortie", 71, "2027-08-01", "2027-08-20"),
                                   ("absente", "Absente", 72, "2027-08-01", "2027-08-31"), ("partante", "Partante", 73, "2027-08-01", "2027-08-31")):
    fiche = salarie(cle, nom, rang, responsable=direction)
    frappe.db.set_value("Employee", fiche, "date_of_joining", debut)
    if not frappe.db.exists("Localized Contract", {"employee": fiche}):
        contrat = creer("Localized Contract", employee=fiche, contract_type="CDD", start_date=debut, end_date=fin, base_salary=300000,
                        payroll_profile="Administratif", status="Brouillon")
        contrat.status = "Actif"
        contrat.save(ignore_permissions=True)
    if cle == "absente" and not frappe.db.exists("Leave Application", {"employee": fiche, "docstatus": 1}):
        creer("Leave Application", employee=fiche, leave_type="Leave Without Pay", from_date="2027-08-10", to_date="2027-08-12", status="Approved",
              leave_approver=adresse("direction"), description="RF-G26").submit()
# Payé à partir de décembre 2027 seulement : paie-retenues.spec.ts lui retient une pension et un prêt.
retenu = salarie("retenu", "Retenu", 35, responsable=direction)
frappe.db.set_value("Employee", retenu, "salary_mode", "Cash")
if not frappe.db.exists("Localized Contract", {"employee": retenu}):
    contrat = creer(
        "Localized Contract",
        employee=retenu,
        contract_type="CDI",
        start_date="2027-12-01",
        base_salary=200000,
        payroll_profile="Administratif",
        status="Brouillon",
    )
    contrat.status = "Actif"
    contrat.save(ignore_permissions=True)
# Part et revient à chaque passage de departs.spec.ts ; absences.spec.ts et augmentations.spec.ts la prennent avant.
sortant = salarie("sortant", "Sortant", 36, responsable=direction)
frappe.db.set_value("Employee", sortant, "salary_mode", "Cash")
if not frappe.db.exists("Localized Contract", {"employee": sortant}):
    contrat = creer(
        "Localized Contract",
        employee=sortant,
        contract_type="CDI",
        start_date="2026-01-05",
        base_salary=300000,
        payroll_profile="Administratif",
        status="Brouillon",
    )
    contrat.status = "Actif"
    contrat.save(ignore_permissions=True)
# augmentations.spec.ts l'augmente : elle retrouve son salaire d'avant, sinon le passage suivant trouve la date prise.
revisions = frappe.get_all("Revision Salariale Ligne", {"employee": sortant}, pluck="parent")
frappe.db.delete("Revision Salariale Ligne", {"parent": ["in", revisions or [""]]})
frappe.db.delete("Revision Salariale", {"name": ["in", revisions or [""]]})
frappe.db.delete("Avenant", {"employee": sortant})
frappe.db.set_value("Localized Contract", {"employee": sortant}, "base_salary", 300000)
frappe.db.set_value("Employee", sortant, "custom_salary_category", "Employe")
if not frappe.db.exists("Prime Group", "Rf-g Encadrement"):
    creer("Prime Group", group_name="Rf-g Encadrement", members=[{"employee": payes["collegue"]}])
# Les primes posées par paie-primes.spec.ts : une par passage, elles s'empileraient.
for nom in frappe.get_all("Prime Assignment", {"target_employee": ["in", list(payes.values())]}, pluck="name"):
    frappe.delete_doc("Prime Assignment", nom, force=1, ignore_permissions=True)

for mois in ("09", "11"):
    if frappe.db.exists("Payroll Run", {"period_year": "2026", "period_month": mois, "status": ["!=", "Annulee"]}):
        continue
    campagne = creer("Payroll Run", period_month=mois, period_year="2026", company=SOCIETE, status="Preparation")
    bulletin = creer("Payroll Slip", payroll_run=campagne.name, employee=employe, gross_salary=250000)
    # Le cycle de paie n'est pas l'objet de ces parcours : l'état final est posé directement.
    frappe.db.set_value(
        "Payroll Run",
        campagne.name,
        {
            "status": "Generee",
            "total_gross": bulletin.gross_salary,
            "total_net": bulletin.net_salary,
            "total_employer_cost": bulletin.employer_total_cost,
        },
    )

# --- Le paiement : dix-sept personnes qui ne travaillent qu'en mars 2027, pour les parcours de paiement.spec.ts ---
MARS = ("2027-03-01", "2027-03-31")
A_PAYER = (
    [(f"Cheque {n:02d}", {"salary_mode": "Cheque"}) for n in range(1, 11)]
    + [(f"Virement {n}", {"salary_mode": "Bank", "bank_name": f"Banque d’essai {'A' if n < 3 else 'B'}",
                          "bank_ac_no": f"ESSAI-000{n}"}) for n in range(1, 4)]
    + [(f"Mobile {n}", {"salary_mode": "Mobile Money", "custom_mobile_money_operator": "MTN",
                        "custom_mobile_money_number": f"019700000{n}"}) for n in range(1, 3)]
    + [("Especes", {"salary_mode": "Cash"}), ("Incomplet", {"salary_mode": "Bank"})]
)  # fmt: skip
for rang, (nom, coordonnees) in enumerate(A_PAYER):
    fiche = frappe.db.get_value("Employee", {"last_name": nom, "first_name": "Rf-g"}) or creer(
        "Employee",
        custom_person_id=f"PERS-{90050 + rang:05d}",
        first_name="Rf-g",
        last_name=nom,
        gender="Female",
        date_of_birth="1990-01-01",
        date_of_joining=MARS[0],
        relieving_date=MARS[1],
        company=SOCIETE,
        status="Active",
        holiday_list=FERIES,
        create_user_permission=0,
    ).name
    frappe.db.set_value("Employee", fiche, {"bank_name": None, "bank_ac_no": None, "iban": None, **coordonnees})
    if not frappe.db.exists("Localized Contract", {"employee": fiche}):
        contrat = creer(
            "Localized Contract",
            employee=fiche,
            contract_type="CDD",
            start_date=MARS[0],
            end_date=MARS[1],
            base_salary=100000 + 10000 * rang,
            payroll_profile="Administratif",
            status="Brouillon",
        )
        contrat.status = "Actif"
        contrat.save(ignore_permissions=True)
# --- Le premier jour (premier-jour.spec.ts) : une personne payée par Celtiis, en novembre 2026 seulement ---
NOVEMBRE = ("2026-11-01", "2026-11-30")
celtiis = frappe.db.get_value("Employee", {"first_name": "Rf-g", "last_name": "Celtiis"}) or creer(
    "Employee", custom_person_id="PERS-90095", first_name="Rf-g", last_name="Celtiis", gender="Female", date_of_birth="1990-01-01",
    date_of_joining=NOVEMBRE[0], relieving_date=NOVEMBRE[1], company=SOCIETE, status="Active", holiday_list=FERIES, create_user_permission=0,
).name
frappe.db.set_value("Employee", celtiis, {"salary_mode": "Mobile Money", "custom_mobile_money_operator": "Celtiis", "custom_mobile_money_number": "0140000095"})
if not frappe.db.exists("Localized Contract", {"employee": celtiis}):
    contrat = creer("Localized Contract", employee=celtiis, contract_type="CDI", start_date=NOVEMBRE[0], base_salary=100000,
                    payroll_profile="Administratif", status="Brouillon")
    contrat.status = "Actif"
    contrat.save(ignore_permissions=True)
# --- Les vacataires (vacataires.spec.ts). Leurs dossiers, heures, notes et paiements d'avant s'en vont : un parcours
#     engage de vraies personnes, et une heure payée ne se saisit pas deux fois. ---
from benin_hr.hr_localization.doctype.vacation_course_type.vacation_course_type import deliver_course_types  # noqa: E402

deliver_course_types()
personnes = frappe.get_all("Beneficiaire Externe", {"nom_complet": ["like", "Rf-g Vac%"]}, pluck="name")
notes = frappe.get_all("Facture Externe", {"beneficiaire": ["in", personnes]}, ["name", "purchase_invoice", "payment_journal_entry"])
for doctype, champ in (("Journal Entry", "payment_journal_entry"), ("Purchase Invoice", "purchase_invoice")):
    for nom in {n[champ] for n in notes if n[champ]}:
        frappe.db.delete("GL Entry", {"voucher_no": nom})
        frappe.db.delete("Payment Ledger Entry", {"voucher_no": nom})
        for enfant in (doctype + " Account", doctype + " Item", "Purchase Taxes and Charges"):
            if frappe.db.table_exists(enfant):
                frappe.db.delete(enfant, {"parent": nom})
        frappe.db.delete(doctype, {"name": nom})
frappe.db.delete("Vacation Payment Document", {"fee_note": ["in", [n.name for n in notes]]})
frappe.db.delete("Facture Externe", {"beneficiaire": ["in", personnes]})
frappe.db.delete("Campus Session", {"person_id": ["like", "PERS-9004_"]})  # ce que le faux campus a envoyé (vacataires-campus.spec.ts)
etats = frappe.get_all("Service Fait", {"beneficiary": ["in", personnes]}, pluck="name")
frappe.db.delete("Service Fait Line", {"parent": ["in", etats]})
frappe.db.delete("Service Fait", {"name": ["in", etats]})
frappe.db.delete("Beneficiaire Externe", {"name": ["in", personnes]})
frappe.db.delete("Employee", {"first_name": ["like", "Rf-g Vac%"]})
frappe.db.delete("Payroll Transfer Order")
# Ce que les parcours ont payé à la CNSS et aux impôts : une quittance jointe ne se défait plus, et le mois resterait soldé.
for paye in frappe.get_all("Paiement Organisme", ["name", "journal_entry", "reversal_entry"]):
    for ecriture in filter(None, (paye.journal_entry, paye.reversal_entry)):
        frappe.db.delete("GL Entry", {"voucher_no": ecriture})
        frappe.db.delete("Journal Entry Account", {"parent": ecriture})
        frappe.db.delete("Journal Entry", {"name": ecriture})
    frappe.db.delete("File", {"attached_to_doctype": "Paiement Organisme", "attached_to_name": paye.name})
    frappe.db.delete("Paiement Organisme", {"name": paye.name})
# L'écriture faite au bureau par organismes.spec.ts : détachée, elle se proposerait encore au passage suivant.
for ecriture in frappe.get_all("Journal Entry", {"cheque_no": "VIR-FICTIF-BUREAU"}, pluck="name"):
    frappe.db.delete("GL Entry", {"voucher_no": ecriture})
    frappe.db.delete("Payment Ledger Entry", {"voucher_no": ecriture})
    frappe.db.delete("Journal Entry Account", {"parent": ecriture})
    frappe.db.delete("Journal Entry", {"name": ecriture})

# Un seul rôle chacun : un profil de l'écran en couvre plusieurs, et le serveur n'admet pas les mêmes partout.
compte("rolepayment", "Payment User", "Payment User")
compte("rolepayroll", "Payroll User", "Payroll User")
compte("rolechef", "Accounts Manager", "Accounts Manager")

# Cinq personnes tiennent cinq rôles, et personne n'en tient deux.
# Reliée à son dossier, comme une vraie directrice RH : ERPNext lui ajoute alors « Employee », et « Courriers » s'ouvre (A-379).
salarie("drh", "Direction RH", 90, "HR Manager", responsable=direction)
compte("chefcompta", "Chef comptable", "Accounts User", "Accounts Manager")
FILIERES = {}
for cle, nom, rang in (("filiere", "Informatique", 40), ("filiere2", "Droit", 41)):
    salarie(cle, f"Responsable {nom}", rang, "Responsable de filiere", responsable=direction)
    champs = {"department_name": f"Rf-g {nom}", "company": SOCIETE}
    FILIERES[cle] = frappe.db.get_value("Department", champs) or creer("Department", **champs).name
    if not frappe.db.exists("Vacation Certifier", {"department": FILIERES[cle], "person": adresse(cle)}):
        creer("Vacation Certifier", department=FILIERES[cle], person=adresse(cle), from_date="2026-01-01")
# Des tarifs FICTIFS : la grille est une décision de l'université. Celui des parcours (« Rf-g… ») repart de rien.
frappe.db.delete("Vacation Rate", {"grade": ["like", "Rf-g%"]})
for nature, tarif in (("CM", 10000), ("TD", 7000), ("TP", 5000)):
    creer("Vacation Rate", session_kind=nature, grade="Rf-g Docteur", hourly_rate=tarif, effective_from="2026-01-01")


def vacataire(cle, nom, rang, filiere="filiere", **coordonnees):
    """Un vacataire et sa fiche de paiement. Son compte ouvre son espace, et rien d'autre."""
    compte(cle, nom, "Employee")
    creer(
        "Employee",
        custom_person_id=f"PERS-{90000 + rang:05d}",
        custom_affiliation_type="instructor_vacataire",
        first_name=f"Rf-g {nom}",
        last_name="",
        gender="Female",
        date_of_birth="1985-04-12",
        date_of_joining="2026-01-05",
        contract_end_date="2027-07-31",
        company=SOCIETE,
        status="Active",
        user_id=adresse(cle),
        company_email=adresse(cle),
        create_user_permission=1,
    )
    creer(
        "Beneficiaire Externe",
        type_beneficiaire="Vacataire",
        nom_complet=f"Rf-g {nom}",
        contact_email=adresse(cle),
        composante=FILIERES[filiere],
        grade="Rf-g Docteur",
        ifu=f"32000000{rang:05d}",
        statut_beneficiaire="Actif",
        **coordonnees,
    )


compte("campus", "Campus", "Integration Service")  # une machine : elle dépose des heures, et n'ouvre aucun écran
update_site_config("campus_hours_account", adresse("campus"))
vacataire("vacataire", "Vac Cheque", 45, payment_mode="Cheque")
vacataire("vacvirement", "Vac Virement", 46, payment_mode="Bank", bank_name="Banque d’essai A", bank_ac_no="ESSAI-V-0001")
vacataire("vacmobile", "Vac Mobile", 47, payment_mode="Mobile Money", mobile_money_operator="MTN", mobile_money_number="0197000009")
vacataire("vacespeces", "Vac Especes", 48, filiere="filiere2", payment_mode="Cash")
# Son contrat est fini : le même dossier se rouvre, il ne s'en crée pas un second.
creer(
    "Employee", custom_person_id="PERS-90099", custom_affiliation_type="instructor_vacataire", first_name="Rf-g Vac Fini", last_name="",
    gender="Male", date_of_birth="1980-06-01", date_of_joining="2026-01-05", contract_end_date="2026-06-30", relieving_date="2026-06-30",
    company=SOCIETE, status="Left", company_email="rf-g-vacfini@exemple.test",
)  # fmt: skip
# Une fiche d'avant, sans IFU : elle bloque ses heures, et la page le dit en tête.
creer(
    "Beneficiaire Externe", type_beneficiaire="Vacataire", nom_complet="Rf-g Vac Ancien", composante=FILIERES["filiere"],
    contact_email="rf-g-vacancien@exemple.test", ifu="3200000090049", statut_beneficiaire="Actif",
)  # fmt: skip
frappe.db.set_value("Beneficiaire Externe", {"nom_complet": "Rf-g Vac Ancien"}, "ifu", None)

# --- La scolarité (scolarite.spec.ts) : des étudiants FICTIFS, matricule « ETU-RFG-… », et des prix d'essai. Tout ce que le
#     passage d'avant a laissé s'en va, écritures comprises : un parcours part d'un compte neuf et d'une caisse vide. ---
from university_finance.api.admission_payment_receiver import receive_payment_notification  # noqa: E402
from university_finance.api.cash_desk import record_payment  # noqa: E402
from university_finance.api.student_fees import create_student_fee  # noqa: E402
from university_finance.tasks.overdue import calculate_and_sync_overdue  # noqa: E402

compte("compta2", "Comptable Deux", "Accounts User")
# Les parcours « réduire, arrêter, rendre » ont leurs caisses à eux : la journée de caisse, ci-dessous, compte la sienne.
compte("ajuste", "Ajusteur", "Accounts User")
compte("ajuste2", "Ajusteur Deux", "Accounts User", "Accounts Manager")
ANNEE, PROGRAMMES = "2026-2027", {"RFG": "Rf-g Licence d’essai", "RFH": "Rf-g Licence sans prix"}
frais = frappe.get_all("Student Fee", {"student_id": ["like", "ETU-RFG-%"]}, pluck="name")
versements = frappe.get_all("Student Fee Payment", {"student_fee": ["in", frais]}, pluck="name")
avoirs = frappe.get_all("Fee Credit Note", {"student_fee": ["in", frais]}, pluck="name")
admis = frappe.get_all("Applicant Fee", {"applicant_id": ["like", "APP-RFG-%"]}, pluck="name")
paiements = frappe.get_all("Applicant Fee Payment", {"applicant_fee": ["in", admis]}, pluck="name")
remises = frappe.get_all("Remise Banque", {"deposited_by": ["like", "rf-g-%"]}, pluck="name")
for source in (*versements, *avoirs, *paiements, *remises):
    for ecriture in frappe.get_all("Journal Entry", {"cheque_no": ["like", f"UF-%{source}%"]}, pluck="name"):
        for table, champ in (("GL Entry", "voucher_no"), ("Payment Ledger Entry", "voucher_no"), ("Journal Entry Account", "parent")):
            frappe.db.delete(table, {champ: ecriture})
        frappe.db.delete("Journal Entry", {"name": ecriture})
    frappe.db.delete("Integration Log", {"source_name": source})
for table, champ, noms in (
    ("Fee Schedule Item", "fee_reference", frais), ("Fee Adjustment", "student_fee", frais), ("Fee Refund", "credit_note", avoirs),
    ("Fee Credit Note", "name", avoirs), ("Student Fee Payment", "name", versements), ("Integration Log", "source_name", frais),
    ("Student Fee", "name", frais), ("Applicant Fee Payment", "name", paiements), ("Applicant Fee", "name", admis),
):  # fmt: skip
    frappe.db.delete(table, {champ: ["in", noms or ["—"]]})
for motif in ("%ETU-RFG-%", "%APP-RFG-%", "%PERS-930%"):
    frappe.db.delete("Integration Log", {"pivot_ids": ["like", motif]})
frappe.db.delete("Cash Closing", {"cashier": ["like", "rf-g-%"]})
frappe.db.delete("Remise Banque", {"name": ["in", remises or ["—"]]})
frappe.db.delete("Fee Tariff", {"program": ["in", list(PROGRAMMES)]})
for motif in ("PERS-930%", "ATTENTE-ETU-RFG-%"):
    frappe.db.delete("UF Person", {"person_id": ["like", motif]})
for code, nom in PROGRAMMES.items():
    if not frappe.db.exists("UF Program Ref", code):
        creer("UF Program Ref", program_code=code, program_name=nom)
creer("Fee Tariff", program="RFG", academic_year=ANNEE, effective_from="2026-01-01", registration_fee=50000, tuition_fee=600000, is_active=1)
echeancier = {"parameter_key": f"FINANCE.FEE.SCHEDULE.{ANNEE}"}
if not frappe.db.exists("Finance Parameter", echeancier):
    creer("Finance Parameter", **echeancier, is_active=1, effective_from="2026-01-01", parameter_value="?")
frappe.db.set_value("Finance Parameter", echeancier, "parameter_value", "30@2027-01-31; 40@2027-03-31; 30@2027-05-31")
frappe.db.set_single_value("Fiscal Social Settings", "gl_posting_enabled", 1)


def inscrire(rang, prenom=None, programme="RFG", **corps):
    """Le campus inscrit. Sans prénom, la gestion ne connaît que le matricule, comme le plus souvent."""
    if prenom:
        creer("UF Person", person_id=f"PERS-930{rang:02d}", first_name=prenom, last_name="Rf-g Essai", phone=f"01 97 00 93 {rang:02d}",
              financial_person_status="student")  # fmt: skip
    return create_student_fee(
        student_id=f"ETU-RFG-{rang:02d}", person_id=f"PERS-930{rang:02d}", program=programme, academic_year=ANNEE,
        bourses_validees=[], promotion={}, **{"acompte_amount": 0, **corps},
    )  # fmt: skip


def admission(rang, montant, **corps):
    receive_payment_notification(**{
        "applicant_id": f"APP-RFG-{rang:02d}", "person_id": f"PERS-930{rang:02d}", "session_id": f"SES-RFG-{rang}", "fee_type": "enrollment",
        "session_type": "Rf-g Licence d’essai", "applicant_name": f"Candidat Rf-g {rang}", "applicant_first_name": "Candidat",
        "applicant_last_name": f"Rf-g {rang}", "applicant_email": f"rf-g-candidat{rang}@exemple.test", "amount_paid": montant,
        "payment_mode": "Online", "provider": "essai", "provider_reference": f"TX-RFG-{rang}", "idempotency_key": f"IK-RFG-{rang}",
        "source": "online_provider", "payment_status": "Confirmed", "paid_at": "2026-12-20 09:00:00", **corps,
    })  # fmt: skip


for rang, prenom in enumerate(("Afi", "Bio", "Chabi", "Dossi", "Enagnon", "Fifa"), 1):
    inscrire(rang, prenom)
inscrire(7)  # personne n'a encore dit son nom
for rang in range(20, 43):
    inscrire(rang, f"Page{rang}")  # plus d'une page à chercher, et une page de retards
en_retard = frappe.get_all(
    "Student Fee", {"student_id": ["in", ["ETU-RFG-06", *(f"ETU-RFG-{r}" for r in range(20, 43))]], "fee_category": "Scolarite"}, pluck="name"
)
frappe.db.set_value("Fee Schedule Item", {"fee_reference": ["in", en_retard], "installment_number": 1}, "due_date", "2026-11-30")
calculate_and_sync_overdue()  # ce que la nuit fait
# À traiter : une ligne de chaque sorte.
inscrire(8, "Gildas", acompte_amount=100000)
inscrire(9, "Honorine", programme="RFH")
inscrire(10, "Ismael")
admission(10, 50000, person_id="")
admission(11, 45000)
inscrire(11)  # l’admission a déjà donné son nom
inscrire(12, "Kevin")
frappe.set_user(adresse("compta2"))
hier = record_payment(
    frappe.db.get_value("Student Fee", {"student_id": "ETU-RFG-12", "fee_category": "Scolarite"}), 120000, "Especes", "RFG-HIER-1"
)["payment_name"]
frappe.set_user("Administrator")
inscrire(13, "Lidia")  # payée un autre jour chez le chef comptable : ce qu’on lui rend se compte aujourd’hui, en moins
frappe.set_user(adresse("chefcompta"))
for sorte, somme in (("Droits d'inscription", 50000), ("Scolarite", 80000)):
    paye = record_payment(
        frappe.db.get_value("Student Fee", {"student_id": "ETU-RFG-13", "fee_category": sorte}), somme, "Especes", f"RFG-AVANT-{somme}"
    )["payment_name"]
    frappe.db.set_value("Student Fee Payment", paye, {"received_on": "2026-12-29 11:00:00", "confirmed_on": "2026-12-29 11:00:00"})
avant = record_payment(
    frappe.db.get_value("Student Fee", {"student_id": "ETU-RFG-13", "fee_category": "Scolarite"}), 25000, "Virement", "RFG-VIR-JAMAIS-VU"
)["payment_name"]  # fmt: skip
frappe.db.set_value("Student Fee Payment", avant, {"received_on": "2026-12-29 12:00:00", "confirmed_on": "2026-12-29 12:00:00"})
frappe.set_user("Administrator")
for jour_clos, ecart in (("2026-12-27", -5000), ("2026-12-28", -5000)):  # « erreur de monnaie », deux soirs
    frappe.set_user(adresse("compta"))  # chacun compte sa caisse
    clos = creer(
        "Cash Closing", cashier=adresse("compta"), closing_date=jour_clos, payment_mode="Especes", is_counted=1, counted_amount=0,
        difference_reason="Erreur de monnaie")  # fmt: skip
    frappe.db.set_value("Cash Closing", clos if isinstance(clos, str) else clos.name, {"difference": ecart, "status": "Clos"})
frappe.set_user("Administrator")
# Reçu avant-hier, jamais compté, et son écriture a échoué : une caisse restée ouverte, et une ligne à repasser.
frappe.db.set_value("Student Fee Payment", hier, {
    "received_on": "2026-12-29 10:00:00", "confirmed_on": "2026-12-29 10:00:00",
    "accounting_status": "En échec", "accounting_error": "Le compte de caisse était fermé."
})  # fmt: skip

# Closes, jamais portées à la banque : trois soirs d'espèces, et les chèques d'un soir. Le 24 revient en caisse (tresorerie.spec.ts).
for jour_clos, moyen, somme in (("2026-12-24", "Especes", 30000), ("2026-12-25", "Especes", 150000), ("2026-12-26", "Especes", 90000), ("2026-12-26", "Cheque", 40000)):
    frappe.set_user(adresse("compta2"))
    clos = creer(
        "Cash Closing", cashier=adresse("compta2"), closing_date=jour_clos, payment_mode=moyen, is_counted=1, counted_amount=somme,
        difference_reason="Essai")  # fmt: skip
    frappe.db.set_value("Cash Closing", clos if isinstance(clos, str) else clos.name, {
        "expected_amount": somme, "difference": 0, "difference_reason": None, "status": "Clos"})  # fmt: skip
frappe.set_user("Administrator")
# Deux du même nom : la date de naissance les distingue. Un troisième, dont personne n'a encore dit le nom.
for rang, naissance in ((14, "2004-03-05"), (15, "2006-11-20")):
    inscrire(rang, "Nadia")
    frappe.db.set_value("UF Person", {"person_id": f"PERS-930{rang}"}, {"last_name": "Rf-g Homonyme", "date_of_birth": naissance})
inscrire(16)
inscrire(47, "Solange")  # au guichet de qui n'a que le métier « Caisse » (guichet.spec.ts)
# Trois étudiants de l'ancien suivi, importés par l'administrateur : à jour, en retard, et avec une remise.
from university_finance.api import takeover, takeover_exit  # noqa: E402

frappe.db.delete("DefaultValue", {"defkey": takeover_exit.STATE})
for rang, prenom, remise, verse, echeances in (
    (17, "Odette", 0, 420000, None), (18, "Prosper", 0, 100000, [("2026-10-31", 300000), ("2027-03-31", 300000)]), (19, "Rachel", 60000, 540000, None),
):  # fmt: skip
    etudiant = f"ETU-RFG-{rang}"
    personne = takeover.take_over_person(etudiant, prenom, "Rf-g Repris", f"200{rang - 15}-02-14")
    repris = takeover.take_over_fee(
        etudiant, personne, "Scolarite", ANNEE, "RFG", None, 600000, remission=remise, reason="Mérite", instalments=echeances)  # fmt: skip
    takeover.take_over_payment(repris, "2026-10-15", verse, "Cheque", f"RFG-ANCIEN-{rang}")

# --- Se connecter en deux temps (connexion.spec.ts, qui l'allume et l'éteint). Un passage tué en route l'a laissé allumé. ---
from frappe.twofactor import clear_default, set_default  # noqa: E402
from frappe.utils.password import encrypt  # noqa: E402

frappe.db.set_single_value("System Settings", "enable_two_factor_auth", 0)
frappe.db.set_value("Role", "All", "two_factor_auth", 0)
for cle in ("rh", "paye", "collegue"):
    comptes.setdefault(f"{cle}:code", "".join(secrets.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567") for _ in range(16)))
    set_default(adresse(cle) + "_otpsecret", encrypt(comptes[f"{cle}:code"]))
    if cle == "collegue":  # n'a pas encore réglé son application
        clear_default(adresse(cle) + "_otplogin")
    else:
        set_default(adresse(cle) + "_otplogin", 1)

# La banque et l'opérateur : livrés « à renseigner ».
for cle, valeur in {
    "PAYROLL.BANK.NAME": "Banque d’essai",
    "PAYROLL.BANK.BRANCH": "Agence d’essai",
    "PAYROLL.BANK.ADDRESS": "01 BP 0000 Cotonou",
    "PAYROLL.BANK.ACCOUNT_HOLDER": "Titulaire d’essai",
    "PAYROLL.BANK.DEBIT_ACCOUNT": "ESSAI-COMPTE-0001",
    "PAYROLL.BANK.SIGNATORIES": '["Le Directeur"]',
    "PAYROLL.ACCOUNT.PAYMENT_MOBILE_MTN": "5211",
    "PAYROLL.ACCOUNT.PAYMENT_FEES": "6611",
}.items():
    frappe.db.set_value("Payroll Parameter", {"parameter_key": cle}, "parameter_value", valeur)
# Le premier jour : personne n'a encore choisi le compte de Celtiis, et aucune demande n'attend. Les parcours refont le reste.
frappe.db.delete("Payroll Parameter", {"parameter_key": "PAYROLL.PETTY_CASH.AMOUNT"})
frappe.db.delete("Payroll Parameter", {"parameter_key": ["like", "PAYROLL.ACCOUNT.PAYMENT_%"], "is_active": 0})
# La banque demandée à l'écran laisse une ligne par demande : une seule reste, sans fin.
frappe.db.delete("Payroll Parameter", {"parameter_key": "PAYROLL.BANK.ACCOUNT"})
frappe.db.delete("Payroll Parameter", {"parameter_key": ["like", "PAYROLL.HOLIDAYS.%"]})
for cle in ("NAME", "BRANCH", "ADDRESS", "ACCOUNT_HOLDER", "DEBIT_ACCOUNT", "SIGNATORIES"):
    premiere, *suivantes = frappe.get_all("Payroll Parameter", {"parameter_key": f"PAYROLL.BANK.{cle}"}, pluck="name", order_by="effective_from asc")
    frappe.db.set_value("Payroll Parameter", premiere, {"effective_to": None, "is_active": 1}, update_modified=False)
    frappe.db.delete("Payroll Parameter", {"name": ["in", suivantes or ["—"]]})
celtiis = frappe.get_all("Payroll Parameter", {"parameter_key": "PAYROLL.ACCOUNT.PAYMENT_MOBILE_CELTIIS"}, pluck="name", order_by="effective_from asc")
frappe.db.set_value("Payroll Parameter", celtiis[0], {"parameter_value": "à renseigner", "effective_to": None, "approved_by": None}, update_modified=False)
frappe.db.delete("Payroll Parameter", {"name": ["in", celtiis[1:] or ["—"]]})
# Un carnet neuf : les chèques des passages précédents, et leurs numéros dans les écritures, ne comptent plus.
frappe.db.delete("Payroll Cheque")
frappe.db.sql("update `tabJournal Entry` set cheque_no = null where user_remark like '%. Chèque %'")

# Les mois annulés par les parcours, jamais comptabilisés ni payés. Le contrôle d'un mois relit chacune de ses campagnes
# annulées : à quatre cents, il répondait en vingt-cinq secondes. En service, un mois en a une ou deux.
annulees = frappe.get_all("Payroll Run", {"status": "Annulee", "erp_journal_entry": ["is", "not set"]}, pluck="name")
bulletins = frappe.get_all("Payroll Slip", {"payroll_run": ["in", annulees or ["—"]]}, pluck="name")
for doctype, noms in (("Payroll Slip", bulletins), ("Payroll Run", annulees)):
    for debut in range(0, len(noms), 500):
        lot = ["in", noms[debut : debut + 500]]
        for table in frappe.get_meta(doctype).get_table_fields():
            frappe.db.delete(table.options, {"parenttype": doctype, "parent": lot})
        frappe.db.delete(doctype, {"name": lot})
# --- La caisse d'où sortent les espèces des parcours : garnie par un retrait de banque, préparé par l'un, validé par l'autre ---
from university_finance.api import cash_desk, cash_moves  # noqa: E402

# La boîte des menues dépenses repart vide, à un montant fictif : le vrai est à la direction.
boite = cash_moves.petty_account()
mouvements = frappe.get_all("Journal Entry Account", {"account": boite or "—"}, pluck="parent", distinct=True)
for doctype, lien in (("GL Entry", "voucher_no"), ("Journal Entry Account", "parent"), ("File", "attached_to_name"), ("Journal Entry", "name")):
    frappe.db.delete(doctype, {lien: ["in", mouvements or ["—"]]})
montant = {"parameter_key": "FINANCE.PETTY_CASH.AMOUNT"}
frappe.db.set_value("Finance Parameter", montant, "parameter_value", "50000")  # un passage arrêté en route l’a changé
if not frappe.db.exists("Finance Parameter", montant):
    boite_fixee = frappe.get_doc({"doctype": "Finance Parameter", **montant, "parameter_value": "50000", "effective_from": "2026-01-01", "is_active": 1, "description": "Essai"})
    boite_fixee.flags.two_people = True  # elle se fixe à deux : ici, l'accord est donné (MANDAT-G27)
    boite_fixee.insert(ignore_permissions=True)
compte("caissiere", "Caissière", "Accounts User")
# Au guichet, rien d'autre. Son dossier existe ; son compte, c'est guichet.spec.ts qui l'ouvre, à l'écran.
qui = adresse("guichet")
frappe.db.delete("User Permission", {"user": qui})
frappe.db.delete("Has Role", {"parent": qui, "parenttype": "User"})
frappe.db.delete("User", {"name": qui})
frappe.clear_cache(user=qui)
guichetier = frappe.db.get_value("Employee", {"company_email": qui}) or creer(
    "Employee", custom_person_id="PERS-90098", first_name="Rf-g", last_name="Guichet", gender="Female", date_of_birth="1990-01-01",
    date_of_joining="2024-01-15", company=SOCIETE, status="Active", company_email=qui, holiday_list=FERIES, create_user_permission=1).name  # fmt: skip
frappe.db.set_value("Employee", guichetier, {"user_id": None, "employee_number": "RFG-GUICHET"})
comptes.setdefault("guichet", "Rf-" + secrets.token_urlsafe(18) + "-9z")
frappe.clear_cache(user=adresse("caissiere"))
manque = 5_000_000 - cash_desk.day_total(adresse("caissiere"), frappe.utils.today(), "Especes")[1]
if manque > 0:
    frappe.set_user(adresse("compta"))
    retrait = cash_moves.prepare_withdrawal(cash_moves._banks()[0].name, manque, "CHQ-FICTIF-CAISSE", adresse("caissiere"))
    frappe.set_user(adresse("compta2"))
    cash_moves.confirm_cash_move(retrait["name"], manque)
    frappe.set_user("Administrator")
frappe.db.commit()
descripteur = os.open(COMPTES, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(descripteur, "w") as fichier:
    json.dump(comptes, fichier)
COMPTES.chmod(0o600)
print(f"{SITE} : {sum(':' not in cle for cle in comptes)} comptes fictifs prêts, mots de passe dans {COMPTES}")
