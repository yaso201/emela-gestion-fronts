"""Le mois fictif de la comptabilité (comptabilite.spec.ts), pour un bench Frappe de développement.

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/comptabilite.py gestion-dev

Le mois est juin 2026, dans un exercice que rien d'autre n'emploie (2025-2026) : les montants des parcours sont ceux du
corpus, gestion/G24/MOIS-FICTIF.md, comptés à la main. Un étudiant à part verse au guichet, aujourd'hui. Relancé, le script efface ce
qui porte « RF-G24- » et refait le matin du 1er juin. Tout est fictif.
"""

import sys

import frappe

if len(sys.argv) != 2:
    sys.exit(__doc__)
SITE = sys.argv[1]
if not SITE.endswith(("-dev", "-test")):
    sys.exit("Refusé : ces données ne vont que sur un site de développement, « …-dev » ou « …-test ».")
frappe.init(site=SITE)
frappe.connect()
frappe.flags.mute_emails = True

SIEN, SOCIETE, EXERCICE = "RF-G24-%", "Universite LaNEM", "2025-2026"
MOIS = ("2026-05", "2026-06", "2026-07", "2026-08")


def noms(doctype, **filtres):
    return frappe.get_all(doctype, filtres, pluck="name")


def effacer(doctype, pieces, *tables):
    """Une pièce, ses lignes, ses écritures, ses fichiers."""
    if not pieces:
        return
    # Sans passer par le document : une pièce jointe à une fiche validée se garde dix ans, et le serveur a raison de le refuser.
    frappe.db.delete("File", {"attached_to_doctype": doctype, "attached_to_name": ["in", pieces]})
    for table in ("GL Entry", "Payment Ledger Entry"):
        frappe.db.delete(table, {"voucher_no": ["in", pieces]})
    for table in tables:
        frappe.db.delete(table, {"parent": ["in", pieces]})
    frappe.db.delete("Comment", {"reference_doctype": doctype, "reference_name": ["in", pieces]})
    frappe.db.delete("Version", {"ref_doctype": doctype, "docname": ["in", pieces]})
    frappe.db.delete(doctype, {"name": ["in", pieces]})


# --- Ce que le passage précédent a laissé ---
fournisseurs = noms("Supplier", supplier_name=["like", SIEN])
lignes = noms("Bank Transaction", reference_number=["like", SIEN])
paiements = noms("Payment Entry", party=["in", fournisseurs or ["—"]])
ecritures = {*noms("Journal Entry", user_remark=["like", SIEN]), *noms("Journal Entry", cheque_no=["like", SIEN])}
if lignes or paiements:
    ecritures |= {*noms("Journal Entry", bill_no=["in", [*lignes, *paiements]])}
effacer("Bank Transaction", lignes, "Bank Transaction Payments")
effacer("Journal Entry", sorted(ecritures), "Journal Entry Account")
effacer("Payment Entry", paiements, "Payment Entry Reference", "Payment Entry Deduction")
effacer("Purchase Invoice", noms("Purchase Invoice", supplier=["in", fournisseurs or ["—"]]), "Purchase Invoice Item", "Payment Schedule")
frappe.db.delete("Supplier", {"name": ["in", fournisseurs or ["—"]]})
for periode in noms("Accounting Period", company=SOCIETE, start_date=["between", ["2026-05-01", "2026-08-31"]]):
    frappe.db.delete("Closed Document", {"parent": periode})
    frappe.db.delete("Accounting Period", {"name": periode})
frappe.db.delete("Cloture Mensuelle", {"company": SOCIETE, "period": ["in", [*MOIS, EXERCICE]]})
clotures = noms("Period Closing Voucher", fiscal_year=EXERCICE, company=SOCIETE)
if clotures:
    frappe.db.delete("Process Period Closing Voucher", {"parent_pcv": ["in", clotures]})
    frappe.db.delete("Account Closing Balance", {"period_closing_voucher": ["in", clotures]})
effacer("Period Closing Voucher", clotures)
frais = noms("Student Fee", student_id=["like", SIEN]) or ["—"]
versements = noms("Student Fee Payment", student_fee=["in", frais])
effacer("Journal Entry", [e for v in versements for e in noms("Journal Entry", cheque_no=["like", f"%{v}%"])], "Journal Entry Account")
frappe.db.delete("Fee Schedule Item", {"fee_reference": ["in", frais]})
frappe.db.delete("Student Fee Payment", {"name": ["in", versements or ["—"]]})
frappe.db.delete("Student Fee", {"name": ["in", frais]})
frappe.db.delete("Integration Log", {"source_name": ["in", [*frais, *versements]]})
frappe.db.delete("Integration Log", {"pivot_ids": ["like", "%RF-G24-%"]})

