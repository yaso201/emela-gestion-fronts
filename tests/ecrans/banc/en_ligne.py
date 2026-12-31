"""Le paiement en ligne des parcours (en-ligne.spec.ts), pour un bench Frappe de développement.

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/en_ligne.py gestion-dev
puis, à côté, le faux prestataire (il lit ses clés dans le réglage du site, et n'écoute que cette machine) :
    ../env/bin/python ../apps/university_finance/university_finance/tests/faux_prestataire.py \
        --config gestion-dev/site_config.json --avis http://127.0.0.1:4322/api/en-ligne/avis

Les deux clés sont tirées ici, au hasard : elles n'ouvrent rien nulle part, et ne s'affichent pas. Chaque passage du parcours prend un
étudiant qui n'a encore rien payé : il se rejoue donc sans relancer ce script. Relancé, le script efface ces étudiants et les refait.
"""

import secrets
import sys

import frappe
from frappe.installer import update_site_config

if len(sys.argv) != 2:
    sys.exit(__doc__)
SITE = sys.argv[1]
if not SITE.endswith(("-dev", "-test")):
    sys.exit("Refusé : ces données ne vont que sur un site de développement, « …-dev » ou « …-test ».")
frappe.init(site=SITE)
frappe.connect()
frappe.flags.mute_emails = True

from university_finance.api import fee_lifecycle  # noqa: E402
from university_finance.api.student_fees import create_student_fee  # noqa: E402

fee_lifecycle._enqueue_fee_sync = lambda *a, **k: None  # le campus n'est pas de ces parcours
PROGRAMME, ANNEE, COMBIEN = "RFG23", "2026-2027", 20
if frappe.conf.get("environment") == "production":
    sys.exit("Refusé : ce site se dit en production.")


def creer(doctype, **champs):
    return frappe.get_doc({"doctype": doctype, **champs}).insert(ignore_permissions=True)


# --- Ce que le passage précédent a laissé ---
siens = {"student_id": ["like", "RF-G23-%"]}
frais = frappe.get_all("Student Fee", siens, pluck="name") or ["—"]
fiches = frappe.get_all("Online Payment", {"student_id": ["like", "RF-G23-%"]}, ["name", "payout"])
virements = list({f.payout for f in fiches if f.payout}) or ["—"]
pieces = [f.name for f in fiches] + virements
for doctype in ("Student Fee Payment", "Fee Refund", "Fee Adjustment"):
    pieces += frappe.get_all(doctype, {"student_fee": ["in", frais]}, pluck="name")
for ecriture in {e for p in pieces for e in frappe.get_all("Journal Entry", {"cheque_no": ["like", f"%{p}%"]}, pluck="name")}:
    for doctype, lien in (("GL Entry", "voucher_no"), ("Journal Entry Account", "parent"), ("Journal Entry", "name")):
        frappe.db.delete(doctype, {lien: ecriture})
frappe.db.delete("Online Payment", {"name": ["in", [f.name for f in fiches] or ["—"]]})
frappe.db.delete("Online Payout", {"name": ["in", virements]})
frappe.db.delete("Online Payment Link", siens)
frappe.db.delete("Fee Schedule Item", {"fee_reference": ["in", frais]})
for doctype in ("Student Fee Payment", "Fee Refund", "Fee Credit Note", "Fee Adjustment"):
    frappe.db.delete(doctype, {"student_fee": ["in", frais]})
frappe.db.delete("Student Fee", siens)
frappe.db.delete("Integration Log", {"source_name": ["in", frais]})
frappe.db.delete("Integration Log", {"pivot_ids": ["like", "%RF-G23-%"]})
frappe.db.delete("UF Person", {"last_name": ["like", "Rf-g En-ligne%"]})

# --- Une grille à lui, et des étudiants qui n'ont rien payé ---
if not frappe.db.exists("UF Program Ref", PROGRAMME):
    creer("UF Program Ref", program_code=PROGRAMME, program_name="Paiement en ligne, essai")
if not frappe.db.exists("Finance Parameter", {"parameter_key": f"FINANCE.FEE.SCHEDULE.{ANNEE}"}):
    creer(
        "Finance Parameter", parameter_key=f"FINANCE.FEE.SCHEDULE.{ANNEE}", effective_from="2026-01-01", is_active=1,
        parameter_value="30@2027-01-31; 40@2027-03-31; 30@2027-05-31",
    )  # fmt: skip
if not frappe.db.exists("Fee Tariff", {"program": PROGRAMME, "academic_year": ANNEE}):
    creer(
        "Fee Tariff", program=PROGRAMME, academic_year=ANNEE, effective_from="2026-01-01", registration_fee=50_000,
        tuition_fee=600_000, is_active=1,
    )  # fmt: skip
frappe.db.set_single_value("Fiscal Social Settings", "gl_posting_enabled", 1)  # sans écriture, rien ne se compte
for rang in range(1, COMBIEN + 1):
    creer("UF Person", person_id=f"PERS-9823{rang:02d}", first_name="Awa", last_name=f"Rf-g En-ligne {rang:02d}", financial_person_status="student")
    rendu = create_student_fee(student_id=f"RF-G23-{rang:02d}", person_id=f"PERS-9823{rang:02d}", program=PROGRAMME, academic_year=ANNEE)
    if rendu.get("status") != "success":
        sys.exit(f"{rang} : {rendu}")

# --- Allumé, contre le faux prestataire : le serveur ne parle à cette machine que sur un site qui autorise les essais ---
for cle, valeur in (
    ("online_payment_mode", "essai"), ("online_payment_secret_key", f"sk_{secrets.token_hex(20)}"),
    ("online_payment_notice_secret", f"wh_{secrets.token_hex(20)}"), ("online_payment_page_url", "http://127.0.0.1:4322/payer"),
    ("online_payment_bench_address", "http://127.0.0.1:8099"), ("allow_tests", True),
):  # fmt: skip
    update_site_config(cle, valeur, validate=False)
# Le réglage s'écrit sans sa garde : l'allumer à deux a ses propres essais, au serveur.
etat = frappe.db.get_value("Finance Parameter", {"parameter_key": "FINANCE.ONLINE.STATE"})
frappe.db.set_value("Finance Parameter", etat, {"parameter_value": "ALLUME", "is_active": 1})
frappe.db.commit()
frappe.clear_cache()
print(f"Le paiement en ligne est allumé sur {SITE}, contre le faux prestataire : {COMBIEN} étudiants n'ont rien payé.")
