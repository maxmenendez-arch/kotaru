#!/bin/sh
# Arranca un Postgres 16 desechable para las pruebas (puerto 54329) y muestra la URL.
# Uso: eval "$(sh scripts/pg-local.sh)"  → exporta DATABASE_URL_PRUEBAS
set -eu
BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)
[ -n "$BIN" ] || { echo "echo 'No hay binarios de Postgres en esta máquina' >&2"; exit 1; }
DIR="$(cd "$(dirname "$0")/.." && pwd)/.pg-local"
PUERTO=${E24_PG_PUERTO:-54329}
if [ ! -f "$DIR/PG_VERSION" ]; then
  mkdir -p "$DIR"
  if [ "$(id -u)" = "0" ]; then chown postgres "$DIR" 2>/dev/null || true; fi
  RUN=""; [ "$(id -u)" = "0" ] && RUN="runuser -u postgres --"
  $RUN "$BIN/initdb" -D "$DIR" -A trust -U e24 >/dev/null
fi
RUN=""; [ "$(id -u)" = "0" ] && RUN="runuser -u postgres --"
if ! $RUN "$BIN/pg_ctl" -D "$DIR" status >/dev/null 2>&1; then
  $RUN "$BIN/pg_ctl" -D "$DIR" -o "-p $PUERTO -k /tmp -c listen_addresses=127.0.0.1" -l "$DIR/log" -w start >/dev/null
fi
$RUN "$BIN/psql" -h 127.0.0.1 -p $PUERTO -U e24 -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='e24_pruebas'" | grep -q 1 \
  || $RUN "$BIN/createdb" -h 127.0.0.1 -p $PUERTO -U e24 e24_pruebas
echo "export DATABASE_URL_PRUEBAS=postgres://e24@127.0.0.1:$PUERTO/e24_pruebas"
