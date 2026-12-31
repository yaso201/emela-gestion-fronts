#!/usr/bin/env bash
# Construit les deux applications et les sert comme le vrai serveur (Node), contre un back Frappe de développement.
#   tests/ecrans/banc/servir.sh          4321 : espace du salarié · 4322 : RH · Ctrl-C arrête tout
# PUBLIC_FRAPPE_URL change le back (par défaut http://127.0.0.1:8001).
set -euo pipefail

racine=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
travail=$(mktemp -d "${TMPDIR:-/tmp}/emela-servir.XXXXXX")
export PUBLIC_FRAPPE_URL=${PUBLIC_FRAPPE_URL:-http://127.0.0.1:8001}
export ASTRO_TELEMETRY_DISABLED=1
export TZ=Africa/Porto-Novo # l'heure du vrai serveur : sans elle, de minuit à une heure, les pages vivent la veille

for port in 4321 4322; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Le port $port est déjà pris : arrête d'abord ce qui l'occupe." >&2
    exit 1
  fi
done

cd "$racine"
pnpm -r build

trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
servir() { # application, port
  HOST=127.0.0.1 PORT=$2 exec node "$racine/apps/$1/dist/server/entry.mjs" >"$travail/$1.log" 2>&1
}
servir self-service 4321 &
servir rh 4322 &

for port in 4321 4322; do
  for _ in $(seq 60); do
    curl -sf --noproxy '*' -o /dev/null "http://127.0.0.1:$port/connexion" && break
    sleep 1
  done
  curl -sf --noproxy '*' -o /dev/null "http://127.0.0.1:$port/connexion" || {
    echo "Le port $port ne répond pas : voir $travail" >&2
    exit 1
  }
done
echo "Prêt : http://127.0.0.1:4321 (salarié) et http://127.0.0.1:4322 (RH), back $PUBLIC_FRAPPE_URL. Journaux : $travail"
wait
