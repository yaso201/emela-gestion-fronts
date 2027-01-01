#!/usr/bin/env bash
# Fait naître un site vide, comme le jour du serveur, pour le parcours « le premier jour » (tests/vide). Il a sa base, ses files,
# son serveur et ses ouvriers : rien n'est partagé avec les autres sites du bench.
#   naitre.sh <bench> <vide-…> <dossier de travail, hors dépôt>      le site d'avant, dans ce dossier, s'efface
#   naitre.sh --arreter <dossier de travail>
# EMELA_CODE : un dossier `apps` à lire à la place de celui du bench. À lancer par le compte du bench, jamais en root.
# Il n'installe rien de plus que `scripts/serveur` : un employeur vide, aucun salarié, un administrateur (naitre.py).
set -euo pipefail
ici=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PORT=${EMELA_VIDE_PORT:-8004} BASE=3398 CACHE=6484 FILE=6485

arreter() { # dossier
  local f
  for f in web court long; do [ ! -s "$1/$f.pid" ] || kill -- "-$(cat "$1/$f.pid")" 2>/dev/null || true; done
  for f in $CACHE $FILE; do redis-cli -p "$f" shutdown nosave 2>/dev/null || true; done
  [ ! -s "$1/base.pid" ] || kill "$(cat "$1/base.pid")" 2>/dev/null || true
  sleep 3
}
if [ "${1:-}" = --arreter ]; then arreter "${2:?le dossier de travail}"; exit 0; fi

bench=${1:?le bench} site=${2:?le site, vide-…} travail=${3:?le dossier de travail}
case "$site" in vide-*) ;; *) echo "Ce script efface un site : il ne prend qu'un nom en « vide-… »." >&2; exit 1 ;; esac
[ "$(id -u)" != 0 ] || { echo "Par le compte du bench, pas en root." >&2; exit 1; }
[ ! -e "$travail" ] || [ -e "$travail/.vide" ] || { echo "$travail n'est pas un dossier de ce script : il ne s'efface pas." >&2; exit 1; }
umask 077
arreter "$travail"
rm -rf "${travail:?}" "${bench:?}/sites/${site:?}"
mkdir -p "$travail" "$bench/sites/$site"/{public/files,private/files,private/backups,logs,locks}
touch "$travail/.vide"

mariadb-install-db --no-defaults --datadir="$travail/base" --auth-root-authentication-method=socket --auth-root-socket-user="$(id -un)" \
  --skip-test-db >"$travail/base.log" 2>&1
setsid nohup mariadbd --no-defaults --datadir="$travail/base" --socket="$travail/s" --pid-file="$travail/base.pid" --bind-address=127.0.0.1 \
  --port=$BASE --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci --innodb-buffer-pool-size=512M >>"$travail/base.log" 2>&1 &
for f in $CACHE $FILE; do redis-server --port "$f" --bind 127.0.0.1 --save "" --daemonize yes --dir "$travail" >/dev/null; done
for _ in $(seq 60); do mariadb --no-defaults --socket="$travail/s" -e 'select 1' >/dev/null 2>&1 && break; sleep 1; done

export FRAPPE_REDIS_CACHE=redis://127.0.0.1:$CACHE FRAPPE_REDIS_QUEUE=redis://127.0.0.1:$FILE FRAPPE_DB_PORT=$BASE TZ=Africa/Porto-Novo PYTHONDONTWRITEBYTECODE=1
[ -z "${EMELA_CODE:-}" ] || export PYTHONPATH="$EMELA_CODE/benin_hr:$EMELA_CODE/university_finance:$EMELA_CODE/insights_app"
cd "$bench/sites"
python=../env/bin/python
"$python" "$ici/naitre.py" base "$site" "$travail" "$BASE" "$CACHE" "$FILE" | mariadb --no-defaults --socket="$travail/s"
"$python" "$ici/naitre.py" site "$site" "$travail" "$BASE" >"$travail/naissance.log" 2>&1 || { tail -20 "$travail/naissance.log" >&2; exit 1; }
"$python" -m frappe.utils.bench_helper frappe --site "$site" migrate >"$travail/migration.log" 2>&1 || { tail -20 "$travail/migration.log" >&2; exit 1; }
"$python" "$ici/naitre.py" premier "$site" "$travail"

lancer() { local nom=$1; shift; setsid nohup "$python" -m frappe.utils.bench_helper frappe "$@" >"$travail/$nom.log" 2>&1 & echo $! >"$travail/$nom.pid"; }
lancer web --site "$site" serve --port "$PORT" --noreload
lancer court worker --queue short
lancer long worker --queue long,default
for _ in $(seq 60); do
  curl -sf --noproxy '*' -H "Host: $site" -o /dev/null "http://127.0.0.1:$PORT/api/method/ping" && { echo "$site est né : http://127.0.0.1:$PORT, comptes dans $travail/comptes.json"; exit 0; }
  sleep 1
done
echo "Le site ne répond pas : voir $travail/web.log" >&2
exit 1
