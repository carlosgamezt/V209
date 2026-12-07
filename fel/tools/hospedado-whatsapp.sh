#!/usr/bin/env bash
# Fase «whatsapp» de fel-hospedado: deja el número REAL de la Cloud API oficial listo para enviar, sin que nadie toque el token.
#   1) lee el estado del número (nombre visible y su aprobación, conexión, calidad) · 2) si no está conectado y hay PIN, lo REGISTRA en la Cloud API (POST /register)
#   3) con el WABA (variable FEL_TEST_WHATSAPP_WABA_ID) suscribe la app a los eventos (necesario para el webhook de estados) y lista las plantillas (nombre, idioma, estado).
# El token viaja en la cabecera por stdin de curl (nunca en argumentos ni en el registro); solo se imprimen estados y los 4 últimos dígitos del número.
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh
GRAPH="https://graph.facebook.com/v25.0"
meta() {   # meta METHOD /ruta [json] → cuerpo; falla con el código de error de Meta (sin su texto)
  local m=$1 r=$2 cuerpo=${3:-} tmp code; tmp=$(mktemp)
  code=$(printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "$FEL_TEST_WHATSAPP_TOKEN" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 60 -X "$m" "$GRAPH$r" ${cuerpo:+--data "$cuerpo"}) || { rm -f "$tmp"; fallo "sin respuesta de Meta"; }
  if [ "$code" -ge 400 ]; then local c; c=$(python3 -c 'import sys,json
try: e=json.load(open(sys.argv[1])).get("error") or {}; print("código %d/%d" % (int(e.get("code",0)), int(e.get("error_subcode",0) or 0)))
except Exception: print("sin detalle")' "$tmp"); rm -f "$tmp"; fallo "Meta respondió HTTP $code ($c) en ${r//$FEL_TEST_WHATSAPP_NUMERO_ID/<numero>}"; fi
  cat "$tmp"; rm -f "$tmp"
}
FEL_TEST_WHATSAPP=habilitado; p=$(whatsapp_problemas | grep -v "TELEFONOS"); [ -z "$p" ] || fallo "WhatsApp: $p"
[ -z "${FEL_TEST_WHATSAPP_PIN:-}" ] || [[ "$FEL_TEST_WHATSAPP_PIN" =~ ^[0-9]{6}$ ]] || fallo "FEL_TEST_WHATSAPP_PIN debe tener 6 dígitos"
[ -z "${FEL_TEST_WHATSAPP_WABA_ID:-}" ] || [[ "$FEL_TEST_WHATSAPP_WABA_ID" =~ ^[0-9]{5,30}$ ]] || fallo "WABA_ID debe ser solo dígitos"
[ -z "${FEL_TEST_WHATSAPP_APP_ID:-}" ] || [[ "$FEL_TEST_WHATSAPP_APP_ID" =~ ^[0-9]{5,30}$ ]] || fallo "APP_ID debe ser solo dígitos"
if simulado; then ok "(simulado) forma de los secretos de WhatsApp válida; no se llama a Meta"; exit 0; fi
info=$(meta GET "/$FEL_TEST_WHATSAPP_NUMERO_ID?fields=display_phone_number,verified_name,name_status,status,quality_rating,code_verification_status,platform_type") || exit 1
estado=$(python3 -c 'import sys,json; d=json.loads(sys.argv[1]); n="".join(ch for ch in d.get("display_phone_number","") if ch.isdigit())
g=lambda k: str(d.get(k,"?")); print("número …%s · nombre «%s» (%s) · estado %s · calidad %s · verificación %s · plataforma %s" % (n[-4:], g("verified_name"), g("name_status"), g("status"), g("quality_rating"), g("code_verification_status"), g("platform_type")))' "$info")
ok "$estado"
if [[ "$info" != *'"status":"CONNECTED"'* ]]; then
  if [ -n "${FEL_TEST_WHATSAPP_PIN:-}" ]; then meta POST "/$FEL_TEST_WHATSAPP_NUMERO_ID/register" "{\"messaging_product\":\"whatsapp\",\"pin\":\"$FEL_TEST_WHATSAPP_PIN\"}" >/dev/null && ok "número registrado en la Cloud API (PIN de dos pasos fijado)"
  else aviso "el número no está conectado: crea el secreto FEL_TEST_WHATSAPP_PIN (6 dígitos que tú eliges) y repite esta fase"; fi
fi
if [ -n "${FEL_TEST_WHATSAPP_WABA_ID:-}" ]; then
  meta POST "/$FEL_TEST_WHATSAPP_WABA_ID/subscribed_apps" >/dev/null && ok "app suscrita a los eventos de la cuenta de WhatsApp (webhook de estados)"
  meta GET "/$FEL_TEST_WHATSAPP_WABA_ID/message_templates?fields=name,language,status,category&limit=50" | python3 -c 'import sys,json
for t in json.load(sys.stdin).get("data",[]): print("OK    plantilla %s (%s, %s): %s" % (t.get("name"), t.get("language"), t.get("category"), t.get("status")))'
else aviso "sin WABA_ID (tools/whatsapp-fel-test.ids): no se suscribe la app ni se listan plantillas"; fi
# Webhook de estados: lo configura esta fase con el token de APLICACIÓN (id|clave secreta, solo en la cabecera) y el token de verificación DERIVADO; Meta lo comprueba en el momento contra nexa-sys
# (por eso va DESPUÉS de desplegar con whatsapp=habilitado). Nadie copia URLs ni tokens a mano.
if [ -n "${FEL_TEST_WHATSAPP_APP_ID:-}" ]; then
  PUB="https://$FEL_TEST_REF.supabase.co"; [ -z "${FEL_TEST_PROYECTO_URL:-}" ] || PUB=$FEL_TEST_PROYECTO_URL
  tmp=$(mktemp); code=$(printf 'header = "Authorization: Bearer %s|%s"
' "$FEL_TEST_WHATSAPP_APP_ID" "$FEL_TEST_WHATSAPP_APP_SECRET" | curl -sS -K - -o "$tmp" -w '%{http_code}' --max-time 60 -X POST "$GRAPH/$FEL_TEST_WHATSAPP_APP_ID/subscriptions" \
    --data-urlencode "object=whatsapp_business_account" --data-urlencode "callback_url=$PUB/functions/v1/nexa-sys/api/whatsapp/webhook/meta" --data-urlencode "verify_token=$(wa_verificar)" --data-urlencode "fields=messages") || code=000
  if [ "$code" -lt 400 ] && [ "$code" != 000 ]; then ok "webhook de estados configurado en Meta (nexa-sys, campo messages)"; else c=$(python3 -c 'import sys,json
try: e=json.load(open(sys.argv[1])).get("error") or {}; print("código %d/%d" % (int(e.get("code",0)), int(e.get("error_subcode",0) or 0)))
except Exception: print("sin detalle")' "$tmp"); rm -f "$tmp"; fallo "Meta no aceptó el webhook (HTTP $code, $c): ¿se desplegó con whatsapp=habilitado?"; fi; rm -f "$tmp"
else aviso "sin APP_ID (tools/whatsapp-fel-test.ids): el webhook de estados no se configuró"; fi
# Últimos envíos (sin teléfonos ni contenido): estado, motivo, origen y hora, para diagnosticar desde aquí
psql_admin -At -F ' · ' -c "select to_char(creado_en at time zone 'America/Guatemala', 'DD/MM HH24:MI'), origen, estado, coalesce(error_codigo, '-'), case when digifact_operacion_id is not null then 'digifact' else 'simulada' end from public.envios_whatsapp order by creado_en desc limit 8" 2>/dev/null | sed 's/^/INFO  envío: /' || aviso "no se pudo leer el historial de envíos"
