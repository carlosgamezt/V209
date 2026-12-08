#!/usr/bin/env bash
# Deriva (sin imprimir) y fija los secretos INTERNOS de las funciones desde la semilla, y comprueba que la credencial de sistema solo exista donde debe.
#   bash tools/hospedado-secretos.sh nombres            lista los NOMBRES que se fijarán (no valores)
#   bash tools/hospedado-secretos.sh generar ARCHIVO    escribe un env-file (modo 600) con SOLO secretos de nexa-api (sin FEL_SYS_*) y otro ARCHIVO.sys con los de nexa-sys
# Supabase guarda los secretos de funciones POR PROYECTO (todas las funciones los ven): la separación nexa-api / nexa-sys es de CÓDIGO (guarda estática) y de rol de base de datos, no de almacén; ver el procedimiento (riesgo residual declarado).
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh
API=(FEL_AUTH_APP_URL FEL_DATOS FEL_DATA_API_URL FEL_DATA_API_KEY FEL_JWKS_URL FEL_JWT_EMISOR FEL_AUTH FEL_IDENTIDAD_SESION FEL_DEMO_BD_URL FEL_SISTEMA_URL FEL_DEMO_HOSTS FEL_PROXY_SECRETO)
SYS=(FEL_SYS_BD_URL FEL_SYS_SECRETO FEL_SYS_FISCAL FEL_AGENTE_EN_SISTEMA FEL_DATA_API_URL FEL_DATA_API_KEY FEL_JWKS_URL FEL_JWT_EMISOR)
case "${1:-}" in
  nombres) echo "nexa-api: ${API[*]}"; echo "nexa-sys: ${SYS[*]}"; echo "nexa-api (solo con digifact=habilitado): ${DIGIFACT_NOMBRES_FUNCION[*]}"; echo "WhatsApp (solo con whatsapp=habilitado): ${WHATSAPP_NOMBRES_FUNCION[*]}";;
  generar) guardas_destino; out=${2:?archivo}; umask 077
    PUB="https://$FEL_TEST_REF.supabase.co"; [ -z "${FEL_TEST_PROYECTO_URL:-}" ] || PUB=$FEL_TEST_PROYECTO_URL
    ANON=${FEL_TEST_ANON_KEY:-}; [ -n "$ANON" ] || ANON=$(api GET "/v1/projects/$FEL_TEST_REF/api-keys" | python3 -c 'import sys,json; print(next(k["api_key"] for k in json.load(sys.stdin) if k["name"]=="anon"))') || fallo "no se pudo leer la llave pública"
    comun="FEL_DATA_API_URL=$PUB
