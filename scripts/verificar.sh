#!/bin/sh
# Verificación completa antes de cualquier push: formato, lint, tipos, build y pruebas.
# Arranca el Postgres de pruebas local si no hay DATABASE_URL_PRUEBAS (en CI la pone el flujo).
set -eu
cd "$(dirname "$0")/.."
if [ -z "${DATABASE_URL_PRUEBAS:-}" ]; then eval "$(sh scripts/pg-local.sh)"; fi
export DATABASE_URL_PRUEBAS
pnpm exec prettier --check . --log-level warn
node scripts/comprobar-compose.mjs
pnpm exec eslint . --max-warnings 0
pnpm build
pnpm typecheck
pnpm test
echo "verificar: todo en verde"
