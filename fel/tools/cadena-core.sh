#!/usr/bin/env bash
# FEL DENTRO DE CORE (Carlos, 8-dic-2026: la base de producción de NEXA FEL va en el proyecto de CORE, en esquemas propios, sin tocar Sistegua, Hotel ni CORE).
# Copia FEL a una carpeta temporal, transforma TODO su SQL de los esquemas «public»/«api» a «fel»/«fel_api» (tools/esquema_core.py; el rol PUBLIC no se toca)
# y corre la cadena completa de migraciones con sus pruebas, la reversión inversa y la reaplicación, en un PostgreSQL temporal local. No toca ningún proyecto de Supabase.
#   bash tools/cadena-core.sh [modo de cadena-migraciones.sh]      Variables: FEL_PGBIN, FEL_CORE_PGPORT (por omisión 55433), FEL_CORE_TMP
set -uo pipefail
RAIZ=$(cd "$(dirname "$0")/.." && pwd); TMP=${FEL_CORE_TMP:-$(mktemp -d)}
rm -rf "$TMP/fel" && mkdir -p "$TMP" && cp -r "$RAIZ" "$TMP/fel" && cd "$TMP/fel" || exit 1
find supabase docs tools -name '*.sql' -print0 | xargs -0 python3 tools/esquema_core.py || exit 1
python3 tools/esquema_core.py tools/cadena-migraciones.sh || exit 1
# lo que en un proyecto propio resolvía «public» por omisión ahora resuelve «fel» (los roles nexa_app y nexa_sys llevarán el mismo search_path)
find supabase docs tools -name '*.sql' -print0 | xargs -0 sed -i '1i set search_path = fel, public, extensions;'
sed -i '1i create schema if not exists fel;' supabase/migrations/20261110000100_fel_base.sql tools/shim_supabase.sql
sed -i '1a grant usage on schema fel to authenticated;   -- en CORE el esquema es nuevo: sin este USAGE la Data API da 403 (M-Z25 lo concede en la base ya montada)' supabase/migrations/20261110000100_fel_base.sql
FEL_PGPORT=${FEL_CORE_PGPORT:-55433} bash tools/cadena-migraciones.sh "$@"
