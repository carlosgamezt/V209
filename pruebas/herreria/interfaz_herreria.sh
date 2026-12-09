#!/usr/bin/env bash
# NEXA · Herrería: prueba de interfaz con navegador real contra PostgreSQL LOCAL con herreria_r01 exacto (puente RPC → psql). Nunca toca producción.
# Uso: bash pruebas/herreria/interfaz_herreria.sh [carpeta_capturas]
set -euo pipefail
cd "$(dirname "$0")/../.."
export HER_BD=/tmp/her-ui-$$ HER_PUERTO=$((60300 + RANDOM % 150)) HER_IDS=/tmp/her-ids-$$.env
PGBIN=$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$HER_BD"' -m immediate stop >/dev/null" 2>/dev/null || true; rm -rf "$HER_BD" "$HER_IDS"' EXIT
bash pruebas/herreria/bd_local.sh >/dev/null
node pruebas/herreria/interfaz_herreria.cjs "${1:-}"
