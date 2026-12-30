#!/usr/bin/env bash
# Construit les deux applications et les sert contre un back Frappe de développement, pour les parcours d'écran.
#   tests/ecrans/banc/servir.sh          4321 : espace du salarié · 4322 : RH · Ctrl-C arrête tout
# PUBLIC_FRAPPE_URL change le back (par défaut http://127.0.0.1:8001).
set -euo pipefail

racine=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
travail=$(mktemp -d "${TMPDIR:-/tmp}/emela-servir.XXXXXX")
export PUBLIC_FRAPPE_URL=${PUBLIC_FRAPPE_URL:-http://127.0.0.1:8001}
export ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false

for port in 4321 4322; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Le port $port est déjà pris : arrête d'abord ce qui l'occupe." >&2
    exit 1
  fi
done

cd "$racine"
pnpm -r build

# wrangler arrive avec l'adaptateur Cloudflare : rien d'autre à installer.
wrangler=$(ls -d "$racine"/node_modules/.pnpm/wrangler@*/node_modules/wrangler/bin/wrangler.js | head -1)

trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
servir() { # application, port, port d'inspection
  mkdir -p "$travail/$1"
  cd "$travail/$1"
  exec node "$wrangler" pages dev "$racine/apps/$1/dist" --ip 127.0.0.1 --port "$2" --inspector-port "$3" \
    --persist-to "$travail/$1/etat" --compatibility-date=2026-01-01 --compatibility-flag=nodejs_compat \
    >"$travail/$1.log" 2>&1
}
servir self-service 4321 9331 &
servir rh 4322 9332 &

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
