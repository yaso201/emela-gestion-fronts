"""Les factures du parcours « fin d'exercice, AIB du mois » (cloture.spec.ts), pour un bench Frappe de développement.

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/cloture.py gestion-dev

Un gardiennage de juillet à septembre 2026, facturé en septembre : 92 000 F pour 92 jours, dont 62 avant la fin de l'exercice. Le mois
passé, deux factures avec AIB et une écriture qui en porte sans facture. Relancé, il efface les siennes et les refait. Tout est fictif.
"""

import sys

import frappe
from frappe.utils import add_days, add_months, get_first_day, today

if len(sys.argv) != 2:
    sys.exit(__doc__)
SITE = sys.argv[1]
if not SITE.endswith(("-dev", "-test")):
    sys.exit("Refusé : ces données ne vont que sur un site de développement, « …-dev » ou « …-test ».")
frappe.init(site=SITE)
frappe.connect()
frappe.flags.mute_emails = True
SOCIETE = frappe.defaults.get_global_default("company")
SAISIE = "rf-g-compta@exemple.test"
CENTRE = frappe.db.get_value("Company", SOCIETE, "cost_center")
MARQUE, EXERCICE = "RFG20", "2025-2026"
MOIS = get_first_day(add_months(today(), -1))


def compte(numero):
    return frappe.db.get_value("Account", {"account_number": numero, "company": SOCIETE, "is_group": 0})


# --- Ce que le passage précédent a laissé ---
def effacer(doctype, nom):
    for ligne in ("GL Entry", "Payment Ledger Entry"):
        frappe.db.delete(ligne, {"voucher_no": nom})
    for enfant in frappe.get_meta(doctype).get_table_fields():
        frappe.db.delete(enfant.options, {"parent": nom})
    frappe.db.delete(doctype, {"name": nom})


for doctype, champ in (("Purchase Invoice", "bill_no"), ("Journal Entry", "cheque_no")):
    for nom in frappe.get_all(doctype, {champ: ["like", f"{MARQUE}%"]}, pluck="name"):
        effacer(doctype, nom)
DEBUT, FIN = "2025-09-01", "2026-08-31"
if not frappe.db.exists("Fiscal Year", EXERCICE):
    # Un site né avant le 31/12 porte l'exercice civil « 2026 », posé par ERPNext : il chevauche. Il commence après le nôtre.
    for nom in frappe.get_all("Fiscal Year", {"year_start_date": ["between", [DEBUT, FIN]], "year_end_date": [">", FIN]}, pluck="name"):
        frappe.db.set_value("Fiscal Year", nom, {"year_start_date": add_days(FIN, 1), "is_short_year": 1})
    frappe.get_doc({"doctype": "Fiscal Year", "year": EXERCICE, "year_start_date": DEBUT, "year_end_date": FIN}).insert(ignore_permissions=True)
for fiche in frappe.get_all("Regularisation Exercice", {"fiscal_year": EXERCICE}, ["name", "closing_entry", "opening_entry"]):
    for ecriture in filter(None, (fiche.closing_entry, fiche.opening_entry)):
        effacer("Journal Entry", ecriture)
    effacer("Regularisation Exercice", fiche.name)


def fournisseur(nom, ifu=None):
    if not frappe.db.exists("Supplier", nom):
        frappe.get_doc({"doctype": "Supplier", "supplier_name": nom, "supplier_group": frappe.db.get_value("Supplier Group", {"is_group": 0}),
                        "tax_id": ifu}).insert(ignore_permissions=True)
    return nom


def facture(nom, numero, charge, montant, jour, aib=0, sens="4475", ifu=None, **periode):
    taxes = [{"charge_type": "Actual", "add_deduct_tax": "Deduct" if sens == "4475" else "Add", "category": "Total", "account_head": compte(sens),
              "description": "AIB", "tax_amount": aib, "cost_center": CENTRE}] if aib else []
    piece = frappe.get_doc({
        "doctype": "Purchase Invoice", "company": SOCIETE, "supplier": fournisseur(nom, ifu), "bill_no": f"{MARQUE}-{numero}", "bill_date": jour,
        "set_posting_time": 1, "posting_date": jour, "due_date": add_days(jour, 30), "credit_to": compte("4011"), "taxes": taxes, **periode,
        "items": [{"item_name": nom, "description": nom, "uom": "Nos", "qty": 1, "rate": montant, "expense_account": compte(charge), "cost_center": CENTRE}]})
    piece.insert(ignore_permissions=True)
    piece.submit()


facture("Rf-g Gardiennage", "1", "6324", 92000, "2026-09-10", from_date="2026-07-01", to_date="2026-09-30")
facture("Rf-g Cabinet d'audit", "2", "6324", 800000, add_days(MOIS, 4), aib=8000)
facture("Rf-g Fournitures", "3", "6055", 500000, add_days(MOIS, 5), aib=5000, sens="4492", ifu="3200000090021")
frappe.set_user(SAISIE)
ecriture = frappe.get_doc({
    "doctype": "Journal Entry", "company": SOCIETE, "posting_date": add_days(MOIS, 6), "cheque_no": f"{MARQUE}-4", "cheque_date": add_days(MOIS, 6), "accounts": [
        {"account": compte("6324"), "debit_in_account_currency": 7000, "cost_center": CENTRE},
        {"account": compte("4475"), "credit_in_account_currency": 7000}]}).insert(ignore_permissions=True)
frappe.set_user("Administrator")
ecriture.submit()
frappe.db.commit()
print("Fin d'exercice : 3 factures, 1 écriture à expliquer")
