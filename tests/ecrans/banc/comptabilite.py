"""Le mois fictif de la comptabilité (comptabilite.spec.ts), pour un bench Frappe de développement.

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/comptabilite.py gestion-dev

Le mois est juin 2026, dans un exercice que rien d'autre n'emploie (2025-2026) : les montants des parcours sont ceux du
corpus, gestion/G24/MOIS-FICTIF.md, comptés à la main. Relancé, le script efface ce qui porte « RF-G24- » et refait le matin
du 1er juin. Tout est fictif.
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
    for file in noms("File", attached_to_doctype=doctype, attached_to_name=["in", pieces]):
        frappe.delete_doc("File", file, force=1, ignore_permissions=True)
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
frappe.db.delete("Cloture Mensuelle", {"company": SOCIETE, "period": ["in", MOIS]})

# --- L'exercice et le matin du 1er juin ---
if not frappe.db.exists("Fiscal Year", EXERCICE):
    frappe.get_doc({"doctype": "Fiscal Year", "year": EXERCICE, "year_start_date": "2025-09-01", "year_end_date": "2026-08-31"}).insert(ignore_permissions=True)


def compte(numero):
    return frappe.db.get_value("Account", {"company": SOCIETE, "account_number": numero, "is_group": 0})


def ecrire(jour, libelle, reference=None, **montants):
    from university_finance.api.expense_payment import server_pays

    doc = frappe.get_doc({
        "doctype": "Journal Entry", "voucher_type": "Journal Entry", "company": SOCIETE, "posting_date": jour, "user_remark": f"RF-G24-{libelle}",
        "cheque_no": reference, "cheque_date": jour if reference else None, "accounts": [
            {"account": compte(numero.strip("c")), "debit_in_account_currency": max(montant, 0), "credit_in_account_currency": max(-montant, 0)}
            for numero, montant in montants.items()]})
    if doc.meta.has_field("cash_drawer"):   # la caisse d'ouverture n'est pas celle d'une personne
        doc.is_opening = "Yes"
    doc.insert(ignore_permissions=True)
    with server_pays():
        doc.submit()


ecrire("2026-05-31", "Ouverture", c5211=4000000, c5711=20000, c1013=-4020000)
ecrire("2026-06-03", "E1 Scolarités reçues par virement", "RF-G24-VR-0301", c5211=1500000, c7066=-1500000)

# Deux fournisseurs que la maison connaît ; le troisième s'ajoute à l'écran.
for nom in ("RF-G24-Bailleur", "RF-G24-Électricité"):
    frappe.get_doc({"doctype": "Supplier", "supplier_name": nom, "supplier_type": "Company",
                    "supplier_group": frappe.db.get_value("Supplier Group", {"is_group": 0})}).insert(ignore_permissions=True)
if not frappe.db.exists("Bank Account", {"account": compte("5211"), "is_company_account": 1}):
    sys.exit("Il manque le compte de banque de l'université : passez d'abord donnees.py.")
frappe.db.commit()
print(f"{SITE} : le mois fictif est au matin du 1er juin 2026.")
