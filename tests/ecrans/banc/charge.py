"""Une année entière au volume de l'université, pour mesurer les pages : 400 étudiants, 60 salariés, 80 vacataires.

Depuis le dossier `sites` du bench, sur un site neuf, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/charge.py charge-dev socle
puis, à la fois si l'on veut, chacun dans sa fenêtre (une demi-heure) :
    … charge.py charge-dev etudiants
    … charge.py charge-dev salaires
    … charge.py charge-dev vacataires

Chaque geste passe par la fonction que l'écran appelle, sous le compte qui la fait, à la date du mois : de septembre 2025 à décembre 2026.
Interrompu, il reprend où il en était. Tout est fictif.
"""
import datetime
import random
import sys
import time

import frappe
from frappe.utils import add_days, add_months, get_datetime, get_last_day, getdate
from frappe.utils import data as temps

if len(sys.argv) != 3 or not sys.argv[1].endswith("-dev") or sys.argv[2] not in ("socle", "etudiants", "salaires", "vacataires"):
    sys.exit(__doc__)
SITE, LOT = sys.argv[1:]
frappe.init(site=SITE)
frappe.connect()
frappe.flags.mute_emails = True
frappe.flags.in_import = LOT == "socle"

from benin_hr.api import ess_facture, payment_documents, payroll_cycle, payroll_journal, vacation_service  # noqa: E402
from benin_hr.tests.test_vacation_pieces import FACTURE, RECU, fichier  # noqa: E402
from university_finance.api import cash_desk, fee_lifecycle  # noqa: E402
from university_finance.api.student_fees import create_student_fee  # noqa: E402

fee_lifecycle._enqueue_fee_sync = lambda *a, **k: None  # le campus n'est pas de la mesure
SOCIETE = frappe.get_all("Company", pluck="name", limit=1)[0]
MOIS = [getdate(add_months("2025-09-01", rang)) for rang in range(16)]
ANNEES = ("2025-2026", "2026-2027")
PROGRAMMES = [(f"RFC{rang}", f"Rf-g Filière {rang}", 450_000 + 50_000 * rang) for rang in range(1, 9)]
alea = random.Random(28)


def adresse(cle):
    return f"rf-g-{cle}@exemple.test"


class Horloge:
    """L'heure du geste, partout où le code l'a importée : elle avance quand même, les fiches gardent leur ordre."""

    def __init__(self):
        vraie, self.base, self.depart = temps.now_datetime, datetime.datetime.now(), datetime.datetime.now()
        lire = lambda: self.base + (datetime.datetime.now() - self.depart)  # noqa: E731
        for module in list(sys.modules.values()):
            if getattr(module, "now_datetime", None) is vraie:
                module.now_datetime = lire

    def au(self, jour):
        self.base, self.depart = get_datetime(f"{getdate(jour)} 09:00:00"), datetime.datetime.now()


horloge = Horloge()


def creer(doctype, **champs):
    return frappe.get_doc({"doctype": doctype, **champs}).insert(ignore_permissions=True)


def geste(compte, fait, *args, **kwargs):
    """Un geste, sous un compte, validé aussitôt ; refait si un autre lot tenait le verrou."""
    for essai in range(6):
        try:
            frappe.set_user(compte)
            rendu = fait(*args, **kwargs)
            frappe.db.commit()
            return rendu
        except (frappe.QueryDeadlockError, frappe.QueryTimeoutError):
            frappe.db.rollback()
            time.sleep(1 + essai)
        finally:
            frappe.set_user("Administrator")
    sys.exit(f"{getattr(fait, '__name__', fait)} : le verrou ne se libère pas")


def compte(cle, nom, *roles):
    if not frappe.db.exists("User", adresse(cle)):
        creer("User", email=adresse(cle), first_name="Rf-g", last_name=nom, send_welcome_email=0, enabled=1)
    frappe.get_doc("User", adresse(cle)).add_roles(*roles)


