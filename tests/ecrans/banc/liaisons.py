"""Ce qu'il faut aux parcours des liaisons (liaisons.spec.ts), pour un bench Frappe de développement.

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/liaisons.py gestion-dev /chemin/hors-depot/comptes.json

Un seul compte, « machine » : il parle au serveur comme le campus et l'admission, avec leur rôle et rien d'autre. Son mot de passe est tiré ici,
rangé avec les autres, jamais affiché. Chaque passage du parcours invente son étudiant et son programme : il se rejoue sans relancer ce script.
Relancé, le script efface ce que les passages ont laissé.
"""

import json
import secrets
import sys
from pathlib import Path

import frappe
from frappe.utils.password import update_password

if len(sys.argv) != 3:
    sys.exit(__doc__)
SITE, COMPTES = sys.argv[1], Path(sys.argv[2]).resolve()
if not SITE.endswith(("-dev", "-test")):
    sys.exit("Refusé : ces données ne vont que sur un site de développement, « …-dev » ou « …-test ».")
if any((dossier / ".git").exists() for dossier in COMPTES.parents):
    sys.exit("Refusé : le fichier des comptes porte des mots de passe, il reste hors de tout dépôt.")
frappe.init(site=SITE)
frappe.connect()
frappe.flags.mute_emails = True
if frappe.conf.get("environment") == "production":
    sys.exit("Refusé : ce site se dit en production.")

# --- Ce que les passages d'avant ont laissé ---
SIEN = ["like", "RF-G26-%"]
frais = frappe.get_all("Student Fee", {"student_id": SIEN}, pluck="name") or ["—"]
candidats = frappe.get_all("Applicant Fee", {"applicant_id": SIEN}, pluck="name") or ["—"]
versements = frappe.get_all("Applicant Fee Payment", {"applicant_fee": ["in", candidats]}, pluck="name") or ["—"]
for ecriture in {e for f in frais for e in frappe.get_all("Journal Entry", {"cheque_no": ["like", f"%{f}%"]}, pluck="name")}:
    for doctype, lien in (("GL Entry", "voucher_no"), ("Journal Entry Account", "parent"), ("Journal Entry", "name")):
        frappe.db.delete(doctype, {lien: ecriture})
frappe.db.delete("Fee Schedule Item", {"fee_reference": ["in", frais]})
frappe.db.delete("Student Fee Payment", {"student_id": SIEN})  # sinon la caisse du jour les attend encore
frappe.db.delete("Student Fee", {"student_id": SIEN})
frappe.db.delete("Applicant Fee Payment", {"name": ["in", versements]})
frappe.db.delete("Applicant Fee", {"applicant_id": SIEN})
for champ, valeurs in (("source_name", ["in", frais + versements]), ("source_name", SIEN)):
    frappe.db.delete("Integration Log", {champ: valeurs})
frappe.db.delete("Fee Tariff", {"program": SIEN})
frappe.db.delete("Finance Parameter", {"parameter_key": ["like", "FINANCE.FEE.RF-G26-%"]})
frappe.db.delete("UF Program Ref", {"program_code": SIEN})
for rang in range(4, 10):  # [S12 sans année] prend une année de 2040 à 2097
    for doctype, champ, debut in (("Finance Parameter", "parameter_key", "FINANCE.FEE.SCHEDULE."), ("UF Academic Term Ref", "academic_year", ""), ("UF Academic Year Ref", "name", "")):
        frappe.db.delete(doctype, {champ: ["like", f"{debut}20{rang}_-20__"]})
frappe.db.delete("UF Person", {"last_name": ["like", "Rf-g Liaison%"]})

# --- La machine ---
ADRESSE = "rf-g-machine@exemple.test"
if not frappe.db.exists("User", ADRESSE):
    frappe.flags.in_import = True  # le site limite le nombre de comptes créés par heure
    frappe.get_doc({"doctype": "User", "email": ADRESSE, "first_name": "Rf-g", "last_name": "Machine", "send_welcome_email": 0, "enabled": 1}).insert(ignore_permissions=True)
    frappe.flags.in_import = False
frappe.get_doc("User", ADRESSE).add_roles("Integration Service")
comptes = json.loads(COMPTES.read_text())
comptes.setdefault("machine", "Rf-" + secrets.token_urlsafe(18) + "-9z")
update_password(ADRESSE, comptes["machine"])
COMPTES.write_text(json.dumps(comptes))  # le fichier garde ses droits
frappe.db.commit()
frappe.clear_cache()
print(f"La machine des liaisons parle à {SITE} ; rien ne reste des passages d'avant.")