FEL_DATA_API_KEY=$ANON
FEL_JWKS_URL=$PUB/auth/v1/.well-known/jwks.json
FEL_JWT_EMISOR=$PUB/auth/v1"
    { echo "$comun"; echo "FEL_DATOS=dataapi"; echo "FEL_IDENTIDAD_SESION=1"; echo "FEL_AUTH=supabase"; echo "FEL_DEMO_BD_URL=$(url_de_rol nexa_app 6543 nexa_app)"; echo "FEL_SISTEMA_URL=$PUB/functions/v1/nexa-sys"; echo "FEL_PROXY_SECRETO=${FEL_TEST_PROXY_SECRETO:-$(derivar proxy)}"; [ -z "${FEL_TEST_HOSTS:-}" ] || echo "FEL_DEMO_HOSTS=$FEL_TEST_HOSTS"; [ -z "${FEL_TEST_APP_URL:-}" ] || echo "FEL_AUTH_APP_URL=$FEL_TEST_APP_URL"; } > "$out"
    { echo "$comun"; echo "FEL_SYS_BD_URL=$(url_de_rol nexa_sys 6543 nexa_sys)"; echo "FEL_SYS_SECRETO=$(derivar tick)"; echo "FEL_SYS_FISCAL=1"; echo "FEL_AGENTE_EN_SISTEMA=1"; } > "$out.sys"
    if digifact_pedido; then   # Digifact TEST: SOLO en el archivo de nexa-api (la pasarela de personas); jamás en el de nexa-sys. Todo o nada; comillas simples (la contraseña puede traer espacios o #).
      p=$(digifact_problemas); [ -z "$p" ] || { printf 'FALLO Digifact TEST: %s\n' "$p" >&2; exit 1; }
      emisor=$(printf '%s' "$FEL_TEST_DIGIFACT_EMISOR" | python3 -c 'import sys,base64; t=sys.stdin.read().strip(); print(t if not t.startswith("{") else base64.b64encode(t.encode()).decode())')
      { printf "FEL_DIGIFACT_TEST='habilitado'\n"; printf "FEL_DIGIFACT_TEST_EMPRESA='%s'\n" "$(digifact_empresa)"; printf "DIGIFACT_TEST_USERNAME='%s'\n" "$FEL_TEST_DIGIFACT_USERNAME"; printf "DIGIFACT_TEST_PASSWORD='%s'\n" "$FEL_TEST_DIGIFACT_PASSWORD"
        printf "DIGIFACT_TEST_NIT='%s'\n" "$FEL_TEST_DIGIFACT_NIT"; printf "FEL_DIGIFACT_TEST_EMISOR='%s'\n" "$emisor"; printf "FEL_DIGIFACT_TEST_HUELLA='%s'\n" "$FEL_TEST_DIGIFACT_HUELLA"; printf "FEL_DIGIFACT_AUTORIZA_REFERENCIA='%s'\n" "$(digifact_referencia)"
        # Consultas REALES de NIT y de CUI por Digifact TEST (integración ya existente, independiente de la certificación): SOLO para la empresa de pruebas, con las mismas credenciales; sin ellas el receptor caía al simulador
        printf "FEL_DIGIFACT_NIT='habilitado'\n"; printf "FEL_DIGIFACT_NIT_EMPRESA='%s'\n" "$(digifact_empresa)"; printf "FEL_DIGIFACT_CUI='habilitado'\n"; printf "FEL_DIGIFACT_CUI_EMPRESA='%s'\n" "$(digifact_empresa)"
        if correo_pedido; then printf "FEL_DIGIFACT_CORREO='habilitado'\n"; printf "FEL_DIGIFACT_CORREO_EMPRESA='%s'\n" "$(digifact_empresa)"; fi
        if anulacion_pedida; then printf "FEL_DIGIFACT_ANULACION='test'\n"; fi; } >> "$out"   # anulación SOLO en TEST y solo para FEL_DIGIFACT_TEST_EMPRESA (lo exige el servidor); sin la migración 32 sigue cerrada   # sin lista de destinatarios: rige el consentimiento TEST de la base (M-X2)
      ok "Digifact TEST incluido en nexa-api (valores no impresos)$(correo_pedido && echo '; correo de la factura por Digifact con consentimiento TEST')$(anulacion_pedida && echo '; anulación en TEST encendida')"
    elif correo_pedido; then fallo "digifact_correo=habilitado exige digifact=habilitado"
    elif anulacion_pedida; then fallo "digifact_anulacion=test exige digifact=habilitado"; fi
    if whatsapp_pedido; then   # WhatsApp (Cloud API oficial): token y número SOLO en nexa-api; secreto de la app y verificación del webhook SOLO en nexa-sys. Siempre PRUEBAS aquí (lista cerrada de teléfonos).
      p=$(whatsapp_problemas); [ -z "$p" ] || { printf 'FALLO WhatsApp: %s\n' "$p" >&2; exit 1; }
      { printf "FEL_WHATSAPP='habilitado'\n"; printf "FEL_WHATSAPP_TOKEN='%s'\n" "$FEL_TEST_WHATSAPP_TOKEN"; printf "FEL_WHATSAPP_NUMERO_ID='%s'\n" "$FEL_TEST_WHATSAPP_NUMERO_ID"; printf "FEL_WHATSAPP_AMBIENTE='PRUEBAS'\n"
        printf "FEL_WHATSAPP_TELEFONOS='%s'\n" "$FEL_TEST_WHATSAPP_TELEFONOS"; printf "FEL_WHATSAPP_AUTOMATICO='habilitado'\n"; for _k in PLANTILLA PLANTILLA_RECIBO PLANTILLA_NOTA_CREDITO PLANTILLA_NOTA_DEBITO PLANTILLA_ANULACION; do _v="FEL_TEST_WHATSAPP_$_k"; [ -z "${!_v:-}" ] || printf "FEL_WHATSAPP_%s='%s'\n" "$_k" "${!_v}"; done; } >> "$out"
      { printf "FEL_WHATSAPP_APP_SECRET='%s'\n" "$FEL_TEST_WHATSAPP_APP_SECRET"; printf "FEL_WHATSAPP_VERIFICAR='%s'\n" "$(wa_verificar)"; } >> "$out.sys"
      ok "WhatsApp (Cloud API oficial, PRUEBAS) incluido: envío en nexa-api y webhook en nexa-sys (valores no impresos)$([ -n "${FEL_TEST_WHATSAPP_PLANTILLA:-}" ] && echo '; con plantilla aprobada' || echo '; sin plantilla: solo dentro de las 24 h en que el cliente escribió')"
    fi
    grep -q "FEL_WHATSAPP_APP_SECRET\|FEL_WHATSAPP_VERIFICAR" "$out" && fallo "el archivo de nexa-api contiene el secreto del webhook de WhatsApp: se niega"; grep -q "FEL_WHATSAPP_TOKEN" "$out.sys" && fallo "el archivo de nexa-sys contiene el token de WhatsApp: se niega"
    grep -q "FEL_SYS_" "$out" && fallo "el archivo de nexa-api contiene FEL_SYS_*: se niega"; grep -qE "DIGIFACT" "$out.sys" && fallo "el archivo de nexa-sys contiene secretos de Digifact: se niega"; ok "env-files generados (valores no impresos): $(wc -l < "$out") líneas nexa-api, $(wc -l < "$out.sys") nexa-sys";;
  *) fallo "uso: nombres | generar ARCHIVO";;
esac
