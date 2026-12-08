#!/usr/bin/env bash
# DESPACHADOR de las fases de PRODUCCIÓN de NEXA FEL DENTRO del proyecto CORE (lo invoca .github/workflows/fel-produccion.yml). Autorizado por Carlos el 8-dic-2026.
#   bash tools/produccion-core.sh <fase>
#   preflight       solo lectura: guardas, presencia de secretos (nunca valores), identidad de CORE (esquemas core y hot), estado de FEL, Data API y funciones
#   digifact-login  solo lectura: un inicio de sesión en Digifact PRODUCCIÓN con el usuario de la empresa (no certifica, no gasta DTE)
#   migraciones     cadena de FEL transformada (fel/fel_api) por la API de gestión; se omiten los pasos ya registrados; search_path de nexa_app/nexa_sys
#   datos-api       expone el esquema fel_api en la Data API de CORE (se AGREGA a los existentes; nunca se quita ninguno)
#   desplegar       construye y despliega nexa-api y nexa-sys en CORE con sus secretos (Digifact PRODUCCIÓN de la empresa indicada)
#   pagina          publica la interfaz en Cloudflare Pages (proyecto «nexa-fel», propio) con intermediario hacia nexa-api
#   empresa         da de alta la empresa (fel/produccion/empresas/<clave>.json), su establecimiento y su propietario, y ENCIENDE su emisión real
#   validar         comprobaciones sin datos: nexa-sys /tick, ruta ajena 404, nexa-api cerrada sin intermediario
# Cada fase se detiene en el primer fallo y no imprime secretos.
set -uo pipefail
RAIZ=$(cd "$(dirname "$0")/.." && pwd); cd "$RAIZ"; source tools/produccion-comun.sh
FASE=${1:-}; shift || true
EMP=${FEL_PROD_EMPRESA_CLAVE:-}; [[ -z "$EMP" || "$EMP" =~ ^[A-Z0-9]{2,30}$ ]] || fallo "clave de empresa no válida (mayúsculas y dígitos)"
ARCH_EMP="produccion/empresas/${EMP,,}.json"
COPIA=${FEL_PROD_COPIA:-/tmp/fel-prod-copia}
preparar_copia() { [ -f "$COPIA/fel/tools/cadena-migraciones.sh" ] && grep -q '^let esquemaPorOmision = "fel_api";' "$COPIA/fel/demo-facturacion/src/puerto_datos.ts" && return 0
  FEL_CORE_TMP=$COPIA FEL_CORE_SOLO_PREPARAR=1 bash tools/servidor-core.sh >/dev/null || fallo "no se preparó la copia transformada"; ok "copia transformada (fel/fel_api) lista"; }
sql_uno() { psql_admin -At -c "$1"; }
ejecutar() { echo; echo "######## FASE: $1"; case "$1" in
  preflight) guardas_destino
    for v in FEL_PROD_REF FEL_PROD_ACCESS_TOKEN; do [ -n "${!v:-}" ] && ok "existe $v" || fallo "falta $v"; done
    [ -n "$EMP" ] && { [ -f "$ARCH_EMP" ] && ok "datos de la empresa $EMP en el repositorio" || aviso "sin $ARCH_EMP"; for v in DIGIFACT_PROD_USERNAME DIGIFACT_PROD_PASSWORD; do [ -n "${!v:-}" ] && ok "existe el secreto de $EMP ($v)" || aviso "falta el secreto de $EMP ($v)"; done; }
    nombre=$( (api GET "/v1/projects/$FEL_PROD_REF") 2>/dev/null | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get("name","?"), "·", d.get("region","?"), "·", d.get("status","?"))') && ok "proyecto: $nombre" || aviso "el token no lee los datos del proyecto"
    s=$(sql_uno "select (select count(*) from pg_namespace where nspname in ('core','hot'))::text || '|' || (to_regnamespace('fel') is not null)::text || '|' || (to_regnamespace('fel_api') is not null)::text || '|' || coalesce((select count(*) from pg_tables where schemaname = 'fel')::text, '0')") || fallo "no se pudo consultar CORE"
    IFS='|' read -r ncore hayfel hayapi ntab <<< "$s"; [ "$ncore" = 2 ] && ok "es CORE (esquemas core y hot presentes)" || fallo "el destino NO parece CORE (sin esquemas core/hot): se niega"
    ok "FEL en CORE: esquema fel=$hayfel, fel_api=$hayapi, tablas de fel=$ntab"
    # qué permite el token de gestión (solo códigos HTTP de lecturas; nada se escribe)
    for r in "" /postgrest /secrets /api-keys /config/database/pooler /functions /config/auth; do code=$(printf 'header = "Authorization: Bearer %s"\n' "$FEL_PROD_ACCESS_TOKEN" | curl -sS -K - -o /dev/null -w '%{http_code}' --max-time 30 "https://api.supabase.com/v1/projects/$FEL_PROD_REF$r") || code=000; echo "INFO  token de gestión · GET <proyecto>$r → HTTP $code"; done
    (api GET "/v1/projects/$FEL_PROD_REF/postgrest") 2>/dev/null | python3 -c 'import sys,json; d=json.load(sys.stdin); s=[x.strip() for x in d.get("db_schema","").split(",")]; print("OK    Data API expone:", ", ".join(s), "· fel_api:", "SI" if "fel_api" in s else "NO")'
    api GET "/v1/projects/$FEL_PROD_REF/functions" | python3 -c 'import sys,json; f=[x["slug"] for x in json.load(sys.stdin)]; print("OK    funciones en CORE:", ", ".join(sorted(f)) or "ninguna"); print("OK    nexa-api/nexa-sys ya existen:", [x for x in f if x in ("nexa-api","nexa-sys")] or "no")';;
  digifact-login) [ -n "$EMP" ] || fallo "indica la empresa"; [ -f "$ARCH_EMP" ] || fallo "faltan los datos de la empresa ($ARCH_EMP)"
    export DIGIFACT_PROD_NIT; DIGIFACT_PROD_NIT=$(python3 -c 'import sys,json; print(json.load(open(sys.argv[1]))["nit"])' "$ARCH_EMP")
    (cd demo-facturacion && deno run --allow-env --allow-net=nucgt.digifact.com nube/verificar_login_produccion.ts);;
  migraciones) guardas_destino; preparar_copia
    # misma selección que nexa-fel-test: todos los pasos, con la política de autenticación (M-Z2…M-Z4); sin los cortes del modo demostración (M-P, M-W)
    (cd "$COPIA/fel" && FEL_DESTINO=produccion-core FEL_CADENA_REMOTO_POLITICA=1 bash tools/cadena-migraciones.sh remoto) || return 1
    # lo que en un proyecto propio resolvía «public» ahora resuelve «fel» (el SQL del servidor que no califica el esquema)
    psql_admin -c "alter role nexa_app set search_path = fel, extensions; alter role nexa_sys set search_path = fel, extensions" >/dev/null && ok "search_path de nexa_app y nexa_sys = fel, extensions"
    s=$(sql_uno "select (select count(*) from pg_tables where schemaname = 'fel')::text || ' tablas en fel · ' || (select count(*) from pg_proc where pronamespace = 'fel_api'::regnamespace)::text || ' funciones en fel_api · objetos de FEL en public: ' || (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('empresas','documentos','miembros','digifact_operaciones'))::text") && ok "$s";;
  *) echo "fase desconocida o aún no disponible: $1"; return 2;;
esac; }
[ -n "$FASE" ] || { sed -n 2,13p "$0"; exit 2; }
ejecutar "$FASE" "$@"
