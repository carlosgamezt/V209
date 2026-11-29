#!/usr/bin/env bash
# Biblioteca común de las fases hospedadas de NEXA FEL (se carga con `source`; no se ejecuta sola). Solo para el proyecto de PRUEBAS `nexa-fel-test`. NUNCA imprime valores de secretos: solo presencia/forma.
# Entradas (secretos del entorno protegido `fel-test`, nombres únicamente):
#   FEL_TEST_REF            referencia del proyecto (20 minúsculas/dígitos)
#   FEL_TEST_URL_ADMIN      session pooler (5432) de `postgres.<ref>`: postgres://postgres.<ref>:<clave>@<host>.pooler.supabase.com:5432/postgres
#   FEL_TEST_ACCESS_TOKEN   token de acceso de Supabase (API de gestión y CLI); sin él, las fases de API/despliegue se omiten con aviso
#   FEL_TEST_SEMILLA        cadena aleatoria ≥ 32 caracteres: de ella se DERIVAN (HMAC-SHA256) las claves de nexa_app y nexa_sys y el secreto de /tick (el propietario no crea más secretos)
#   FEL_TEST_PROXY_SECRETO  (opcional) secreto del intermediario de Cloudflare Pages si ya existe; sin él se deriva de la semilla
# Variables no secretas: FEL_TEST_CONFIRMO (= nexa-fel-test), FEL_TEST_REFS_PROHIBIDOS (lista separada por comas: refs de producción/CORE que jamás se tocan), FEL_HOSP_SIMULADO=1 (sin red: API de gestión falsa en 127.0.0.1 y PostgreSQL local), FEL_API_GESTION.
REF_NEXA_DEMO="sbmchmknfercbtziwrge"   # nexa-demo (tools/destinos-demo.sh): jamás un destino de este flujo
fallo() { echo "FALLO: $*" >&2; exit 1; }
ok() { echo "OK    $*"; }
aviso() { echo "AVISO $*"; }
es_local() { [[ "$1" == *"127.0.0.1"* || "$1" == *"localhost"* ]]; }
simulado() { [ "${FEL_HOSP_SIMULADO:-0}" = 1 ]; }
for a in "$@"; do [ "$a" = "--simulado" ] && FEL_HOSP_SIMULADO=1; done; export FEL_HOSP_SIMULADO
requerir() { local v; for v in "$@"; do [ -n "${!v:-}" ] || fallo "falta $v"; done; }
# Guardas del destino: el proyecto es FIJO (el del secreto) y se niega si es nexa-demo, uno de los prohibidos (producción/CORE) o si el usuario/host de la cadena no corresponden.
guardas_destino() {
  requerir FEL_TEST_REF FEL_TEST_URL_ADMIN
  [ "${FEL_TEST_CONFIRMO:-}" = "nexa-fel-test" ] || fallo "FEL_TEST_CONFIRMO debe valer «nexa-fel-test»"
  [[ "$FEL_TEST_REF" =~ ^[a-z0-9]{20}$ ]] || fallo "FEL_TEST_REF no tiene la forma de una referencia (20 minúsculas/dígitos)"
  [ "$FEL_TEST_REF" != "$REF_NEXA_DEMO" ] || fallo "el destino es nexa-demo: se niega"
  local p; IFS=',' read -ra P <<< "${FEL_TEST_REFS_PROHIBIDOS:-}"; for p in "${P[@]}"; do [ -z "$p" ] || [ "$FEL_TEST_REF" != "$p" ] || fallo "el destino coincide con un proyecto prohibido (producción/CORE): se niega"; done
  local u; u=$(sed -E 's#^postgres(ql)?://([^:@/]+)[:@].*#\2#' <<< "$FEL_TEST_URL_ADMIN")
  if ! es_local "$FEL_TEST_URL_ADMIN"; then
    [[ "$u" == "postgres.$FEL_TEST_REF" ]] || fallo "el usuario de la cadena administradora debe ser postgres.<ref> del destino"
    [[ "$FEL_TEST_URL_ADMIN" == *".pooler.supabase.com:5432/"* ]] || fallo "la cadena administradora debe ser el session pooler (host *.pooler.supabase.com, puerto 5432)"
  else simulado || fallo "una cadena local solo se admite con --simulado"; fi
}
# Derivación de secretos internos desde la semilla (HMAC-SHA256 en hex, 64 caracteres). Etiquetas fijas: nexa_app, nexa_sys, tick.
derivar() { requerir FEL_TEST_SEMILLA; [ "${#FEL_TEST_SEMILLA}" -ge 32 ] || fallo "FEL_TEST_SEMILLA debe tener al menos 32 caracteres"; printf '%s' "fel-test:$1" | openssl dgst -sha256 -hmac "$FEL_TEST_SEMILLA" -r | cut -d' ' -f1; }
# Cadena de un rol propio a partir de la administradora: mismo host y base, usuario <rol>.<ref>, puerto dado, clave derivada.
url_de_rol() { local rol=$1 puerto=$2 etiqueta=$3 base host; base="${FEL_TEST_URL_ADMIN#*://}"; host="${base##*@}"; host="${host%%/*}"; host="${host%%:*}"
  if es_local "$FEL_TEST_URL_ADMIN"; then local pl="${FEL_TEST_URL_ADMIN##*:}"; pl="${pl%%/*}"; echo "postgres://$rol:$(derivar "$etiqueta")@$host:${FEL_HOSP_PUERTO_LOCAL:-$pl}/${FEL_TEST_URL_ADMIN##*/}"
  else echo "postgres://$rol.$FEL_TEST_REF:$(derivar "$etiqueta")@$host:$puerto/postgres"; fi; }
psql_admin() { psql "$FEL_TEST_URL_ADMIN" -v ON_ERROR_STOP=1 -q -X "$@"; }
# API de gestión de Supabase (solo el proyecto fijo; el token viaja por stdin de curl, nunca en argumentos ni en el registro). Con --simulado exige un servidor local.
api_base() { echo "${FEL_API_GESTION:-https://api.supabase.com}"; }
api() {   # api METHOD /ruta [cuerpo-json]  → imprime el cuerpo; falla si HTTP ≥ 400
  local m=$1 r=$2 cuerpo=${3:-} base; base=$(api_base)
  if simulado; then es_local "$base" || fallo "con --simulado la API de gestión debe ser local"; else [ "$base" = "https://api.supabase.com" ] || fallo "la API de gestión solo puede ser https://api.supabase.com"; requerir FEL_TEST_ACCESS_TOKEN; fi
  [[ "$r" == /v1/projects/$FEL_TEST_REF || "$r" == /v1/projects/$FEL_TEST_REF/* ]] || fallo "ruta de API fuera del proyecto fijo: se niega"
  local tmp; tmp=$(mktemp); local code
  code=$(printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "${FEL_TEST_ACCESS_TOKEN:-simulado}" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 60 -X "$m" "$base$r" ${cuerpo:+--data "$cuerpo"}) || { rm -f "$tmp"; fallo "la API de gestión no respondió ($m ${r//$FEL_TEST_REF/<ref>})"; }
  if [ "$code" -ge 400 ]; then rm -f "$tmp"; fallo "la API de gestión respondió HTTP $code ($m ${r//$FEL_TEST_REF/<ref>})"; fi
  cat "$tmp"; rm -f "$tmp"
}
