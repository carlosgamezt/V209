#!/usr/bin/env bash
# PÁGINA WEB de pruebas de NEXA FEL: la interfaz autorizada (sin cambios visuales) en Cloudflare Pages, con un intermediario que reenvía /api/* a la función hospedada `nexa-api` (la única que habla con la base y con Digifact).
#   bash tools/hospedado-pagina.sh proyecto [--simulado]   crea o reutiliza el proyecto de Pages «nexa-fel-test-web» (nombre FIJO: nunca el de la DEMO ni los principales) e imprime HOST=<subdominio>.pages.dev
#   bash tools/hospedado-pagina.sh publicar [--simulado]   construye la página, fija los secretos DE PAGES (FUNCION_URL, PROXY_SECRETO) por entrada estándar, la despliega y hace una comprobación HTTP (sin iniciar sesión)
#   bash tools/hospedado-pagina.sh retirar  [--simulado]   borra el proyecto de Pages de pruebas (solo ese nombre)
# Secretos del entorno protegido `fel-test` (prefijo FEL_TEST_): FEL_TEST_CF_API_TOKEN (permiso «Cloudflare Pages: Edit» únicamente) y FEL_TEST_CF_ACCOUNT_ID. El navegador no recibe credenciales: solo habla con el mismo sitio (/api/*); el secreto del intermediario
# (derivado de la semilla, o FEL_TEST_PROXY_SECRETO) vive en Cloudflare y en la función, jamás en el navegador. Sin costos: Pages Free.
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh
MODO=${1:-}; shift || true
guardas_destino; requerir FEL_TEST_CF_API_TOKEN FEL_TEST_CF_ACCOUNT_ID
[[ "$FEL_TEST_CF_ACCOUNT_ID" =~ ^[0-9a-f]{32}$ ]] || fallo "FEL_TEST_CF_ACCOUNT_ID no tiene la forma esperada (32 caracteres hexadecimales)"
export PAGES_PROYECTO="$PAGES_PROYECTO_TEST" CLOUDFLARE_ACCOUNT_ID="$FEL_TEST_CF_ACCOUNT_ID" CLOUDFLARE_API_TOKEN="$FEL_TEST_CF_API_TOKEN"
if simulado; then es_local "${CLOUDFLARE_API_BASE:-}" || fallo "con --simulado la API de Cloudflare debe ser local"; else
  [ -z "${CLOUDFLARE_API_BASE:-}" ] || fallo "CLOUDFLARE_API_BASE solo se admite con --simulado"; [ -z "${WRANGLER_CMD:-}" ] || fallo "WRANGLER_CMD solo se admite con --simulado"; fi
