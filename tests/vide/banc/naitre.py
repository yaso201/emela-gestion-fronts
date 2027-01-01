"""Ce que l'installation fait avant la première personne, et rien d'autre. Voir naitre.sh, qui appelle chaque étape.

Aucun employeur, aucune banque, aucun salarié, aucun prix : c'est au parcours de les poser, à l'écran. Un seul administrateur, et la clé
du campus, comme à l'étape 3 du jour du serveur ; son mot de passe, et ceux que chacun choisira, naissent ici au hasard, dans un fichier 600 hors dépôt."""

import json
import os
import secrets
import sys
from pathlib import Path

etape, site, travail = sys.argv[1], sys.argv[2], Path(sys.argv[3])
assert site.startswith("vide-"), "un site « vide-… », et aucun autre"
NOM = site.replace("-", "_")
# Ceux qui entreront : l'administrateur et la clé du campus existent à la naissance, comme au jour du serveur. Les autres, à l'écran.
COMPTES = ("admin", "admin2", "direction", "drh", "gestpaie", "finance", "compta", "chefcompta", "caissiere", "salarie", "machine")


def base(port, cache, file):
    mot = secrets.token_urlsafe(24)
    conf = Path(site, "site_config.json")
    conf.touch(mode=0o600)
    conf.write_text(json.dumps({
        "db_name": NOM, "db_password": mot, "db_type": "mariadb", "db_host": "127.0.0.1", "db_port": int(port),
        "redis_cache": f"redis://127.0.0.1:{cache}", "redis_queue": f"redis://127.0.0.1:{file}",
        "host_name": f"http://127.0.0.1:{os.environ.get('EMELA_VIDE_PORT', '8004')}",
        "password_page_url": os.environ.get("EMELA_ESS_URL", "http://127.0.0.1:4331") + "/mot-de-passe",
        "environment": "recette"}, indent=1))  # fmt: skip
    print(f"CREATE DATABASE {NOM} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;")
    for hote in ("localhost", "127.0.0.1"):
        print(f"CREATE USER '{NOM}'@'{hote}' IDENTIFIED BY '{mot}'; GRANT ALL ON {NOM}.* TO '{NOM}'@'{hote}';")


def naitre(port):
    import frappe
    from frappe.installer import _new_site

    apps = [a for a in Path("apps.txt").read_text().split() if a != "frappe"]
    frappe.init(site=site, new_site=True)
    # Le mot de passe d'« Administrator » n'est gardé nulle part : le parcours n'en a pas l'usage.
    _new_site(NOM, site, None, None, secrets.token_hex(32), install_apps=apps, force=True, db_type="mariadb", db_host="127.0.0.1",
              db_port=int(port), setup_db=False)  # fmt: skip


def premier():
    import frappe
    from frappe.utils.password import update_password

    frappe.init(site=site)
    frappe.connect()
    try:
        # Ce que `scripts/serveur/reglages.py` pose, pour ce qui se voit à l'écran ; et la boîte aux lettres du parcours (boite.ts).
        for champ, valeur in {"language": "fr", "time_zone": "Africa/Porto-Novo", "enable_password_policy": 1, "minimum_password_score": "3"}.items():
            frappe.db.set_single_value("System Settings", champ, valeur)
        frappe.flags.in_patch = True  # la validation ouvrirait une connexion
        for autre in frappe.get_all("Email Account", pluck="name"):
            frappe.db.set_value("Email Account", autre, {"enable_outgoing": 0, "default_outgoing": 0, "enable_incoming": 0, "default_incoming": 0})
        frappe.get_doc({
            "doctype": "Email Account", "email_account_name": "Parcours", "email_id": "parcours@exemple.test", "enable_outgoing": 1, "default_outgoing": 1,
            "smtp_server": "127.0.0.1", "smtp_port": int(os.environ.get("EMELA_BOITE", "8026")), "no_smtp_authentication": 1, "use_tls": 0, "awaiting_password": 0,
        }).insert(ignore_permissions=True)  # fmt: skip
        frappe.flags.in_patch = False
        mots = {cle: f"Rf-{secrets.token_urlsafe(18)}-9z" for cle in COMPTES}
        for cle, nom, role in (("admin", "Administrateur", "System Manager"), ("machine", "Campus", "Integration Service")):
            adresse = f"rf-g-{cle}@exemple.test"
            frappe.flags.mute_emails = True
            fiche = frappe.get_doc({"doctype": "User", "email": adresse, "first_name": "Rf-g", "last_name": nom, "send_welcome_email": 0})
            fiche.insert(ignore_permissions=True)
            fiche.add_roles(role)
            update_password(adresse, mots[cle])
        frappe.db.commit()
        fichier = travail / "comptes.json"
        fichier.touch(mode=0o600)
        fichier.write_text(json.dumps(mots))
        print({dt: frappe.db.count(dt) for dt in ("Employee", "Localized Contract", "Payroll Run", "Student Fee", "Fee Tariff", "Journal Entry")})
    finally:
        frappe.destroy()


{"base": base, "site": naitre, "premier": premier}[etape](*sys.argv[4:])
