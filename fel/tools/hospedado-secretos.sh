#!/usr/bin/env bash
# Deriva (sin imprimir) y fija los secretos INTERNOS de las funciones desde la semilla, y comprueba que la credencial de sistema solo exista donde debe.
#   bash tools/hospedado-secretos.sh nombres            lista los NOMBRES que se fijarán (no valores)
#   bash tools/hospedado-secretos.sh generar ARCHIVO    escribe un env-file (modo 600) con SOLO secretos de nexa-api (sin FEL_SYS_*) y otro ARCHIVO.sys con los de nexa-sys
# Supabase guarda los secretos de funciones POR PROYECTO (todas las funciones los ven): la separación nexa-api / nexa-sys es de CÓDIGO (guarda estática) y de rol de base de datos, no de almacén; ver el procedimiento (riesgo residual declarado).
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh
API=(FEL_DATOS FEL_DATA_API_URL FEL_DATA_API_KEY FEL_JWKS_URL FEL_JWT_EMISOR FEL_AUTH FEL_IDENTIDAD_SESION FEL_DEMO_BD_URL FEL_SISTEMA_URL FEL_DEMO_HOSTS FEL_PROXY_SECRETO)
SYS=(FEL_SYS_BD_URL FEL_SYS_SECRETO FEL_SYS_FISCAL FEL_AGENTE_EN_SISTEMA FEL_DATA_API_URL FEL_DATA_API_KEY FEL_JWKS_URL FEL_JWT_EMISOR)
case "${1:-}" in
  nombres) echo "nexa-api: ${API[*]}"; echo "nexa-sys: ${SYS[*]}";;
  generar) guardas_destino; out=${2:?archivo}; umask 077
    PUB="https://$FEL_TEST_REF.supabase.co"; [ -z "${FEL_TEST_PROYECTO_URL:-}" ] || PUB=$FEL_TEST_PROYECTO_URL
    ANON=${FEL_TEST_ANON_KEY:-}; [ -n "$ANON" ] || ANON=$(api GET "/v1/projects/$FEL_TEST_REF/api-keys" | python3 -c 'import sys,json; print(next(k["api_key"] for k in json.load(sys.stdin) if k["name"]=="anon"))') || fallo "no se pudo leer la llave pública"
    comun="FEL_DATA_API_URL=$PUB
FEL_DATA_API_KEY=$ANON
FEL_JWKS_URL=$PUB/auth/v1/.well-known/jwks.json
FEL_JWT_EMISOR=$PUB/auth/v1"
    { echo "$comun"; echo "FEL_DATOS=dataapi"; echo "FEL_IDENTIDAD_SESION=1"; echo "FEL_AUTH=supabase"; echo "FEL_DEMO_BD_URL=$(url_de_rol nexa_app 6543 nexa_app)"; echo "FEL_SISTEMA_URL=$PUB/functions/v1/nexa-sys"; echo "FEL_PROXY_SECRETO=${FEL_TEST_PROXY_SECRETO:-$(derivar proxy)}"; [ -z "${FEL_TEST_HOSTS:-}" ] || echo "FEL_DEMO_HOSTS=$FEL_TEST_HOSTS"; } > "$out"
    { echo "$comun"; echo "FEL_SYS_BD_URL=$(url_de_rol nexa_sys 6543 nexa_sys)"; echo "FEL_SYS_SECRETO=$(derivar tick)"; echo "FEL_SYS_FISCAL=1"; echo "FEL_AGENTE_EN_SISTEMA=1"; } > "$out.sys"
    grep -q "FEL_SYS_" "$out" && fallo "el archivo de nexa-api contiene FEL_SYS_*: se niega"; ok "env-files generados (valores no impresos): $(wc -l < "$out") líneas nexa-api, $(wc -l < "$out.sys") nexa-sys";;
  *) fallo "uso: nombres | generar ARCHIVO";;
esac
