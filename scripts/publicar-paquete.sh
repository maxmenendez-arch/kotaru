#!/bin/sh
# Publica paquete-salida/{paquete.tgz,version.txt} en la rama enfermera24-paquetes de kotaru,
# siempre como un único commit (la rama no acumula historia ni engorda el repositorio).
# El contenedor "api" del VPS lee de:
#   https://raw.githubusercontent.com/maxmenendez-arch/kotaru/enfermera24-paquetes
# GitHub guarda en caché esos archivos hasta 5 minutos: espera antes de reiniciar el proyecto.
set -eu
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
SAL="$RAIZ/paquete-salida"
[ -f "$SAL/paquete.tgz" ] && [ -f "$SAL/version.txt" ] || { echo "Primero: node scripts/empaquetar.mjs" >&2; exit 1; }
if grep -q -- '-sucio' "$SAL/version.txt"; then echo "El paquete se hizo con cambios sin commit: haz commit y vuelve a empaquetar" >&2; exit 1; fi
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cp "$SAL/paquete.tgz" "$SAL/version.txt" "$TMP/"
cat > "$TMP/README.md" <<'TXT'
# enfermera24 · paquetes de despliegue

Rama de solo despliegue: `paquete.tgz` (la versión construida) y `version.txt` (versión y sha256).
Sin secretos. El código fuente está en la rama `enfermera24`.
TXT
cd "$TMP"
git init -q -b enfermera24-paquetes
git add paquete.tgz version.txt README.md
git -c commit.gpgsign=false commit -q -m "paquete $(cat version.txt)"
git push -q --force "$(git -C "$RAIZ" remote get-url origin)" enfermera24-paquetes:enfermera24-paquetes
echo "publicado $(cat version.txt)"
