"""Les étudiants des parcours « réduire, arrêter, rendre » (ajustements.spec.ts), pour un bench Frappe de développement.

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/ajustements.py gestion-dev

Les montants sont ceux des six étudiants du contrat (gestion/G10) : une scolarité de 600 000 F. Relancé, le script efface
ces étudiants et les refait : chaque passage part de zéro, cumuls compris. Tout est fictif.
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

from university_finance.api import applicant_fees, cash_desk, cash_moves, fee_adjustments, fee_lifecycle  # noqa: E402
from university_finance.api.student_fees import create_student_fee, rebill_fees  # noqa: E402

fee_lifecycle._enqueue_fee_sync = lambda *a, **k: None  # le campus n'est pas de ces parcours
PROGRAMME, ANNEE, SUIVANTE = "RFG17", "2026-2027", "2027-2028"
CAISSIER, COLLEGUE = "rf-g-ajuste@exemple.test", "rf-g-ajuste2@exemple.test"


def creer(doctype, **champs):
    return frappe.get_doc({"doctype": doctype, **champs}).insert(ignore_permissions=True)


def poser(doctype, nom, **champs):
    """Une référence reçue d'ailleurs : elle s'écrit telle quelle."""
    frappe.db.delete(doctype, {"name": nom})
    frappe.get_doc({"doctype": doctype, "name": nom, **champs}).db_insert()


def parametre(cle, valeur):
    if not frappe.db.exists("Finance Parameter", {"parameter_key": cle}):
        creer("Finance Parameter", parameter_key=cle, parameter_value=valeur, effective_from="2026-01-01", is_active=1)


# --- Ce que le passage précédent a laissé ---
siens = {"student_id": ["like", "RF-G17-%"]}
frais = frappe.get_all("Student Fee", siens, pluck="name") or ["—"]
pieces = []
for doctype in ("Student Fee Payment", "Fee Refund", "Fee Adjustment"):
    pieces += frappe.get_all(doctype, {"student_fee": ["in", frais]}, pluck="name")
for ecriture in {e for p in pieces for e in frappe.get_all("Journal Entry", {"cheque_no": ["like", f"%{p}%"]}, pluck="name")}:
    for doctype, lien in (("GL Entry", "voucher_no"), ("Journal Entry Account", "parent"), ("Journal Entry", "name")):
        frappe.db.delete(doctype, {lien: ecriture})
frappe.db.delete("Fee Schedule Item", {"fee_reference": ["in", frais]})
for doctype in ("Student Fee Payment", "Fee Refund", "Fee Credit Note", "Fee Adjustment"):
    frappe.db.delete(doctype, {"student_fee": ["in", frais]})
frappe.db.delete("Student Fee", siens)
frappe.db.delete("Integration Log", {"source_name": ["in", frais]})
for motif in ("%RF-G17-%", "%PERS-970%", "%PERS-9790%"):
    frappe.db.delete("Integration Log", {"pivot_ids": ["like", motif]})
frappe.db.delete("UF Person", {"last_name": ["like", "Rf-g Ajuste%"]})
frappe.db.delete("Scholarship Rate", {"scholarship_name": ["like", "Rf-g %"]})
candidatures = frappe.get_all("Applicant Fee", {"applicant_id": ["like", "RF-G17-%"]}, pluck="name") or ["—"]
frappe.db.delete("Applicant Fee Payment", {"applicant_fee": ["in", candidatures]})
frappe.db.delete("Applicant Fee", {"name": ["in", candidatures]})
for compte in (CAISSIER, COLLEGUE):
    frappe.db.delete("Cash Closing", {"cashier": compte, "closing_date": today()})

# --- Une grille, un calendrier, une rentrée d'il y a soixante jours ---
if not frappe.db.exists("UF Program Ref", PROGRAMME):
    creer("UF Program Ref", program_code=PROGRAMME, program_name="Gestion, essai")
parametre(f"FINANCE.FEE.SCHEDULE.{ANNEE}", "30@2027-01-31; 40@2027-03-31; 30@2027-05-31")
parametre(f"FINANCE.FEE.SCHEDULE.{SUIVANTE}", "30@2028-01-31; 40@2028-03-31; 30@2028-05-31")
for annee in (ANNEE, SUIVANTE):
    if not frappe.db.exists("Fee Tariff", {"program": PROGRAMME, "academic_year": annee}):
        creer(
            "Fee Tariff", program=PROGRAMME, academic_year=annee, effective_from="2026-01-01",
            registration_fee=50_000, tuition_fee=600_000, is_active=1,
        )  # fmt: skip
rentree, milieu, fin = (add_days(today(), jours) for jours in (-60, 60, 240))
poser("UF Academic Year Ref", ANNEE, year_code=ANNEE, year_name=ANNEE, year_start_date=rentree, year_end_date=fin)
frappe.db.delete("UF Academic Term Ref", {"academic_year": ANNEE})
for code, debut, terme in (("S1", rentree, milieu), ("S2", add_days(milieu, 1), fin)):
    poser(
        "UF Academic Term Ref", f"{ANNEE}-{code}", term_code=f"{ANNEE}-{code}", term_name=code, academic_year=ANNEE,
        term_start_date=debut, term_end_date=terme,
    )  # fmt: skip
bourse = lambda nom: creer(  # noqa: E731
    "Scholarship Rate", scholarship_name=nom, category="Autre", rate=0.30, is_active=1, validation_status="Validee"
).name
PREMIERE, _SECONDE = bourse("Rf-g Première bourse"), bourse("Rf-g Seconde bourse")
frappe.db.set_single_value("Fiscal Social Settings", "gl_posting_enabled", 1)  # sans écriture, rien ne sort


def etudiant(cle, rang, verse=0, mode="Especes", **corps):
    """Un étudiant, sa scolarité, et ce qu'il a déjà versé au guichet."""
    personne = f"PERS-97{rang:03d}"
    if not frappe.db.exists("UF Person", {"person_id": personne}):
        creer(
            "UF Person", person_id=personne, first_name="Essai", last_name=f"Rf-g Ajuste {cle}",
            financial_person_status="student",
        )  # fmt: skip
    rendu = create_student_fee(
        **{"student_id": f"RF-G17-{cle}", "person_id": personne, "program": PROGRAMME, "academic_year": ANNEE, **corps}
    )
    if rendu.get("status") != "success":
        sys.exit(f"{cle} : {rendu}")
    if verse:
        frappe.set_user(CAISSIER)
        recu = cash_desk.record_payment(rendu["fee_name"], verse, mode, f"RF-G17-{cle}-{frappe.generate_hash(length=6)}")
        frappe.set_user("Administrator")
        return recu["payment_name"]
    return rendu["fee_name"]


