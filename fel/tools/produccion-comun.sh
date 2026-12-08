#!/usr/bin/env bash
# Biblioteca común de las fases de PRODUCCIÓN de NEXA FEL DENTRO del proyecto CORE de Supabase (Carlos, 7 y 8-dic-2026: esquemas propios «fel» y «fel_api», sin proyecto nuevo).
# Se carga con `source`. NUNCA imprime valores de secretos: solo presencia y forma.
# Entradas (secretos de GitHub; nombres únicamente):
#   FEL_PROD_REF            referencia del proyecto CORE (la misma que SUPABASE_PROJECT_REF)
#   FEL_PROD_ACCESS_TOKEN   token de la API de gestión de Supabase (el mismo que SUPABASE_ACCESS_TOKEN)
#   (SIN contraseña de la base: el SQL de administración va por la API de gestión, que ejecuta como el rol postgres; ver tools/psql_gestion.py)
#   FEL_PROD_POOLER         (no secreto) host:puerto del pooler de transacciones de CORE para las cadenas de nexa_app/nexa_sys; por omisión se lee de la API de gestión
#   FEL_PROD_SEMILLA        (opcional) cadena aleatoria ≥ 32: de ella se DERIVAN las claves de nexa_app y nexa_sys, el secreto de /tick y el del intermediario.
#                           Sin ella se deriva del token de gestión (si el token se rota, el siguiente despliegue fija claves nuevas en la base y en las funciones a la vez).
# Variables no secretas: FEL_PROD_CONFIRMO (= PRODUCCION-NEXA-CORE), FEL_PROD_REF_TEST (ref de nexa-fel-test: jamás un destino de este flujo).
REF_NEXA_DEMO="sbmchmknfercbtziwrge"
fallo() { echo "FALLO: $*" >&2; exit 1; }
ok() { echo "OK    $*"; }
aviso() { echo "AVISO $*"; }
simulado() { [ "${FEL_HOSP_SIMULADO:-0}" = 1 ]; }
es_local() { [[ "$1" == *"127.0.0.1"* || "$1" == *"localhost"* ]]; }
requerir() { local v; for v in "$@"; do [ -n "${!v:-}" ] || fallo "falta $v"; done; }
guardas_destino() {
  requerir FEL_PROD_REF FEL_PROD_ACCESS_TOKEN
  [ "${FEL_PROD_CONFIRMO:-}" = "PRODUCCION-NEXA-CORE" ] || fallo "FEL_PROD_CONFIRMO debe valer «PRODUCCION-NEXA-CORE»"
  [[ "$FEL_PROD_REF" =~ ^[a-z0-9]{20}$ ]] || fallo "FEL_PROD_REF no tiene la forma de una referencia"
  [ "$FEL_PROD_REF" != "$REF_NEXA_DEMO" ] || fallo "el destino es nexa-demo: se niega"
  [ -z "${FEL_PROD_REF_TEST:-}" ] || [ "$FEL_PROD_REF" != "$FEL_PROD_REF_TEST" ] || fallo "el destino es el proyecto de PRUEBAS: se niega"
  if [ -n "${FEL_API_GESTION:-}" ] && [ "$FEL_API_GESTION" != "https://api.supabase.com" ]; then simulado || fallo "una API de gestión local solo se admite con --simulado"; fi
}
semilla() { if [ -n "${FEL_PROD_SEMILLA:-}" ]; then [ "${#FEL_PROD_SEMILLA}" -ge 32 ] || fallo "FEL_PROD_SEMILLA debe tener al menos 32 caracteres"; printf '%s' "$FEL_PROD_SEMILLA"
  else requerir FEL_PROD_ACCESS_TOKEN; printf 'derivada:%s' "$FEL_PROD_ACCESS_TOKEN"; fi; }
