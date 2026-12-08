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
psql_admin() {   # reintenta hasta 4 veces SOLO si el pooler no pudo conectar con la base (fallo transitorio de la plataforma: «Failed to connect to database»)
  local _i o e rc; o=$(mktemp); e=$(mktemp)
  for _i in 1 2 3 4; do psql "$FEL_TEST_URL_ADMIN" -v ON_ERROR_STOP=1 -q -X "$@" >"$o" 2>"$e"; rc=$?
    if [ $rc -ne 0 ] && grep -q "Failed to connect to database\|econnrefused" "$e" && [ $_i -lt 4 ]; then sleep 6; continue; fi; break; done
  cat "$o"; cat "$e" >&2; rm -f "$o" "$e"; return $rc; }
# API de gestión de Supabase (solo el proyecto fijo; el token viaja por stdin de curl, nunca en argumentos ni en el registro). Con --simulado exige un servidor local.
api_base() { echo "${FEL_API_GESTION:-https://api.supabase.com}"; }
api() {   # api METHOD /ruta [cuerpo-json]  → imprime el cuerpo; falla si HTTP ≥ 400
  local m=$1 r=$2 cuerpo=${3:-} base; base=$(api_base)
  if simulado; then es_local "$base" || fallo "con --simulado la API de gestión debe ser local"; else [ "$base" = "https://api.supabase.com" ] || fallo "la API de gestión solo puede ser https://api.supabase.com"; requerir FEL_TEST_ACCESS_TOKEN; fi
  [[ "$r" == /v1/projects/$FEL_TEST_REF || "$r" == /v1/projects/$FEL_TEST_REF/* ]] || fallo "ruta de API fuera del proyecto fijo: se niega"
  local tmp; tmp=$(mktemp); local code
  code=$(printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "${FEL_TEST_ACCESS_TOKEN:-simulado}" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 60 -X "$m" "$base$r" ${cuerpo:+--data "$cuerpo"}) || { rm -f "$tmp"; fallo "la API de gestión no respondió ($m ${r//$FEL_TEST_REF/<ref>})"; }
  if [ "$code" -ge 400 ]; then local msg; msg=$(python3 -c 'import sys,json,re
try: m=str(json.load(open(sys.argv[1])).get("message") or "")
except Exception: m=""
print(re.sub(r"[^\w .,:;()/\-áéíóúñ¿?¡!]","",m)[:160])' "$tmp" 2>/dev/null); rm -f "$tmp"; fallo "la API de gestión respondió HTTP $code ($m ${r//$FEL_TEST_REF/<ref>})${msg:+ · mensaje: $msg}"; fi
  cat "$tmp"; rm -f "$tmp"
}

# ---- Digifact TEST, correo por Digifact y página web de pruebas (TODO APAGADO por defecto; se piden con entradas explícitas del flujo)
# FEL_TEST_DIGIFACT=habilitado         el flujo carga los secretos FEL_TEST_DIGIFACT_* (solo entonces; apagado = ni siquiera llegan al paso) y los fija como secretos de la función nexa-api
# FEL_TEST_DIGIFACT_CORREO=habilitado  pide a Digifact el envío de la factura (PDF y XML) a la dirección escrita en la pantalla de facturación; el destinatario NUNCA es un secreto ni una lista: rige el consentimiento TEST (M-X2)
# FEL_TEST_DIGIFACT_ANULACION=test     ANULACIÓN contra Digifact TEST en nexa-api (FEL_DIGIFACT_ANULACION=test; solo la empresa de pruebas; exige digifact=habilitado y la migración 32). Cualquier otro valor = apagada
# FEL_TEST_PAGINA=si                   publica la interfaz en Cloudflare Pages (proyecto propio de pruebas) con intermediario hacia nexa-api
PAGES_PROYECTO_TEST="nexa-fel-test-web"                       # nombre FIJO: jamás el de la DEMO (nexa-fel-demo) ni los principales (nexa, nexacorp)
EMPRESA_FIXTURE_A="10000000-0000-0000-0000-00000000000a"      # «Empresa A» de los datos SIMULADOS (establecimientos 2 y 67, los de Digifact TEST)
DIGIFACT_SECRETOS=(FEL_TEST_DIGIFACT_USERNAME FEL_TEST_DIGIFACT_PASSWORD FEL_TEST_DIGIFACT_NIT FEL_TEST_DIGIFACT_EMISOR FEL_TEST_DIGIFACT_HUELLA)
DIGIFACT_NOMBRES_FUNCION=(FEL_DIGIFACT_TEST FEL_DIGIFACT_TEST_EMPRESA DIGIFACT_TEST_USERNAME DIGIFACT_TEST_PASSWORD DIGIFACT_TEST_NIT FEL_DIGIFACT_TEST_EMISOR FEL_DIGIFACT_TEST_HUELLA FEL_DIGIFACT_AUTORIZA_REFERENCIA FEL_DIGIFACT_CORREO FEL_DIGIFACT_CORREO_EMPRESA FEL_DIGIFACT_ANULACION FEL_DIGIFACT_NIT FEL_DIGIFACT_NIT_EMPRESA FEL_DIGIFACT_CUI FEL_DIGIFACT_CUI_EMPRESA)
CF_SECRETOS=(FEL_TEST_CF_API_TOKEN FEL_TEST_CF_ACCOUNT_ID)
UUID_RE='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
# ---- WhatsApp de facturas (Cloud API OFICIAL de Meta; APAGADO por defecto). FEL_TEST_WHATSAPP=habilitado carga SUS secretos (token y número en nexa-api; secreto de la app y token de verificación del webhook en nexa-sys).
# Siempre ambiente PRUEBAS en este proyecto: solo envía a la lista cerrada FEL_TEST_WHATSAPP_TELEFONOS y el PDF dice «sin valor fiscal». Plantilla aprobada opcional (variable FEL_TEST_WHATSAPP_PLANTILLA).
# Lo VERDADERAMENTE secreto lo crea el propietario en el entorno fel-test (token, clave secreta de la app, lista de teléfonos y el PIN de dos pasos). Los IDENTIFICADORES de Meta no son secretos: viven en
# tools/whatsapp-fel-test.ids (o en secretos/variables del mismo nombre, que mandan). El token de verificación del webhook se DERIVA de la semilla (nadie tiene que copiarlo).
WHATSAPP_SECRETOS=(FEL_TEST_WHATSAPP_TOKEN FEL_TEST_WHATSAPP_APP_SECRET FEL_TEST_WHATSAPP_TELEFONOS)
cargar_ids_whatsapp() {   # solo líneas CLAVE=dígitos (y PLANTILLA=nombre en minúsculas) de la lista cerrada; nada se ejecuta
  local f=tools/whatsapp-fel-test.ids k v; [ -f "$f" ] || return 0
  while IFS='=' read -r k v; do case "$k" in
    NUMERO_ID|WABA_ID|APP_ID) [[ "$v" =~ ^[0-9]{5,30}$ ]] || continue; local n="FEL_TEST_WHATSAPP_$k"; [ -n "${!n:-}" ] || export "$n=$v";;
    PLANTILLA|PLANTILLA_RECIBO|PLANTILLA_NOTA_CREDITO|PLANTILLA_NOTA_DEBITO|PLANTILLA_ANULACION) [[ "$v" =~ ^[a-z0-9_]{1,100}$ ]] || continue; local p="FEL_TEST_WHATSAPP_$k"; [ -n "${!p:-}" ] || export "$p=$v";;   # nombres de plantillas APROBADAS en Meta (no son secretos)
  esac; done < "$f"
}
cargar_ids_whatsapp
wa_verificar() { if [ -n "${FEL_TEST_WHATSAPP_VERIFICAR:-}" ]; then echo "$FEL_TEST_WHATSAPP_VERIFICAR"; else derivar whatsapp-verificar | cut -c1-40; fi; }
WHATSAPP_NOMBRES_FUNCION=(FEL_WHATSAPP FEL_WHATSAPP_TOKEN FEL_WHATSAPP_NUMERO_ID FEL_WHATSAPP_AMBIENTE FEL_WHATSAPP_TELEFONOS FEL_WHATSAPP_PLANTILLA FEL_WHATSAPP_PLANTILLA_RECIBO FEL_WHATSAPP_PLANTILLA_NOTA_CREDITO FEL_WHATSAPP_PLANTILLA_NOTA_DEBITO FEL_WHATSAPP_PLANTILLA_ANULACION FEL_WHATSAPP_AUTOMATICO FEL_WHATSAPP_APP_SECRET FEL_WHATSAPP_VERIFICAR)
whatsapp_pedido() { [ "${FEL_TEST_WHATSAPP:-}" = habilitado ]; }
# Forma (nunca valores): una línea por problema. Todo o nada.
whatsapp_problemas() {
  local v; whatsapp_pedido || return 0
  for v in "${WHATSAPP_SECRETOS[@]}"; do [ -n "${!v:-}" ] || echo "falta el secreto $v"; done
  [ -n "${FEL_TEST_WHATSAPP_NUMERO_ID:-}" ] || echo "falta el identificador del número (tools/whatsapp-fel-test.ids NUMERO_ID=…)"
  [ -z "${FEL_TEST_WHATSAPP_TOKEN:-}" ] || [[ "$FEL_TEST_WHATSAPP_TOKEN" =~ ^[A-Za-z0-9_-]{40,1000}$ ]] || echo "FEL_TEST_WHATSAPP_TOKEN no tiene la forma de un token de Meta"
  [ -z "${FEL_TEST_WHATSAPP_NUMERO_ID:-}" ] || [[ "$FEL_TEST_WHATSAPP_NUMERO_ID" =~ ^[0-9]{5,30}$ ]] || echo "FEL_TEST_WHATSAPP_NUMERO_ID debe ser solo dígitos (el «Identificador del número de teléfono» de Meta)"
  [ -z "${FEL_TEST_WHATSAPP_APP_SECRET:-}" ] || [[ "$FEL_TEST_WHATSAPP_APP_SECRET" =~ ^[A-Za-z0-9]{16,128}$ ]] || echo "FEL_TEST_WHATSAPP_APP_SECRET no tiene la forma de la clave secreta de la app"
  [ -z "${FEL_TEST_WHATSAPP_VERIFICAR:-}" ] || [[ "$FEL_TEST_WHATSAPP_VERIFICAR" =~ ^[A-Za-z0-9_-]{16,128}$ ]] || echo "FEL_TEST_WHATSAPP_VERIFICAR debe tener 16 a 128 letras, dígitos, - o _"
  [ -z "${FEL_TEST_WHATSAPP_TELEFONOS:-}" ] || [[ "$FEL_TEST_WHATSAPP_TELEFONOS" =~ ^[+0-9\ ,]{8,400}$ ]] || echo "FEL_TEST_WHATSAPP_TELEFONOS: lista de teléfonos separados por coma"
  [ -z "${FEL_TEST_WHATSAPP_PLANTILLA:-}" ] || [[ "$FEL_TEST_WHATSAPP_PLANTILLA" =~ ^[a-z0-9_]{1,100}$ ]] || echo "FEL_TEST_WHATSAPP_PLANTILLA (variable): minúsculas, dígitos y _"
}
digifact_pedido() { [ "${FEL_TEST_DIGIFACT:-}" = habilitado ]; }
correo_pedido() { [ "${FEL_TEST_DIGIFACT_CORREO:-}" = habilitado ]; }
anulacion_pedida() { [ "${FEL_TEST_DIGIFACT_ANULACION:-}" = test ]; }
pagina_pedida() { [ "${FEL_TEST_PAGINA:-}" = si ]; }
digifact_empresa() { echo "${FEL_TEST_DIGIFACT_EMPRESA:-$EMPRESA_FIXTURE_A}"; }
digifact_referencia() { echo "${FEL_TEST_DIGIFACT_REFERENCIA:-CICLO-TEST}"; }
# Forma (nunca valores) de la configuración pedida: imprime una línea por problema. Todo o nada: con «habilitado» deben estar los cinco secretos.
digifact_problemas() {
  local v
  digifact_pedido || { correo_pedido && echo "digifact_correo=habilitado exige digifact=habilitado (el correo lo envía Digifact al certificar)"; anulacion_pedida && echo "digifact_anulacion=test exige digifact=habilitado"; return 0; }
  for v in "${DIGIFACT_SECRETOS[@]}"; do [ -n "${!v:-}" ] || echo "falta el secreto $v"; done
  [[ "$(digifact_empresa)" =~ $UUID_RE ]] || echo "FEL_TEST_DIGIFACT_EMPRESA (variable) no es un UUID"
  [ "$(digifact_referencia)" = CICLO-TEST ] || [[ "$(digifact_referencia)" =~ $UUID_RE ]] || echo "digifact_referencia debe ser CICLO-TEST o un GUID"
  [ -z "${FEL_TEST_DIGIFACT_HUELLA:-}" ] || [[ "$FEL_TEST_DIGIFACT_HUELLA" =~ ^[0-9a-f]{16}$ ]] || echo "FEL_TEST_DIGIFACT_HUELLA no tiene 16 caracteres hexadecimales"
  for v in FEL_TEST_DIGIFACT_USERNAME FEL_TEST_DIGIFACT_PASSWORD FEL_TEST_DIGIFACT_NIT FEL_TEST_DIGIFACT_HUELLA; do case "${!v:-}" in *"'"*|*$'\n'*|*$'\r'*) echo "$v contiene una comilla simple o un salto de línea (no se admite)";; esac; done
  if [ -n "${FEL_TEST_DIGIFACT_EMISOR:-}" ]; then printf '%s' "$FEL_TEST_DIGIFACT_EMISOR" | python3 -c '
import sys, json, base64
t = sys.stdin.read().strip()
try: d = json.loads(t if t.startswith("{") else base64.b64decode(t).decode())
except Exception: print("FEL_TEST_DIGIFACT_EMISOR no es un JSON (ni base64 de un JSON)"); sys.exit(0)
if not (isinstance(d, dict) and d.get("nombre") and isinstance(d.get("direccion"), dict) and isinstance(d.get("frases"), list)): print("FEL_TEST_DIGIFACT_EMISOR no trae nombre, dirección y frases del emisor")'; fi
  return 0
}
