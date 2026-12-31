"""Ce qu'il faut aux parcours de la reprise (reprise.spec.ts), pour un bench Frappe de développement.

Depuis le dossier `sites` du bench, après `donnees.py` :
    ../env/bin/python <dépôt>/tests/ecrans/banc/reprise.py gestion-dev

Déclare ce site « site d'essai », sans quoi rien ne s'efface. Chaque passage invente ses personnes, son service et sa fonction, puis les
efface à l'écran : il se rejoue sans relancer ce script. Relancé, le script retire ce qu'un passage arrêté au milieu a laissé.
"""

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
if frappe.conf.get("environment") == "production":
    sys.exit("Refusé : ce site se dit en production.")
update_site_config("reprise_site_essai", 1)
frappe.local.conf.reprise_site_essai = 1

from benin_hr.api.reprise import outil  # noqa: E402

retirees = 0
for nom in frappe.get_all("Lot3 Migration Run", {"owner": "rf-g-admin@exemple.test"}, pluck="name"):
    if frappe.parse_json(frappe.db.get_value("Lot3 Migration Run", nom, "created_json") or "[]"):
        outil.effacer(nom)
    frappe.db.set_value("Lot3 Migration Run", nom, "status", "Draft")  # un passage tué au milieu reste « en cours »
    frappe.delete_doc("Lot3 Migration Run", nom, force=True)
    retirees += 1
frappe.db.commit()
print(f"Site d'essai déclaré. Reprises d'avant retirées : {retirees}.")