read -r -a WR <<< "${WRANGLER_CMD:-npx --yes wrangler@4}"
case "$MODO" in
  proyecto) bash tools/pages-proyecto.sh;;
  publicar)
    HOST=${FEL_TEST_PAGES_HOST:-}; [[ "$HOST" =~ ^[a-z0-9-]+\.pages\.dev$ ]] || fallo "falta el subdominio de Pages (fase «proyecto» primero)"
    (cd demo-facturacion && deno run -A nube/construir_pagina_test.ts) || exit 1
    PUB="https://$FEL_TEST_REF.supabase.co"; [ -z "${FEL_TEST_PROYECTO_URL:-}" ] || PUB=$FEL_TEST_PROYECTO_URL
    PROXY=${FEL_TEST_PROXY_SECRETO:-$(derivar proxy)}
    printf '%s' "$PUB/functions/v1/nexa-api" | "${WR[@]}" pages secret put FUNCION_URL --project-name "$PAGES_PROYECTO" >/dev/null || fallo "no se fijó FUNCION_URL en Pages"
    printf '%s' "$PROXY" | "${WR[@]}" pages secret put PROXY_SECRETO --project-name "$PAGES_PROYECTO" >/dev/null || fallo "no se fijó PROXY_SECRETO en Pages"
    # Región de la función = región de la base (buena práctica ya aplicada en nexa-demo, publicar-nube.sh): sin ella cada consulta de la función a la base cruza regiones. Sale del pooler de la cadena de administración o, si no está, de la API de gestión (campo «region»); si no se puede, se omite (la función corre donde decida Supabase).
    REGION_BD=$(printf '%s' "${FEL_TEST_URL_ADMIN:-}" | sed -nE 's#.*@aws-[0-9]+-([a-z0-9-]+)\.pooler\.supabase\.com.*#\1#p')
    if [ -z "$REGION_BD" ] && [ -n "${FEL_TEST_ACCESS_TOKEN:-}" ] && ! simulado; then REGION_BD=$( (api GET "/v1/projects/$FEL_TEST_REF" 2>/dev/null) | python3 -c 'import sys,json; print(json.load(sys.stdin).get("region",""))' 2>/dev/null); fi
    if [[ "$REGION_BD" =~ ^[a-z]{2}-[a-z]+-[0-9]$ ]]; then printf '%s' "$REGION_BD" | "${WR[@]}" pages secret put FUNCION_REGION --project-name "$PAGES_PROYECTO" >/dev/null || fallo "no se fijó FUNCION_REGION en Pages"; ok "región de la función fijada a la de la base: $REGION_BD"; else aviso "no se pudo determinar la región de la base: la función corre donde decida Supabase"; fi
    ok "secretos de Pages fijados (FUNCION_URL, PROXY_SECRETO; valores no impresos)"
    "${WR[@]}" pages deploy dist/hospedado/pagina --project-name "$PAGES_PROYECTO" --branch main --commit-dirty=true >/dev/null || fallo "no se desplegó la página"
    ok "página desplegada en https://$HOST"
    if simulado; then ok "(simulado) sin comprobación HTTP contra Cloudflare"; exit 0; fi
    sleep 10; H=$(mktemp); code=$(curl -sS -D "$H" -o /dev/null -w '%{http_code}' --max-time 30 "https://$HOST/") || code=000
    [ "$code" = 200 ] && grep -qi "^content-security-policy:.*connect-src 'self'" "$H" && ok "la página responde 200 con su CSP" || { echo "FALLO la página no responde como se espera (HTTP $code)"; rm -f "$H"; exit 1; }; rm -f "$H"
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 -H 'x-demo: 1' "https://$HOST/api/sesion") || code=000
    [ "$code" = 200 ] && ok "intermediario → nexa-api: /api/sesion responde 200 (sin iniciar sesión)" || { echo "FALLO intermediario → nexa-api (HTTP $code): revisa que nexa-api esté desplegada y que FEL_DEMO_HOSTS incluya el subdominio de la página"; exit 1; }
    # Fuera de /api/* Pages sirve archivos estáticos (con «index.html» como respaldo, HTTP 200): lo que importa es que NO sea la respuesta de la función (JSON de sesión).
    B=$(mktemp); code=$(curl -sS -o "$B" -w '%{http_code}' --max-time 30 "https://$HOST/functions/v1/nexa-api/api/sesion") || code=000
    if grep -q '"autenticado"' "$B" 2>/dev/null || [ "$(head -c1 "$B" 2>/dev/null)" = "{" ]; then rm -f "$B"; echo "FALLO una ruta ajena de la página llegó a la función (HTTP $code)"; exit 1; fi; rm -f "$B"; ok "la función no se alcanza por una ruta ajena de la página (HTTP $code, contenido estático)";;
  retirar)
    # el proyecto de pruebas se borra con la API de Cloudflare (solo ese nombre); no hay datos reales en la página
    base=${CLOUDFLARE_API_BASE:-https://api.cloudflare.com/client/v4}
    code=$(printf 'header = "Authorization: Bearer %s"\n' "$FEL_TEST_CF_API_TOKEN" | curl -sS -K - -o /dev/null -w '%{http_code}' --max-time 60 -X DELETE "$base/accounts/$FEL_TEST_CF_ACCOUNT_ID/pages/projects/$PAGES_PROYECTO") || code=000
    case "$code" in 200) ok "proyecto de Pages $PAGES_PROYECTO retirado";; 404) aviso "el proyecto de Pages $PAGES_PROYECTO no existía";; *) echo "FALLO no se retiró la página (HTTP $code)"; exit 1;; esac;;
  *) fallo "uso: proyecto | publicar | retirar";;
esac