# --- L'exercice et le matin du 1er juin ---
if not frappe.db.exists("Fiscal Year", EXERCICE):
    frappe.get_doc({"doctype": "Fiscal Year", "year": EXERCICE, "year_start_date": "2025-09-01", "year_end_date": "2026-08-31"}).insert(ignore_permissions=True)


def compte(numero):
    return frappe.db.get_value("Account", {"company": SOCIETE, "account_number": numero, "is_group": 0})


def ecrire(jour, libelle, reference=None, ouverture=False, tiroir=None, **montants):
    """`tiroir` : la caisse où l'argent entre. L'une l'écrit, une autre le valide : le serveur l'exige."""
    from university_finance.api.expense_payment import server_pays

    if tiroir:
        frappe.set_user("rf-g-compta@exemple.test")
    doc = frappe.get_doc({
        "doctype": "Journal Entry", "voucher_type": "Journal Entry", "company": SOCIETE, "posting_date": jour, "user_remark": f"RF-G24-{libelle}",
        "cheque_no": reference, "cheque_date": jour if reference else None, "cash_drawer": tiroir, "accounts": [
            {"account": compte(numero.strip("c")), "debit_in_account_currency": max(montant, 0), "credit_in_account_currency": max(-montant, 0)}
            for numero, montant in montants.items()]})
    doc.is_opening = "Yes" if ouverture else "No"   # un solde d'ouverture est d'avant le premier relevé
    doc.insert(ignore_permissions=True)
    frappe.set_user("Administrator")
    with server_pays():
        doc.submit()


ecrire("2026-05-31", "Ouverture", ouverture=True, c5211=4000000, c5711=20000, c1013=-4020000)
ecrire("2026-06-03", "E1 Scolarités reçues par virement", "RF-G24-VR-0301", c5211=1500000, c7066=-1500000)
ecrire("2026-06-18", "E6 Retrait mis dans la caisse", "RF-G24-RG-1802", tiroir="rf-g-caissiere@exemple.test", c5711=50000, c5211=-50000)

# Deux fournisseurs que la maison connaît ; le troisième s'ajoute à l'écran.
for nom in ("RF-G24-Bailleur", "RF-G24-Électricité"):
    frappe.get_doc({"doctype": "Supplier", "supplier_name": nom, "supplier_type": "Company",
                    "supplier_group": frappe.db.get_value("Supplier Group", {"is_group": 0})}).insert(ignore_permissions=True)
if not frappe.db.exists("Bank Account", {"account": compte("5211"), "is_company_account": 1}):
    sys.exit("Il manque le compte de banque de l'université : passez d'abord donnees.py.")

# --- Un étudiant, sa scolarité et ses droits d'inscription, dans une filière que rien d'autre n'emploie ---
from university_finance.api import fee_lifecycle  # noqa: E402
from university_finance.api.student_fees import create_student_fee  # noqa: E402

fee_lifecycle._enqueue_fee_sync = lambda *a, **k: None  # le campus n'est pas de ces parcours
FILIERE, ANNEE = "RFG24", "2026-2027"
for doctype, cle, champs in (
        ("UF Program Ref", {"program_code": FILIERE}, {"program_name": "Comptabilité, essai"}),
        ("Finance Parameter", {"parameter_key": f"FINANCE.FEE.SCHEDULE.{ANNEE}"}, {
            "parameter_value": "30@2027-01-31; 40@2027-03-31; 30@2027-05-31", "effective_from": "2026-01-01", "is_active": 1}),
        ("Fee Tariff", {"program": FILIERE, "academic_year": ANNEE}, {
            "effective_from": "2026-01-01", "registration_fee": 50_000, "tuition_fee": 600_000, "is_active": 1}),
        ("UF Person", {"person_id": "PERS-98001"}, {"first_name": "Essai", "last_name": "Rf-g Comptabilité", "financial_person_status": "student"})):
    if not frappe.db.exists(doctype, cle):
        frappe.get_doc({"doctype": doctype, **cle, **champs}).insert(ignore_permissions=True)
# 2 bis. En août, 45 000 F d'un candidat sont entrés sans écriture, comme quand la comptabilisation est éteinte : l'exercice le dit avant de se fermer.
frappe.db.delete("Applicant Fee Payment", {"name": "RF-G24-AOUT"})
frappe.get_doc({
    "doctype": "Applicant Fee Payment", "name": "RF-G24-AOUT", "payment_status": "Confirmé", "amount_paid": 45000, "payment_mode": "Especes",
    "provider_reference": "RF-G24-AOUT", "idempotency_key": "RF-G24-AOUT", "receipt_number": "RF-G24-AOUT", "paid_at": "2026-08-20 10:00:00"}).db_insert()

rendu = create_student_fee(student_id="RF-G24-ETU", person_id="PERS-98001", program=FILIERE, academic_year=ANNEE)
if rendu.get("status") != "success":
    sys.exit(f"L'étudiant : {rendu}")
frappe.db.commit()
print(f"{SITE} : le mois fictif est au matin du 1er juin 2026.")
