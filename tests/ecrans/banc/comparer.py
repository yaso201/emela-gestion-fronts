"""L'ancien code et le nouveau rendent-ils la même chose ? Les lectures que `mesurer.mjs` a provoquées, reposées mot pour mot.

    cd sites && PYTHONPATH=<apps d'un code> ../env/bin/python <ce fichier> <site> lire <mesure.jsonl> <réponses.json>
    python3 <ce fichier> - comparer <avant.json> <après.json>

`lire` : chaque demande distincte (qui, quoi, avec quoi) s'exécute sous son compte, dans une transaction qu'on défait. À lancer deux fois,
une par code ; `comparer` dit ce qui diffère, et ce que chacun a coûté."""
import json
import sys
import time


def lire(site, journal, sortie):
    import frappe
    from frappe.database.database import Database

    faites, vrai = [0], Database.sql

    def sql(self, *a, **k):
        faites[0] += 1
        return vrai(self, *a, **k)

    Database.sql = sql
    frappe.init(site=site)
    frappe.connect()
    frappe.local.lang, rendu = "fr", {}
    for ligne in open(journal):
        d = json.loads(ligne)
        nom = d["chemin"].removeprefix("/api/method/")
        cle = json.dumps([d.get("qui"), nom, d.get("avec")], sort_keys=True)
        if nom == d["chemin"] or nom.startswith(("frappe.", "login", "logout", "ping")) or not d["statut"].startswith("200") or cle in rendu or not d.get("qui"):
            continue
        frappe.set_user(d["qui"])
        frappe.local.lang = "fr"
        if hasattr(frappe.local, "request_cache"):
            frappe.local.request_cache.clear()
        frappe.local.message_log, frappe.local.form_dict, frappe.flags.mute_emails = [], frappe._dict(d["avec"] or {}), True
        faites[0], debut = 0, time.perf_counter()
        try:
            dit = frappe.call(frappe.get_attr(nom), **(d["avec"] or {}))
            dit = json.loads(frappe.as_json(dit))
        except Exception as e:
            dit = f"{type(e).__name__}: {e}"
        rendu[cle] = {"dit": dit, "s": round(time.perf_counter() - debut, 3), "n": faites[0]}
        frappe.db.rollback()
    json.dump(rendu, open(sortie, "w"))
    print(len(rendu), "lectures")


def comparer(avant, apres):
    a, b = json.load(open(avant)), json.load(open(apres))
    differents = [cle for cle in a if cle in b and a[cle]["dit"] != b[cle]["dit"]]
    for cle in differents:
        print("DIFFÈRE", cle[:200])
        print("   ", str(a[cle]["dit"])[:300], "\n   ", str(b[cle]["dit"])[:300])
    gagne = sorted(((a[c]["n"] - b[c]["n"], a[c]["n"], b[c]["n"], a[c]["s"], b[c]["s"], c) for c in a if c in b), reverse=True)
    for _ecart, na, nb, sa, sb, cle in [g for g in gagne if g[0]][:40]:
        print(f"{na:6} → {nb:5} requêtes   {sa:6.2f} → {sb:5.2f} s   {json.loads(cle)[1]}")
    print(f"{len(a)} avant, {len(b)} après, {len(set(a) & set(b))} comparées, {len(differents)} différentes")
    return 1 if differents or set(a) != set(b) else 0


if sys.argv[2] == "lire":
    lire(sys.argv[1], sys.argv[3], sys.argv[4])
else:
    sys.exit(comparer(sys.argv[3], sys.argv[4]))