derivar() { local s; s=$(semilla) || exit 1; printf '%s' "fel-prod:$1" | openssl dgst -sha256 -hmac "$s" -r | cut -d' ' -f1; }
pooler_host() {   # host del pooler de CORE (no es secreto): variable FEL_PROD_POOLER o la API de gestión
  if [ -n "${FEL_PROD_POOLER:-}" ]; then echo "${FEL_PROD_POOLER%%:*}"; return; fi
  api GET "/v1/projects/$FEL_PROD_REF/config/database/pooler" | python3 -c 'import sys,json
d=json.load(sys.stdin); d=d if isinstance(d,list) else [d]
print(next((x.get("db_host","") for x in d if x.get("database_type","PRIMARY")=="PRIMARY"), ""))'; }
url_de_rol() { local rol=$1 puerto=$2 etiqueta=$3 host; host=$(pooler_host) || exit 1; [[ "$host" =~ ^[a-z0-9.-]+$ ]] || fallo "no se obtuvo el host del pooler de CORE"
  if simulado; then echo "postgres://$rol:$(derivar "$etiqueta")@$host:$puerto/postgres"; else echo "postgres://$rol.$FEL_PROD_REF:$(derivar "$etiqueta")@$host:$puerto/postgres"; fi; }
psql_admin() { python3 tools/psql_gestion.py "$@"; }   # SQL de administración por la API de gestión (rol postgres)
api() {   # api METHOD /ruta [cuerpo-json]: solo rutas del proyecto CORE; el token viaja por stdin de curl
  local m=$1 r=$2 cuerpo=${3:-} base=${FEL_API_GESTION:-https://api.supabase.com} tmp code
  if simulado; then es_local "$base" || fallo "con --simulado la API de gestión debe ser local"; else [ "$base" = "https://api.supabase.com" ] || fallo "API de gestión no permitida"; requerir FEL_PROD_ACCESS_TOKEN; fi
  [[ "$r" == /v1/projects/$FEL_PROD_REF || "$r" == /v1/projects/$FEL_PROD_REF/* ]] || fallo "ruta de API fuera del proyecto CORE: se niega"
  tmp=$(mktemp)
  code=$(printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "${FEL_PROD_ACCESS_TOKEN:-simulado}" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 60 -X "$m" "$base$r" ${cuerpo:+--data "$cuerpo"}) || code=000
  if [ "$code" -ge 400 ] || [ "$code" = 000 ]; then rm -f "$tmp"; fallo "la API de gestión respondió HTTP $code (${m} ${r//$FEL_PROD_REF/<ref>})"; fi
  cat "$tmp"; rm -f "$tmp"; }
# Verificador SCRAM-SHA-256 calculado aquí: la contraseña en claro NUNCA viaja en el SQL (ni queda en registros de la base); la base solo recibe el verificador.
scram() { printf '%s' "$1" | python3 -c '
import sys, os, hashlib, hmac, base64
pw = sys.stdin.read().encode(); salt = os.urandom(16); it = 4096
sp = hashlib.pbkdf2_hmac("sha256", pw, salt, it)
ck = hmac.new(sp, b"Client Key", "sha256").digest(); sk = hmac.new(sp, b"Server Key", "sha256").digest()
b = lambda x: base64.b64encode(x).decode()
print(f"SCRAM-SHA-256${it}:{b(salt)}${b(hashlib.sha256(ck).digest())}:{b(sk)}")'; }
fijar_claves_roles() {   # nexa_app y nexa_sys con login y la clave derivada (idempotente: rehace el verificador cada vez)
  local r; for r in nexa_app nexa_sys; do
    [ "$(psql_admin -At -c "select count(*) from pg_roles where rolname = '$r'")" = 1 ] || { aviso "$r no existe todavía"; continue; }
    # si la clave derivada YA entra por el pooler, no se rehace el verificador: rehacerlo (aunque sea la misma clave) invalida el caché del pooler y la app da 503 unos minutos
    if command -v psql >/dev/null && PGCONNECT_TIMEOUT=10 psql "$(url_de_rol "$r" 6543 "$r")" -Atc "select 1" >/dev/null 2>&1; then ok "$r ya entra con su clave derivada (sin cambios)"; continue; fi
    psql_admin -c "alter role $r login password '$(scram "$(derivar "$r")")'" >/dev/null && ok "$r habilitado (clave derivada; a la base solo llega su verificador SCRAM)" || return 1
  done; }