etudiant("A", 1, 600_000)
etudiant("B", 2, 200_000, "Virement", bourses_validees=[PREMIERE])
etudiant("C", 3)
etudiant("D1", 4, 250_000)
etudiant("D2", 5, 400_000)
etudiant("D3", 6, 400_000)
etudiant("E", 7, 400_000)
etudiant("F", 8, 650_000, "Virement")
etudiant("F", 8, academic_year=SUIVANTE, trigger_type="repeat")
etudiant("G", 9)  # double clic, réponse perdue
etudiant("H", 10, 400_000)  # une petite somme rendue, puis reprise

# --- Ce que la finance a fait sans la direction, et qu'aucun parcours ne refait ---
versement, accorde = etudiant("L", 11, 45_000, "Virement"), etudiant("M", 12)
frappe.set_user(COLLEGUE)
cash_desk.cancel_payment(versement, "Posé au mauvais étudiant")
fee_adjustments.request_adjustment(accorde, "Remise", 10_000, "Geste d’essai", "PIECE-M", frappe.generate_hash(length=20))
refait = rebill_fees([accorde], "Prix corrigé", keep_deposit=0)
if refait["refused"]:
    sys.exit(f"M : {refait['refused']}")
frappe.set_user("Administrator")

# Ce prix a servi. Laissé, il ouvrirait la grille sur l’année suivante, et le parcours de la grille y poserait le sien.
frappe.db.delete("Fee Tariff", {"program": PROGRAMME, "academic_year": SUIVANTE})

# --- Deux candidats qui ont payé ---
for cle in ("K1", "K2"):
    du = creer(
        "Applicant Fee", applicant_id=f"RF-G17-{cle}", person_id=f"PERS-9790{cle[1]}", applicant_name=f"Essai Rf-g Candidat {cle[1]}",
        session_id="RF-G17", fee_type="Candidature", amount_xof=25_000, currency="XOF", outstanding_amount=25_000,
        payment_status="En attente",
    )  # fmt: skip
    frappe.set_user(CAISSIER if cle == "K1" else COLLEGUE)
    creer(
        "Applicant Fee Payment", applicant_fee=du.name, amount_paid=25_000, payment_mode="Cash", source="manual",
        payment_reference=f"RF-G17-{cle}", payment_status="Validé manuellement",
    )  # fmt: skip
    frappe.set_user("Administrator")
    applicant_fees.mark_fee_amounts_from_payments(du.name)

# --- La caisse du collègue qui rembourse : une caisse vide ne rend rien. Garnie par la banque, à deux ---
manque = 500_000 - cash_desk.day_total(COLLEGUE, today(), "Especes")[1]
if manque > 0:
    frappe.set_user("rf-g-compta@exemple.test")
    retrait = cash_moves.prepare_withdrawal(cash_moves._banks()[0].name, manque, "CHQ-FICTIF-COLLEGUE", COLLEGUE)
    frappe.set_user("rf-g-compta2@exemple.test")
    cash_moves.confirm_cash_move(retrait["name"], manque)
    frappe.set_user("Administrator")

frappe.db.commit()
print("Les étudiants des ajustements sont prêts.")
