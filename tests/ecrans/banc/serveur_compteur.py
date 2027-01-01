"""Le serveur de Frappe, avec un compteur : une ligne JSON par demande (durée, requêtes, les plus répétées).

    cd sites && ../env/bin/python <ce fichier> <site> <port> <sortie.jsonl>

À lancer à la place de `bench serve`, sur un site de développement ; `mesurer.mjs` lit sa sortie. Les valeurs des requêtes n'y entrent pas."""
import json
import re
import sys
import threading
import time
from collections import Counter

import frappe
import frappe.app
from werkzeug.serving import run_simple
from frappe.database.database import Database
SITE, PORT, SORTIE = sys.argv[1], int(sys.argv[2]), sys.argv[3]
etat = threading.local()
vrai = Database.sql


def sql(self, query, *a, **k):
    d = time.perf_counter()
    try:
        return vrai(self, query, *a, **k)
    finally:
        if getattr(etat, "vues", None) is not None:
            q = re.sub(r"\s+", " ", re.sub(r"'(?:[^'\\]|\\.)*'|\b\d+(?:\.\d+)?\b", "?", str(query)))
            q = re.sub(r"\((?:\?|%s)(?:\s*,\s*(?:\?|%s))*\)", "(?)", q)
            etat.vues[q[:260]] += 1
            etat.temps[q[:260]] += time.perf_counter() - d


Database.sql = sql
appli = frappe.app.application


def mesuree(environ, start_response):
    etat.vues, etat.temps, statut, d = Counter(), Counter(), [], time.perf_counter()

    def rep(code, entetes, erreur=None):
        statut.append(code)
        return start_response(code, entetes, erreur)

    r = appli(environ, rep)
    with open(SORTIE, "a") as f:
        f.write(json.dumps({"chemin": environ["PATH_INFO"], "q": environ.get("QUERY_STRING", "")[:200], "m": environ["REQUEST_METHOD"], "statut": statut[-1], "s": round(time.perf_counter() - d, 3),
            "n": sum(etat.vues.values()), "sql_s": round(sum(etat.temps.values()), 3), "rep": etat.vues.most_common(4), "lentes": [(q, round(t, 3)) for q, t in etat.temps.most_common(3)]}) + "\n")
    etat.vues = None
    return r


frappe.app._site = SITE
frappe.app._sites_path = "."
run_simple("127.0.0.1", PORT, mesuree, threaded=True, use_reloader=False)
