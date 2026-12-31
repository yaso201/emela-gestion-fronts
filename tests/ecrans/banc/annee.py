"""Les étudiants d'une année entière (annee.spec.ts) : changer de filière, un tiers qui paie, relancer, compter pour un absent.

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/annee.py gestion-dev

Relancé, le script efface ces étudiants, leurs payeurs et leurs grilles, et les refait. Tout est fictif.
"""

import sys

import frappe
from frappe.utils import add_days, today

if len(sys.argv) != 2:
    sys.exit(__doc__)
SITE = sys.argv[1]
if not SITE.endswith(("-dev", "-test")):
    sys.exit("Refusé : ces données ne vont que sur un site de développement, « …-dev » ou « …-test ».")
frappe.init(site=SITE)
frappe.connect()
frappe.flags.mute_emails = True

from university_finance.api import cash_desk, fee_lifecycle  # noqa: E402
from university_finance.api.student_fees import create_student_fee  # noqa: E402

fee_lifecycle._enqueue_fee_sync = lambda *a, **k: None  # le campus n'est pas de ces parcours
PROGRAMMES = {"RFG21": ("Rf-g Informatique", 600000), "RFG21B": ("Rf-g Santé", 750000)}
ANNEE, BASE, SUIVANTE = "2026-2027", "2031-2032", "2032-2033"  # la grille d'après se prépare loin de celles des autres parcours
CAISSIER, ABSENTE = "rf-g-ajuste@exemple.test", "rf-g-absente@exemple.test"


def creer(doctype, **champs):
    return frappe.get_doc({"doctype": doctype, **champs}).insert(ignore_permissions=True)


# --- Ce que le passage précédent a laissé ---
payeurs = frappe.get_all("Fee Payer", {"payer_name": ["like", "Rf-g%"]}, pluck="name")
frais = frappe.get_all("Student Fee", {"student_id": ["like", "RF-G21-%"]}, pluck="name")
frais += frappe.get_all("Student Fee", {"payer": ["in", payeurs or ["—"]]}, pluck="name")
pieces = []
for doctype in ("Student Fee Payment", "Fee Refund", "Fee Adjustment"):
    pieces += frappe.get_all(doctype, {"student_fee": ["in", frais or ["—"]]}, pluck="name")
pieces += {v for v in frappe.get_all("Student Fee Payment", {"student_fee": ["in", frais or ["—"]]}, pluck="transfer") if v}
for ecriture in {e for p in pieces for e in frappe.get_all("Journal Entry", {"cheque_no": ["like", f"%{p}%"]}, pluck="name")}:
    for doctype, lien in (("GL Entry", "voucher_no"), ("Journal Entry Account", "parent"), ("Journal Entry", "name")):
        frappe.db.delete(doctype, {lien: ecriture})
frappe.db.delete("Fee Schedule Item", {"fee_reference": ["in", frais or ["—"]]})
for doctype in ("Student Fee Payment", "Fee Refund", "Fee Credit Note", "Fee Adjustment"):
    frappe.db.delete(doctype, {"student_fee": ["in", frais or ["—"]]})
frappe.db.delete("Student Fee", {"name": ["in", frais or ["—"]]})
frappe.db.delete("Integration Log", {"source_name": ["in", frais or ["—"]]})
frappe.db.delete("Fee Reminder", {"student_id": ["like", "RF-G21-%"]})
frappe.db.delete("Fee Payer", {"name": ["in", payeurs or ["—"]]})
frappe.db.delete("Cash Closing", {"cashier": ["in", (CAISSIER, ABSENTE)]})
frappe.db.delete("Fee Tariff", {"program": ["in", list(PROGRAMMES)]})
frappe.db.delete("Fee Tariff", {"academic_year": ["in", (BASE, SUIVANTE)]})
frappe.db.delete("Finance Parameter", {"parameter_key": ["like", f"FINANCE.FEE.%{SUIVANTE}"]})
frappe.db.delete("Finance Parameter", {"parameter_key": ["like", f"FINANCE.FEE.%{BASE}"]})
frappe.db.delete("UF Person", {"person_id": ["like", "PERS-921%"]})

if not frappe.db.exists("User", ABSENTE):
    frappe.flags.in_import = True
    creer("User", email=ABSENTE, first_name="Rf-g", last_name="Absente", send_welcome_email=0, enabled=1)
    frappe.flags.in_import = False
frappe.get_doc("User", ABSENTE).add_roles("Accounts User")

for code, (nom, prix) in PROGRAMMES.items():
    if not frappe.db.exists("UF Program Ref", code):
        creer("UF Program Ref", program_code=code, program_name=nom)
    for annee, debut in ((ANNEE, "2026-01-01"), (BASE, "2031-06-01")):
        creer("Fee Tariff", program=code, academic_year=annee, effective_from=debut, registration_fee=50000, tuition_fee=prix, is_active=1)
creer(
    "Finance Parameter", parameter_key=f"FINANCE.FEE.SCHEDULE.{BASE}", parameter_value="50@2031-10-31; 50@2032-02-28", effective_from="2026-01-01",
    is_active=1)  # fmt: skip

for rang, prenom in enumerate(("Wassi", "Xavière", "Yao", "Zita", "Basile"), 1):
    personne = f"PERS-9210{rang}"
    creer("UF Person", person_id=personne, first_name=prenom, last_name="Rf-g Année", phone=f"01 97 21 00 0{rang}", financial_person_status="student")
    create_student_fee(
        student_id=f"RF-G21-0{rang}", person_id=personne, program="RFG21", academic_year=ANNEE, bourses_validees=[], promotion={}, acompte_amount=0)


def encaisser(rang, montant, par):
    nom = frappe.db.get_value("Student Fee", {"student_id": f"RF-G21-0{rang}", "fee_category": "Scolarite"})
    frappe.set_user(par)
    cash_desk.record_payment(nom, montant, "Especes", f"RFG21-{rang}")
    frappe.set_user("Administrator")


encaisser(1, 300000, CAISSIER)  # il change de filière
encaisser(5, 40000, ABSENTE)  # sa caissière a compté trop vite, puis n'est pas revenue
frappe.set_user(ABSENTE)
cash_desk.count_cash("Especes", 35000, difference_reason="Compté trop vite")
frappe.set_user("Administrator")
# Le quatrième est en retard de vingt jours : on l'appelle.
retard = frappe.db.get_value("Student Fee", {"student_id": "RF-G21-04", "fee_category": "Scolarite"})
frappe.db.set_value("Fee Schedule Item", {"fee_reference": retard, "installment_number": 1}, "due_date", add_days(today(), -20))
frappe.db.commit()
print("Année entière : 5 étudiants, 2 filières, 1 grille à préparer")
