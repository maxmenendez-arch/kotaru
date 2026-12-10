#!/bin/sh
# Arranque dentro del contenedor (lo llama /iniciar.sh del compose). Va dentro del paquete.
set -eu
cd /opt/e24/actual/api
case "${1:-api}" in
  api) exec node main.js ;;
  worker) exec node worker.js ;;
  *) echo "uso: arranque.sh api|worker" >&2; exit 2 ;;
esac
