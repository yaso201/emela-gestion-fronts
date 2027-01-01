"""La méthode des créances, allumée ou éteinte à la main sur un bench Frappe de développement (creances.spec.ts, « allumée »).

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/creances.py gestion-dev allumer      # ou : eteindre

En vrai, elle ne s'allume qu'à deux, au premier jour d'un exercice, et ne s'éteint plus. Ici elle commence aujourd'hui : ce qui a été payé
aujourd'hui est donc reculé d'un jour. « eteindre » efface ses fiches et ses écritures. Tout est fictif.
"""

import sys

import frappe
from frappe.utils import add_days, today

if len(sys.argv) != 3 or sys.argv[2] not in ("allumer", "eteindre"):
    sys.exit(__doc__)
SITE = sys.argv[1]
if not SITE.endswith(("-dev", "-test")):
    sys.exit("Refusé : ces données ne vont que sur un site de développement, « …-dev » ou « …-test ».")
frappe.init(site=SITE)
frappe.connect()
frappe.flags.mute_emails = True

from university_finance.api import fee_receivable  # noqa: E402

METHODE, FICHE = "FINANCE.RECEIVABLE.METHOD", "Creance Jour"

for ecriture in frappe.get_all("Journal Entry", {"cheque_no": ["like", "UF-CREA-%"]}, pluck="name"):
    for doctype, lien in (("GL Entry", "voucher_no"), ("Payment Ledger Entry", "voucher_no"), ("Journal Entry Account", "parent"), ("Journal Entry", "name")):
        frappe.db.delete(doctype, {lien: ecriture})
# L'argent reçu pendant qu'elle était allumée revient au produit, comme s'il était entré sans elle : un autre jour, elle se rallume juste.
produit = frappe.db.get_value("Account", {"account_number": "7066", "is_group": 0}, "name")
for doctype, lien in (("GL Entry", "voucher_no"), ("Journal Entry Account", "parent")):
    frappe.db.sql(
        f"""update `tab{doctype}` l join `tabJournal Entry` e on e.name = l.{lien} join `tabAccount` c on c.name = l.account
        set l.account = %s, l.party_type = null, l.party = null where e.cheque_no like 'UF-%%' and c.account_number = '4111'""", produit)
frappe.db.delete("Creance Jour Ligne")
frappe.db.delete(FICHE)
frappe.db.delete("Finance Parameter", {"parameter_key": METHODE})
if sys.argv[2] == "allumer":
    hier, siennes = add_days(today(), -1), frappe.get_all("Journal Entry", {"cheque_no": ["like", "UF-%"], "posting_date": today()}, pluck="name")
    for doctype, champ in (("GL Entry", "voucher_no"), ("Payment Ledger Entry", "voucher_no"), ("Journal Entry", "name")):
        frappe.db.set_value(doctype, {champ: ["in", siennes or ["—"]]}, "posting_date", hier, update_modified=False)
    frappe.get_doc({
        "doctype": "Finance Parameter", "name": "RF-G25-METHODE", "parameter_key": METHODE, "parameter_value": "FACTURATION", "effective_from": today(),
        "is_active": 1}).db_insert()  # fmt: skip
    fee_receivable.nightly()
frappe.db.commit()
print(f"Créances : {'allumées' if fee_receivable.is_on(today()) else 'éteintes'}, {frappe.db.count(FICHE)} fiche(s)")
