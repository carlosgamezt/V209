#!/usr/bin/env bash
# FEL DENTRO DE CORE · paso 3: el SERVIDOR (TypeScript) contra la base transformada.
# Copia FEL a una carpeta temporal, transforma el SQL (public/api → fel/fel_api) y el SQL dentro del TypeScript (public → fel; ver esquema_core.py --ts),
# fija la Data API en el perfil «fel_api» (lo que en producción hará FEL_DATA_API_ESQUEMA=fel_api) y corre las pruebas del servidor indicadas. No toca ningún proyecto de Supabase.
#   bash tools/servidor-core.sh [archivos de prueba relativos a demo-facturacion/ ...]     (sin argumentos: todas las de demo-facturacion/tests)
#   Variables: FEL_CORE_TMP (carpeta de trabajo), FEL_CORE_SOLO_PREPARAR=1 (solo prepara la copia)
set -uo pipefail
RAIZ=$(cd "$(dirname "$0")/.." && pwd); TMP=${FEL_CORE_TMP:-$(mktemp -d)}
rm -rf "$TMP/fel" && mkdir -p "$TMP" && cp -r "$RAIZ" "$TMP/fel" && cd "$TMP/fel" || exit 1
find supabase docs tools -name '*.sql' -print0 | xargs -0 python3 tools/esquema_core.py || exit 1
python3 tools/esquema_core.py tools/cadena-migraciones.sh || exit 1
find supabase docs tools -name '*.sql' -print0 | xargs -0 sed -i '1i set search_path = fel, public, extensions;'
sed -i '1i create schema if not exists fel;' supabase/migrations/20261110000100_fel_base.sql tools/shim_supabase.sql
sed -i '1a grant usage on schema fel to authenticated;   -- en CORE el esquema es nuevo: sin este USAGE la Data API da 403 (M-Z25 lo concede en la base ya montada)' supabase/migrations/20261110000100_fel_base.sql
find demo-facturacion proveedores agente-local -name '*.ts' -not -path '*/node_modules/*' -print0 | xargs -0 python3 tools/esquema_core.py --ts || exit 1
sed -i 's/^let esquemaPorOmision = "api";/let esquemaPorOmision = "fel_api";/' demo-facturacion/src/puerto_datos.ts
grep -q '^let esquemaPorOmision = "fel_api";' demo-facturacion/src/puerto_datos.ts || { echo "no se pudo fijar fel_api"; exit 1; }
[ "${FEL_CORE_SOLO_PREPARAR:-}" = "1" ] && { echo "copia lista en $TMP/fel"; exit 0; }
cd demo-facturacion && if [ $# -gt 0 ]; then deno test -A --quiet "$@"; else deno test -A --quiet tests/; fi