def socle():
    for debut in (2025, 2026, 2027):
        if not frappe.db.exists("Fiscal Year", {"year_start_date": f"{debut}-09-01"}):
            creer("Fiscal Year", year=f"{debut}-{debut + 1}", year_start_date=f"{debut}-09-01", year_end_date=f"{debut + 1}-08-31")
    frappe.cache.delete_key("fiscal_years")
    frappe.db.set_single_value("Fiscal Social Settings", "gl_posting_enabled", 1)
    for cle, nom, roles in (("c-caisse", "Caisse charge", ["Accounts User"]), ("c-compta", "Compta charge", ["Accounts User"]),
                            ("c-chef", "Chef charge", ["Accounts Manager", "Accounts User"]), ("c-paie", "Paie charge", ["Payroll User"]),
                            ("c-finance", "Finance charge", ["Payment Manager"]), ("c-direction", "Direction charge", ["Director"]),
                            ("c-tresor", "Tresor charge", ["Payment Manager"]), ("c-rh", "RH charge", ["HR User"]),
                            ("c-filiere", "Filiere charge", ["Responsable de filiere"])):
        compte(cle, nom, *roles)
    # Les deux campagnes que `donnees.py` pose d'office prendraient la place de celles-ci.
    for nom in frappe.get_all("Payroll Run", {"period_year": "2026", "period_month": ["in", ("09", "11")]}, pluck="name"):
        frappe.db.delete("Payroll Slip", {"payroll_run": nom})
        frappe.db.delete("Payroll Run", {"name": nom})
    for code, nom, prix in PROGRAMMES:
        if not frappe.db.exists("UF Program Ref", code):
            creer("UF Program Ref", program_code=code, program_name=nom)
        for annee in ANNEES:
            if not frappe.db.exists("Fee Tariff", {"program": code, "academic_year": annee}):
                creer("Fee Tariff", program=code, academic_year=annee, effective_from=f"{annee[:4]}-07-01", registration_fee=50_000, tuition_fee=prix,
                      is_active=1)
    for annee in ANNEES:
        cle = f"FINANCE.FEE.SCHEDULE.{annee}"
        if not frappe.db.exists("Finance Parameter", {"parameter_key": cle}):
            creer("Finance Parameter", parameter_key=cle, parameter_value=f"30@{annee[:4]}-10-31; 40@{annee[5:]}-01-31; 30@{annee[5:]}-04-30",
                  effective_from="2025-07-01", is_active=1)
    for rang in range(1, 61):
        nom = f"Charge {rang:02d}"
        if frappe.db.exists("Employee", {"last_name": nom}):
            continue
        fiche = creer("Employee", custom_person_id=f"PERS-{95000 + rang}", first_name="Rf-g", last_name=nom, gender="Female", date_of_birth="1988-01-01",
                      date_of_joining="2024-01-02", company=SOCIETE, status="Active", salary_mode="Bank", bank_name=f"Banque d’essai {'AB'[rang % 2]}",
                      bank_ac_no=f"ESSAI-C{rang:04d}").name
        contrat = creer("Localized Contract", employee=fiche, contract_type="CDI", start_date="2024-01-02", base_salary=150_000 + 7_500 * rang,
                        payroll_profile="Administratif", status="Brouillon")
        contrat.status = "Actif"
        contrat.save(ignore_permissions=True)
    service = frappe.db.get_value("Department", {"department_name": "Rf-g Charge"}) or creer(
        "Department", department_name="Rf-g Charge", company=SOCIETE).name
    if not frappe.db.exists("Vacation Certifier", {"department": service}):
        creer("Vacation Certifier", department=service, person=adresse("c-filiere"), from_date="2025-09-01")
    for nature, tarif in (("CM", 10_000), ("TD", 7_000)):
        if not frappe.db.exists("Vacation Rate", {"session_kind": nature, "grade": "Docteur charge"}):
            creer("Vacation Rate", session_kind=nature, grade="Docteur charge", hourly_rate=tarif, effective_from="2025-09-01")
    for rang in range(1, 81):
        if not frappe.db.exists("Beneficiaire Externe", {"nom_complet": f"Rf-g Vacataire C{rang:02d}"}):
            creer("Beneficiaire Externe", nom_complet=f"Rf-g Vacataire C{rang:02d}", type_beneficiaire="Vacataire", composante=service,
                  contact_email=adresse(f"cv{rang:02d}"), ifu=f"3299{rang:09d}", statut_beneficiaire="Actif", grade="Docteur charge")
    frappe.db.commit()


