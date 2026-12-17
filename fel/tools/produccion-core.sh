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
#   webhook-meta    apunta el webhook de estados de WhatsApp (app de Meta) a nexa-sys de CORE; producción reenvía a nexa-fel-test los estados que no son suyos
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
emp() { python3 -c 'import sys,json; d=json.load(open(sys.argv[1])); 
for k in sys.argv[2].split("."): d=d[k]
print(d if isinstance(d,str) else json.dumps(d, ensure_ascii=False))' "$ARCH_EMP" "$1"; }
PAGES_PROD="nexa-fel"   # proyecto de Cloudflare Pages de PRODUCCIÓN (nombre FIJO; nunca nexa, nexacorp, nexa-fel-demo ni nexa-fel-test-web)
cf() { local m=$1 r=$2 base=${CLOUDFLARE_API_BASE:-https://api.cloudflare.com/client/v4} tmp code; tmp=$(mktemp)   # cf METHOD /ruta: el token viaja por stdin de curl; solo rutas de Pages de la cuenta
  [[ "$r" == "/accounts/$FEL_PROD_CF_ACCOUNT_ID/pages/projects"* ]] || fallo "ruta de Cloudflare no permitida"
  code=$(printf 'header = "Authorization: Bearer %s"\n' "$FEL_PROD_CF_API_TOKEN" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 60 -X "$m" "$base$r") || code=000
  echo "$code"; cat "$tmp" >&3; rm -f "$tmp"; }
pagina_host() {   # crea o reutiliza el proyecto de Pages de producción e imprime su subdominio; se NIEGA a reutilizar un proyecto con ese nombre que no sea de NEXA FEL
  requerir FEL_PROD_CF_API_TOKEN FEL_PROD_CF_ACCOUNT_ID; [[ "$FEL_PROD_CF_ACCOUNT_ID" =~ ^[0-9a-f]{32}$ ]] || fallo "FEL_PROD_CF_ACCOUNT_ID no tiene la forma esperada"
  local c t; t=$(mktemp); c=$(cf GET "/accounts/$FEL_PROD_CF_ACCOUNT_ID/pages/projects/$PAGES_PROD" 3>"$t")
  if [ "$c" = 404 ]; then read -r -a WR <<< "${WRANGLER_CMD:-npx --yes wrangler@4}"
    CLOUDFLARE_ACCOUNT_ID="$FEL_PROD_CF_ACCOUNT_ID" CLOUDFLARE_API_TOKEN="$FEL_PROD_CF_API_TOKEN" "${WR[@]}" pages project create "$PAGES_PROD" --production-branch main >/dev/null 2>&1 || fallo "no se creó el proyecto de Pages $PAGES_PROD"
    c=$(cf GET "/accounts/$FEL_PROD_CF_ACCOUNT_ID/pages/projects/$PAGES_PROD" 3>"$t"); echo "OK    proyecto de Pages $PAGES_PROD creado" >&2
  elif [ "$c" = 200 ]; then python3 -c 'import sys,json; r=json.load(open(sys.argv[1]))["result"]; ev=((r.get("deployment_configs") or {}).get("production") or {}).get("env_vars") or {}
sys.exit(0 if ("FUNCION_URL" in ev or not r.get("latest_deployment")) else 1)' "$t" || { rm -f "$t"; fallo "ya existe un proyecto de Pages «$PAGES_PROD» que no es de NEXA FEL: se niega a reutilizarlo"; }
  else rm -f "$t"; fallo "Cloudflare respondió HTTP $c al consultar el proyecto de Pages"; fi
  [ "$c" = 200 ] || { rm -f "$t"; fallo "el proyecto de Pages no aparece"; }
  python3 -c 'import sys,json,re; s=json.load(open(sys.argv[1]))["result"].get("subdomain",""); assert re.fullmatch(r"[a-z0-9-]+\.pages\.dev", s); print(s)' "$t" || { rm -f "$t"; fallo "Cloudflare no devolvió un subdominio válido"; }; rm -f "$t"; }
empresa_id() { local nit; nit=$(emp nit) || return 1; [[ "$nit" =~ ^[0-9]{4,12}K?$ ]] || fallo "NIT no válido en $ARCH_EMP"
  sql_uno "select coalesce((select id::text from fel.empresas where nit = '$nit' and estado = 'habilitada' and emision_real_habilitada), '')"; }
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
  datos-api) guardas_destino
    cfg=$(api GET "/v1/projects/$FEL_PROD_REF/postgrest") || return 1
    nuevo=$(python3 -c 'import sys,json; d=json.load(sys.stdin); s=[x.strip() for x in d.get("db_schema","").split(",") if x.strip()]
print("" if "fel_api" in s else ", ".join(s + ["fel_api"]))' <<< "$cfg") || fallo "no se leyó la configuración de la Data API"
    if [ -z "$nuevo" ]; then ok "la Data API ya expone fel_api"; else
      [[ "$nuevo" =~ ^[a-z_0-9,\ ]+$ ]] || fallo "lista de esquemas inesperada"
      api PATCH "/v1/projects/$FEL_PROD_REF/postgrest" "{\"db_schema\": \"$nuevo\"}" >/dev/null || return 1; ok "Data API: fel_api AGREGADO (ninguno quitado) → $nuevo"; fi
    api GET "/v1/projects/$FEL_PROD_REF/postgrest" | python3 -c 'import sys,json; s=[x.strip() for x in json.load(sys.stdin).get("db_schema","").split(",")]; assert "fel_api" in s and "api" in s and "public" in s; print("OK    Data API expone:", ", ".join(s))' || fallo "la Data API no quedó con fel_api (y api, public)";;
  empresa) guardas_destino; [ -n "$EMP" ] && [ -f "$ARCH_EMP" ] || fallo "faltan los datos de la empresa ($ARCH_EMP)"
    [ "$(python3 -c 'import sys,json; print(len(json.load(open(sys.argv[1]))["tipos"]))' "$ARCH_EMP")" = 1 ] || fallo "por ahora la fase empresa admite un solo tipo de documento"
    psql_admin -1 -v nit="$(emp nit)" -v razon="$(emp razon_social)" -v comercial="$(emp nombre_comercial)" -v regimen="$(emp regimen)" -v est_codigo="$(emp establecimiento.codigo)" \
      -v est_nombre="$(emp establecimiento.nombre)" -v est_direccion="$(emp establecimiento.direccion)" -v tipo="$(python3 -c 'import sys,json; print(json.load(open(sys.argv[1]))["tipos"][0]["tipo"])' "$ARCH_EMP")" \
      -v base="$(python3 -c 'import sys,json; print(json.load(open(sys.argv[1]))["tipos"][0].get("base",""))' "$ARCH_EMP")" -f produccion/empresa.sql >/dev/null || fallo "no se completó el alta de $EMP (nada quedó a medias: una sola transacción)"
    id=$(empresa_id); [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || fallo "la empresa no quedó habilitada con emisión real"
    s=$(sql_uno "select e.estado || ' · régimen ' || r.codigo || ' ' || r.estado || ' · emisión real ' || e.emision_real_habilitada::text || ' · plataforma ' || (select valor::text from fel.plataforma_config where clave = 'emision_real_disponible') || ' · establecimientos ' || (select count(*) from fel.establecimientos s where s.empresa_id = e.id)::text || ' · predeterminado ' || coalesce((select tipo_dte from fel.empresa_tipos_documento t where t.empresa_id = e.id and t.predeterminado), '-') || ' · propietarios ' || (select count(*) from fel.miembros m where m.empresa_id = e.id and m.rol = 'propietario' and m.activo)::text from fel.empresas e join fel.regimenes_fiscales r on r.id = e.regimen_id where e.id = '$id'") || return 1
    ok "empresa $EMP ($id): $s";;
  desplegar) guardas_destino; preparar_copia; requerir DIGIFACT_PROD_USERNAME DIGIFACT_PROD_PASSWORD; [ -n "$EMP" ] && [ -f "$ARCH_EMP" ] || fallo "faltan los datos de la empresa ($ARCH_EMP)"
    EMPID=$(empresa_id); [[ "$EMPID" =~ ^[0-9a-f-]{36}$ ]] || fallo "la empresa $EMP no está dada de alta con emisión real: primero la fase empresa"
    HOST=$(pagina_host) || return 1; ok "dirección de la página: https://$HOST"
    nombres=$(api GET "/v1/projects/$FEL_PROD_REF/secrets" | python3 -c 'import sys,json; print("\n".join(s["name"] for s in json.load(sys.stdin)))') || return 1
    for n in FEL_DIGIFACT_TEST FEL_DIGIFACT_NIT FEL_DIGIFACT_CUI FEL_DIGIFACT_CORREO FEL_WHATSAPP_TELEFONOS; do grep -qx "$n" <<< "$nombres" && fallo "CORE ya tiene el secreto $n (TEST u otra integración): no se mezcla con producción"; done
    (cd "$COPIA/fel/demo-facturacion" && deno run -A nube/construir_hospedado.ts >/dev/null) || fallo "no se construyeron las funciones"; ok "funciones construidas desde la copia fel/fel_api"
    PUB="https://$FEL_PROD_REF.supabase.co"
    ANON=$(api GET "/v1/projects/$FEL_PROD_REF/api-keys" | python3 -c 'import sys,json; print(next(k["api_key"] for k in json.load(sys.stdin) if k["name"]=="anon"))') || fallo "no se leyó la llave pública de CORE"
    NIT=$(emp nit); HUELLA=$(emp huella_emisor); EMISOR=$(python3 -c 'import sys,json,base64; print(base64.b64encode(json.dumps(json.load(open(sys.argv[1]))["emisor"], ensure_ascii=False).encode()).decode())' "$ARCH_EMP")
    T=$(mktemp -d); trap 'rm -rf "$T"' RETURN; ( umask 077
    { echo "FEL_DATA_API_ESQUEMA=fel_api"; echo "FEL_DATA_API_URL=$PUB"; echo "FEL_DATA_API_KEY=$ANON"; echo "FEL_JWKS_URL=$PUB/auth/v1/.well-known/jwks.json"; echo "FEL_JWT_EMISOR=$PUB/auth/v1"
      echo "FEL_DATOS=dataapi"; echo "FEL_IDENTIDAD_SESION=1"; echo "FEL_AUTH=supabase"; echo "FEL_DEMO_BD_URL=$(url_de_rol nexa_app 6543 nexa_app)"; echo "FEL_SISTEMA_URL=$PUB/functions/v1/nexa-sys"
      echo "FEL_PROXY_SECRETO=$(derivar proxy)"; echo "FEL_DEMO_HOSTS=$HOST"; echo "FEL_AUTH_APP_URL=https://$HOST"
      echo "FEL_SYS_BD_URL=$(url_de_rol nexa_sys 6543 nexa_sys)"; echo "FEL_SYS_SECRETO=$(derivar tick)"; echo "FEL_SYS_FISCAL=1"; echo "FEL_AGENTE_EN_SISTEMA=1"
      printf "FEL_DIGIFACT_PRODUCCION='habilitado'\nFEL_DIGIFACT_PROD_EMPRESA='%s'\nDIGIFACT_PROD_NIT='%s'\nFEL_DIGIFACT_PROD_EMISOR='%s'\nFEL_DIGIFACT_PROD_HUELLA='%s'\nFEL_DIGIFACT_PROD_AUTORIZA='OPERACION'\nFEL_DIGIFACT_PROD_ANULACION='habilitado'\nFEL_DIGIFACT_NIT_PRODUCCION='habilitado'\nFEL_DIGIFACT_CUI_PRODUCCION='habilitado'\n" "$EMPID" "$NIT" "$EMISOR" "$HUELLA"
      printf "DIGIFACT_PROD_USERNAME='%s'\nDIGIFACT_PROD_PASSWORD='%s'\n" "$DIGIFACT_PROD_USERNAME" "$DIGIFACT_PROD_PASSWORD"
      # WhatsApp (Cloud API oficial de Meta, Carlos 8-dic-2026: «ya está activo el envío»): el mismo número «Nexa FEL»; identificadores NO secretos en tools/whatsapp-fel-test.ids,
      # el token solo como secreto. Ambiente PRODUCCION: sin lista cerrada de teléfonos. El webhook de estados sigue en el proyecto de pruebas (aquí no se fija su secreto).
      if [ -n "${FEL_PROD_WHATSAPP_TOKEN:-}" ]; then
        WA_NUM=$(sed -n 's/^NUMERO_ID=\([0-9]\{6,20\}\)$/\1/p' tools/whatsapp-fel-test.ids | head -1); WA_PL=$(sed -n 's/^PLANTILLA=\([a-z0-9_]\{1,60\}\)$/\1/p' tools/whatsapp-fel-test.ids | head -1)
        [ -n "$WA_NUM" ] || fallo "falta NUMERO_ID en tools/whatsapp-fel-test.ids"
        printf "FEL_WHATSAPP='habilitado'\nFEL_WHATSAPP_AMBIENTE='PRODUCCION'\nFEL_WHATSAPP_AUTOMATICO='habilitado'\nFEL_WHATSAPP_TOKEN='%s'\nFEL_WHATSAPP_NUMERO_ID='%s'\n" "$FEL_PROD_WHATSAPP_TOKEN" "$WA_NUM"
        [ -z "$WA_PL" ] || printf "FEL_WHATSAPP_PLANTILLA='%s'\n" "$WA_PL"
      fi
      # Webhook de estados (8-dic): con la clave secreta de la app, producción recibe los avisos de Meta (fase webhook-meta) y REENVÍA a nexa-fel-test los de mensajes que no son suyos
      # (cuerpo y firma de Meta intactos; un solo salto). Token de verificación DERIVADO: nadie lo copia a mano.
      if [ -n "${FEL_PROD_WHATSAPP_APP_SECRET:-}" ]; then
        [[ "$FEL_PROD_WHATSAPP_APP_SECRET" =~ ^[A-Za-z0-9]{16,128}$ ]] || fallo "la clave secreta de la app de Meta no tiene la forma esperada"
        printf "FEL_WHATSAPP_APP_SECRET='%s'\nFEL_WHATSAPP_VERIFICAR='%s'\n" "$FEL_PROD_WHATSAPP_APP_SECRET" "$(derivar whatsapp-verificar | cut -c1-40)"
        [ -z "${FEL_PROD_REF_TEST:-}" ] || printf "FEL_WHATSAPP_WEBHOOK_REENVIO='https://%s.supabase.co/functions/v1/nexa-sys/api/whatsapp/webhook/meta'\n" "$FEL_PROD_REF_TEST"
      fi; } > "$T/todo.env" ) || return 1
    grep -q "^FEL_WHATSAPP_APP_SECRET=" "$T/todo.env" && ok "webhook de estados de WhatsApp incluido$(grep -q '^FEL_WHATSAPP_WEBHOOK_REENVIO=' "$T/todo.env" && echo ' (reenvía a pruebas lo que no es de producción)')"
    grep -q "^FEL_WHATSAPP='habilitado'" "$T/todo.env" && ok "WhatsApp de producción incluido (número Nexa FEL$(grep -q '^FEL_WHATSAPP_PLANTILLA' "$T/todo.env" && echo ', plantilla aprobada'); valores no impresos)" || aviso "WhatsApp: sin token en este entorno; se conserva lo que fijó la fase whatsapp"
    grep -q "postgres://nexa_app\.$FEL_PROD_REF:" "$T/todo.env" && grep -q "postgres://nexa_sys\.$FEL_PROD_REF:" "$T/todo.env" || simulado || fallo "cadenas de nexa_app/nexa_sys mal formadas"
    fijar_claves_roles || fallo "no se fijaron las claves de nexa_app/nexa_sys"   # las mismas derivadas que van en los secretos (si el token cambió, base y funciones se actualizan juntas)
    if simulado; then ok "(simulado) env-file verificado ($(wc -l < "$T/todo.env") variables); no se llama a la CLI"; return 0; fi
    command -v supabase >/dev/null || fallo "falta la CLI de Supabase"; export SUPABASE_ACCESS_TOKEN="$FEL_PROD_ACCESS_TOKEN"
    supabase secrets set --env-file "$T/todo.env" --remote="$FEL_PROD_REF" --yes >/dev/null || fallo "no se fijaron los secretos"; ok "secretos fijados (solo nombres: $(cut -d= -f1 "$T/todo.env" | tr '\n' ' '))"
    for f in nexa-sys nexa-api; do supabase functions deploy "$f" --remote="$FEL_PROD_REF" --yes --no-verify-jwt --workdir "$COPIA/fel/dist/hospedado" >/dev/null || fallo "no se desplegó $f"; ok "función $f desplegada en CORE"; done
    ejecutar pagina;;
  pagina) guardas_destino; preparar_copia; HOST=$(pagina_host) || return 1
    (cd "$COPIA/fel/demo-facturacion" && deno run -A nube/construir_pagina_test.ts >/dev/null) || fallo "no se construyó la página"
    # producción: la pestaña y la app instalada NO dicen «Demostración (SIMULADO)» antes de entrar (Carlos, 16-dic-2026); la pantalla ya lo resuelve al saber el ambiente
    PG="$COPIA/fel/dist/hospedado/pagina"; sed -i 's|<title>NEXA FEL · Demostración (SIMULADO)</title>|<title>NEXA FEL · Facturación electrónica</title>|' "$PG/index.html"
    sed -i 's|"name": "NEXA FEL · Facturación electrónica (demostración)"|"name": "NEXA FEL · Facturación electrónica"|' "$PG/manifest.webmanifest"
    grep -q '<title>NEXA FEL · Facturación electrónica</title>' "$PG/index.html" || fallo "el título de producción no quedó en la página"; ok "título de producción: NEXA FEL · Facturación electrónica"
    read -r -a WR <<< "${WRANGLER_CMD:-npx --yes wrangler@4}"; export CLOUDFLARE_ACCOUNT_ID="$FEL_PROD_CF_ACCOUNT_ID" CLOUDFLARE_API_TOKEN="$FEL_PROD_CF_API_TOKEN"
    PUB="https://$FEL_PROD_REF.supabase.co"
    printf '%s' "$PUB/functions/v1/nexa-api" | "${WR[@]}" pages secret put FUNCION_URL --project-name "$PAGES_PROD" >/dev/null 2>&1 || fallo "no se fijó FUNCION_URL en Pages"
    derivar proxy | "${WR[@]}" pages secret put PROXY_SECRETO --project-name "$PAGES_PROD" >/dev/null 2>&1 || fallo "no se fijó PROXY_SECRETO en Pages"
    REGION=$( (api GET "/v1/projects/$FEL_PROD_REF") 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin).get("region",""))' 2>/dev/null)
    if [[ "$REGION" =~ ^[a-z]{2}-[a-z]+-[0-9]$ ]]; then printf '%s' "$REGION" | "${WR[@]}" pages secret put FUNCION_REGION --project-name "$PAGES_PROD" >/dev/null 2>&1 && ok "región de la función = la de CORE ($REGION)"; else aviso "sin la región de CORE: la función corre donde decida Supabase"; fi
    "${WR[@]}" pages deploy "$COPIA/fel/dist/hospedado/pagina" --project-name "$PAGES_PROD" --branch main --commit-dirty=true >/dev/null 2>&1 || fallo "no se desplegó la página"; ok "página publicada en https://$HOST"
    ejecutar validar;;
  validar) guardas_destino; PUB="https://$FEL_PROD_REF.supabase.co"
    curl -sS --max-time 30 "$PUB/auth/v1/.well-known/jwks.json" | python3 -c 'import sys,json; k=json.load(sys.stdin).get("keys",[]); print("INFO  JWKS de Auth de CORE:", len(k), "llave(s)", ", ".join(sorted({x.get("alg","?") for x in k})))' || aviso "no se leyó el JWKS de Auth"
    (api GET "/v1/projects/$FEL_PROD_REF/config/auth/signing-keys") 2>/dev/null | python3 tools/llaves_auth.py || aviso "no se leyeron las llaves de firma de Auth"
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 60 "$PUB/functions/v1/nexa-api/api/sesion") || code=000; [ "$code" = 403 ] && ok "nexa-api sin el intermediario responde 403" || fallo "nexa-api sin intermediario respondió HTTP $code"
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 -X POST "$PUB/functions/v1/nexa-sys/otra") || code=000; [ "$code" = 404 ] && ok "nexa-sys: una ruta ajena responde 404" || fallo "nexa-sys ruta ajena HTTP $code"
    for _n in 1 2 3 4; do code=$(printf 'header = "x-nexa-sys-secreto: %s"\n' "$(derivar tick)" | curl -sS -K - -o /dev/null -w '%{http_code}' --max-time 60 -X POST "$PUB/functions/v1/nexa-sys/tick") || code=000; [ "$code" = 200 ] && break; sleep 8; done
    [ "$code" = 200 ] && ok "nexa-sys /tick con su secreto responde 200 (conecta a CORE como nexa_sys)" || fallo "nexa-sys /tick HTTP $code"
    if [ -n "${FEL_PROD_CF_API_TOKEN:-}" ]; then HOST=$(pagina_host) || return 1
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 "https://$HOST/") || code=000; [ "$code" = 200 ] && ok "la página https://$HOST responde 200" || fallo "la página respondió HTTP $code"
      B=$(mktemp); for _n in 1 2 3; do code=$(curl -sS -o "$B" -w '%{http_code}' --max-time 60 -H 'x-demo: 1' "https://$HOST/api/sesion") || code=000; [ "$code" = 200 ] && break; sleep 8; done
      [ "$code" = 200 ] && ok "página → intermediario → nexa-api: /api/sesion 200 (sin iniciar sesión)" || { head -c 300 "$B" | sed -E 's/(eyJ[\w.-]+|postgres\S+)/<oculto>/g'; rm -f "$B"; fallo "intermediario → nexa-api HTTP $code"; }
      python3 -c 'import sys,json; j=json.load(open(sys.argv[1])); print("OK    sesión pública:", ", ".join(f"{k}={j[k]}" for k in ("autenticado","modo","ambiente","digifact") if k in j))' "$B" 2>/dev/null; rm -f "$B"; fi
    echo "PENDIENTE (lo hace Carlos): entrar con su cuenta de CORE (contraseña + código TOTP), elegir a $EMP y emitir la FPEQ de prueba de Q1.00 a CF.";;
  whatsapp) guardas_destino; requerir FEL_PROD_WHATSAPP_TOKEN   # corre en el entorno fel-test (ahí vive el token de Meta del número «Nexa FEL»); escribe SOLO los secretos de WhatsApp de CORE
    WA_NUM=$(sed -n 's/^NUMERO_ID=\([0-9]\{6,20\}\)$/\1/p' tools/whatsapp-fel-test.ids | head -1); WA_PL=$(sed -n 's/^PLANTILLA=\([a-z0-9_]\{1,60\}\)$/\1/p' tools/whatsapp-fel-test.ids | head -1); [ -n "$WA_NUM" ] || fallo "falta NUMERO_ID en tools/whatsapp-fel-test.ids"
    nombres=$(api GET "/v1/projects/$FEL_PROD_REF/secrets" | python3 -c 'import sys,json; print("\n".join(x["name"] for x in json.load(sys.stdin)))')
    grep -qx "FEL_DIGIFACT_PRODUCCION" <<< "$nombres" || fallo "CORE no tiene desplegado FEL producción (FEL_DIGIFACT_PRODUCCION): primero desplegar"
    cuerpo=$(WA_NUM="$WA_NUM" WA_PL="$WA_PL" python3 -c 'import os,json; s=[("FEL_WHATSAPP","habilitado"),("FEL_WHATSAPP_AMBIENTE","PRODUCCION"),("FEL_WHATSAPP_AUTOMATICO","habilitado"),("FEL_WHATSAPP_TOKEN",os.environ["FEL_PROD_WHATSAPP_TOKEN"]),("FEL_WHATSAPP_NUMERO_ID",os.environ["WA_NUM"])]+([("FEL_WHATSAPP_PLANTILLA",os.environ["WA_PL"])] if os.environ["WA_PL"] else []); print(json.dumps([{"name":k,"value":v} for k,v in s]))')
    api POST "/v1/projects/$FEL_PROD_REF/secrets" "$cuerpo" >/dev/null && ok "WhatsApp de producción encendido en CORE (número Nexa FEL$([ -n "$WA_PL" ] && echo ", plantilla $WA_PL"); valores no impresos). Las funciones lo toman en su próximo arranque.";;
  webhook-meta) guardas_destino; requerir FEL_PROD_WHATSAPP_APP_SECRET   # apunta el webhook de estados de la app de Meta a nexa-sys de CORE (producción reenvía a pruebas lo ajeno)
    APP=$(sed -n 's/^APP_ID=\([0-9]\{6,20\}\)$/\1/p' tools/whatsapp-fel-test.ids | head -1); [ -n "$APP" ] || fallo "falta APP_ID en tools/whatsapp-fel-test.ids"
    nombres=$(api GET "/v1/projects/$FEL_PROD_REF/secrets" | python3 -c 'import sys,json; print("\n".join(x["name"] for x in json.load(sys.stdin)))')
    grep -qx "FEL_WHATSAPP_APP_SECRET" <<< "$nombres" || fallo "CORE no tiene el secreto del webhook: primero desplegar (con la clave secreta de la app)"
    URL="https://$FEL_PROD_REF.supabase.co/functions/v1/nexa-sys/api/whatsapp/webhook/meta"; VER=$(derivar whatsapp-verificar | cut -c1-40)
    code=$(printf 'url = "%s?hub.mode=subscribe&hub.verify_token=%s&hub.challenge=12345"\n' "$URL" "$VER" | curl -sS -K - -o /dev/null -w '%{http_code}' --max-time 60) || code=000
    [ "$code" = 200 ] && ok "nexa-sys de CORE responde la verificación de Meta" || fallo "nexa-sys de CORE no respondió la verificación (HTTP $code)"
    # reenvío: la dirección que Meta usa HOY (nexa-fel-test) pasa a ser el destino de lo que no es de producción. Se lee de Meta y se guarda como secreto de CORE; no se imprime.
    actual=$(printf 'header = "Authorization: Bearer %s|%s"\n' "$APP" "$FEL_PROD_WHATSAPP_APP_SECRET" | curl -sS -K - --max-time 60 "https://graph.facebook.com/v25.0/$APP/subscriptions" | python3 -c 'import sys,json
try: print(next((x.get("callback_url","") for x in json.load(sys.stdin).get("data",[]) if x.get("object")=="whatsapp_business_account"), ""))
except Exception: print("")')
    if [[ "$actual" =~ ^https://[a-z0-9]{20}\.supabase\.co/functions/v1/nexa-sys/api/whatsapp/webhook/meta$ ]] && [ "$actual" != "$URL" ]; then
      [ -z "${FEL_PROD_REF_TEST:-}" ] || [[ "$actual" == "https://$FEL_PROD_REF_TEST.supabase.co/"* ]] || aviso "la dirección actual de Meta no es la de nexa-fel-test conocida (se usa igual como reenvío)"
      api POST "/v1/projects/$FEL_PROD_REF/secrets" "$(A="$actual" python3 -c 'import os,json; print(json.dumps([{"name":"FEL_WHATSAPP_WEBHOOK_REENVIO","value":os.environ["A"]}]))')" >/dev/null && ok "reenvío a pruebas fijado con la dirección que Meta usaba (no impresa)" || fallo "no se fijó el reenvío a pruebas"
    elif [ "$actual" = "$URL" ]; then ok "Meta ya apunta a producción (el reenvío se conserva)"
    else aviso "Meta no tenía un webhook de nexa-sys: no hay a quién reenviar (solo producción)"; fi
    tmp=$(mktemp); code=$(printf 'header = "Authorization: Bearer %s|%s"\n' "$APP" "$FEL_PROD_WHATSAPP_APP_SECRET" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 60 -X POST "https://graph.facebook.com/v25.0/$APP/subscriptions" \
      --data-urlencode "object=whatsapp_business_account" --data-urlencode "callback_url=$URL" --data-urlencode "verify_token=$VER" --data-urlencode "fields=messages") || code=000
    if [ "$code" -lt 400 ] && [ "$code" != 000 ]; then ok "webhook de estados de Meta → producción (CORE); lo de pruebas se reenvía a nexa-fel-test"; rm -f "$tmp"
    else c=$(python3 -c 'import sys,json
try: e=json.load(open(sys.argv[1])).get("error") or {}; print("código %d/%d" % (int(e.get("code",0)), int(e.get("error_subcode",0) or 0)))
except Exception: print("sin detalle")' "$tmp"); rm -f "$tmp"; fallo "Meta no aceptó el webhook (HTTP $code, $c)"; fi;;
  registros) guardas_destino; python3 tools/registros_funciones.py;;   # solo lectura: últimas solicitudes y mensajes de nexa-api/nexa-sys, sin datos sensibles
  *) echo "fase desconocida o aún no disponible: $1"; return 2;;
esac; }
[ -n "$FASE" ] || { sed -n 2,13p "$0"; exit 2; }
ejecutar "$FASE" "$@"