def etudiants():
    """Facturés à la rentrée ; puis des versements chaque mois. L'an passé, presque tous ont fini ; cette année, un sur huit est en retard."""
    for annee in ANNEES:
        horloge.au(f"{annee[:4]}-09-10")
        for rang in range(1, 401):
            code, _nom, _prix = PROGRAMMES[rang % 8]
            matricule, personne = f"RF-C-{rang:04d}", f"PERS-{96000 + rang}"
            if frappe.db.exists("Student Fee", {"student_id": matricule, "academic_year": annee}):
                continue
            if not frappe.db.exists("UF Person", {"person_id": personne}):
                creer("UF Person", person_id=personne, first_name="Essai", last_name=f"Rf-g Charge {rang:03d}", phone=f"01 97 {rang:06d}"[:17],
                      financial_person_status="student")
            rendu = geste("Administrator", create_student_fee, student_id=matricule, person_id=personne, program=code, academic_year=annee,
                          bourses_validees=[], promotion={}, acompte_amount=0)
            if rendu.get("status") != "success":
                sys.exit(f"{matricule} : {rendu}")
        for frais in frappe.get_all("Student Fee", {"student_id": ["like", "RF-C-%"], "academic_year": annee, "fee_category": ["!=", "Scolarite"],
                                                    "outstanding_amount": [">", 0]}, ["name", "outstanding_amount"], limit=0):
            geste(adresse("c-caisse"), cash_desk.record_payment, frais.name, frais.outstanding_amount, "Virement", f"C-{frais.name}")
        print(annee, "facturée", flush=True)
        for mois in [m for m in MOIS if f"{annee[:4]}-10-01" <= str(m) <= f"{annee[5:]}-05-01"]:
            part = {10: 0.3, 11: 0.1, 12: 0.1, 1: 0.2, 2: 0.1, 3: 0.1, 4: 0.1}.get(mois.month)
            if not part:
                continue
            for frais in frappe.get_all("Student Fee", {"student_id": ["like", "RF-C-%"], "academic_year": annee, "fee_category": "Scolarite",
                                                        "outstanding_amount": [">", 0]}, ["name", "student_id", "grand_total", "outstanding_amount"], limit=0):
                cle = f"C-{frais.name}-{mois:%y%m}"
                if int(frais.student_id[-4:]) % 8 == 0 and mois.month not in (10, 1):
                    continue
                if frappe.db.exists("Student Fee Payment", {"student_fee": frais.name, "payment_date": ["between", (mois, get_last_day(mois))]}):
                    continue
                horloge.au(add_days(mois, 2 + int(frais.student_id[-4:]) % 24))
                montant = min(round(frais.grand_total * part), frais.outstanding_amount)
                mode = ("Especes", "Virement", "Cheque")[int(frais.student_id[-4:]) % 3]
                geste(adresse("c-caisse"), cash_desk.record_payment, frais.name, montant, mode, cle)
            print(annee, f"{mois:%m/%Y}", frappe.db.count("Student Fee Payment"), "versements", flush=True)


def salaires():
    for mois in MOIS:
        an, mm = f"{mois:%Y}", f"{mois:%m}"
        campagne = frappe.db.get_value("Payroll Run", {"period_year": an, "period_month": mm, "status": ["!=", "Annulee"]}, ["name", "status"], as_dict=True)
        nom = campagne and campagne.name
        if not nom or campagne.status not in ("Generee", "Transmise ERPNext"):
            horloge.au(f"{an}-{mm}-25")
            nom = nom or geste(adresse("c-paie"), payroll_cycle.open_cycle, mm, an)["payroll_run"]
            geste(adresse("c-paie"), payroll_cycle.generate_slips, nom)
            for qui, etape in (("c-finance", "finance"), ("c-direction", "direction")):
                vu, ecarts = geste(adresse(qui), payroll_cycle.get_cycle, nom), geste(adresse(qui), payroll_cycle.get_gaps, nom)
                motif = ("Accepté pour la mesure", ecarts["fingerprint"]) if etape == "direction" and ecarts["gaps"] else (None, None)
                geste(adresse(qui), payroll_cycle.validate_cycle, nom, etape, *motif, vu["month_fingerprint"])
            vu = geste(adresse("c-paie"), payroll_cycle.get_cycle, nom)
            geste(adresse("c-paie"), payroll_cycle.issue_slips, nom, vu["month_fingerprint"])
        if not frappe.db.get_value("Payroll Run", nom, "erp_journal_entry"):
            horloge.au(get_last_day(mois))
            vu = geste(adresse("c-paie"), payroll_cycle.get_cycle, nom)
            geste(adresse("c-paie"), payroll_journal.transmit_run, nom, vu["month_fingerprint"])
        if frappe.db.exists("Payroll Transfer Order", {"payroll_run": nom}):
            continue
        horloge.au(get_last_day(mois))
        ordre = geste(adresse("c-tresor"), payment_documents.prepare_transfer_order, nom)["transfer_order"]
        geste(adresse("c-tresor"), payment_documents.record_transfer_order, ordre)
        print(f"{mm}/{an}", frappe.db.count("Payroll Slip"), "bulletins", flush=True)


def vacataires():
    personnes = frappe.get_all("Beneficiaire Externe", {"nom_complet": ["like", "Rf-g Vacataire C%"]}, pluck="name", order_by="nom_complet")
    for mois in MOIS:
        if mois.month in (7, 8, 9):
            continue
        an, mm = mois.year, mois.month
        for rang, personne in enumerate(personnes):
            if frappe.db.exists("Service Fait", {"beneficiary": personne, "period_year": str(an), "period_month": f"{mm:02d}"}):
                continue
            horloge.au(get_last_day(mois))
            lignes = [{"session_date": f"{an}-{mm:02d}-{jour:02d}", "start_time": "08:00", "end_time": "11:00", "course_type": ("CM", "TD")[jour % 2],
                       "subject": "Matière fictive"} for jour in range(2 + rang % 3, 26, 5)]
            etat = geste(adresse("c-rh"), vacation_service.save_service_state, personne, an, mm, lignes)
            geste(adresse("c-filiere"), vacation_service.certify_service_state, etat["name"], etat["seen"])
            etat = geste(adresse("c-rh"), vacation_service.get_service_state, etat["name"])
            note = geste(adresse("c-rh"), ess_facture.issue_fee_note, etat["name"], etat["seen"])["name"]
            geste(adresse("c-rh"), ess_facture.transmettre_facture, note)
            total = frappe.db.get_value("Facture Externe", note, "montant")
            for nature, montant in ((FACTURE, total), (RECU, round(total * 0.05))):
                piece = geste(adresse("c-rh"), ess_facture.deposit_piece, note, nature, f"C-{note}", amount=montant, document_date=str(get_last_day(mois)),
                              content=fichier(f"{nature} {note}"), code=f"CODE-{note}" if nature == FACTURE else None)["piece"]
                geste(adresse("c-compta"), ess_facture.review_piece, piece, 1, None)
            geste(adresse("c-chef"), ess_facture.validate_note_invoice, note)
        print(f"{mm:02d}/{an}", frappe.db.count("Facture Externe"), "notes", flush=True)


{"socle": socle, "etudiants": etudiants, "salaires": salaires, "vacataires": vacataires}[LOT]()
frappe.db.commit()
print("Fini :", LOT)
