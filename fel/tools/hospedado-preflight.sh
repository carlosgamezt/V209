#!/usr/bin/env bash
# PREFLIGHT de las fases hospedadas: verifica SOLO PRESENCIA (y forma) de los secretos y variables requeridos —jamás sus valores— y que el destino no sea nexa-demo ni un proyecto prohibido. Reporta TODO lo que falta (no se detiene en el primero).
# Con token y sin --simulado hace además UNA lectura (GET del proyecto) para comprobar que su nombre es «nexa-fel-test». Uso: bash tools/hospedado-preflight.sh [--simulado]
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh
FALTAN=(); MAL=()
for v in FEL_TEST_REF FEL_TEST_URL_ADMIN FEL_TEST_SEMILLA FEL_TEST_CONFIRMO; do [ -n "${!v:-}" ] && ok "presente: $v" || FALTAN+=("$v"); done
[ -n "${FEL_TEST_ACCESS_TOKEN:-}" ] && ok "presente: FEL_TEST_ACCESS_TOKEN" || { simulado && aviso "FEL_TEST_ACCESS_TOKEN ausente (simulado: no hace falta)" || FALTAN+=("FEL_TEST_ACCESS_TOKEN"); }
[ -z "${FEL_TEST_SEMILLA:-}" ] || [ "${#FEL_TEST_SEMILLA}" -ge 32 ] || MAL+=("FEL_TEST_SEMILLA tiene menos de 32 caracteres")
[ -z "${FEL_TEST_CONFIRMO:-}" ] || [ "$FEL_TEST_CONFIRMO" = nexa-fel-test ] || MAL+=("FEL_TEST_CONFIRMO no vale «nexa-fel-test»")
[ -z "${FEL_TEST_REF:-}" ] || [[ "$FEL_TEST_REF" =~ ^[a-z0-9]{20}$ ]] || MAL+=("FEL_TEST_REF no tiene la forma de una referencia")
[ -z "${FEL_TEST_REF:-}" ] || [ "$FEL_TEST_REF" != "$REF_NEXA_DEMO" ] || MAL+=("FEL_TEST_REF ES el de nexa-demo")
IFS=',' read -ra P <<< "${FEL_TEST_REFS_PROHIBIDOS:-}"; for p in "${P[@]}"; do [ -z "$p" ] || [ "${FEL_TEST_REF:-}" != "$p" ] || MAL+=("FEL_TEST_REF coincide con un proyecto prohibido (producción/CORE)"); done
if [ -n "${FEL_TEST_REF:-}" ] && [ -n "${FEL_TEST_URL_ADMIN:-}" ]; then
  if es_local "$FEL_TEST_URL_ADMIN"; then simulado || MAL+=("cadena local sin --simulado"); else
    u=$(sed -E 's#^postgres(ql)?://([^:@/]+)[:@].*#\2#' <<< "$FEL_TEST_URL_ADMIN"); [[ "$u" == "postgres.$FEL_TEST_REF" ]] || MAL+=("el usuario de FEL_TEST_URL_ADMIN no es postgres.<ref>")
    [[ "$FEL_TEST_URL_ADMIN" == *".pooler.supabase.com:5432/"* ]] || MAL+=("FEL_TEST_URL_ADMIN no es el session pooler (*.pooler.supabase.com:5432)"); fi
fi
# opcionales de fases posteriores (solo informativo: «no configurado» no es un error del preflight)
for v in FEL_TEST_DIGIFACT_ENTORNO FEL_TEST_RESEND_API_KEY FEL_TEST_CORE_URL; do [ -n "${!v:-}" ] && ok "opcional presente: $v" || aviso "opcional ausente: $v (solo su fase)"; done
if [ ${#FALTAN[@]} = 0 ] && [ ${#MAL[@]} = 0 ] && [ -n "${FEL_TEST_ACCESS_TOKEN:-}${FEL_HOSP_SIMULADO:-}" ] && ! [ "${FEL_HOSP_SIMULADO:-0}" = 1 ]; then
  n=$(api GET "/v1/projects/$FEL_TEST_REF" 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin).get("name",""))' 2>/dev/null) || n=""
  [ "$n" = "nexa-fel-test" ] && ok "el proyecto de la referencia se llama nexa-fel-test" || MAL+=("el nombre del proyecto no es nexa-fel-test (o el token no lo ve): se niega")
fi
if simulado && [ ${#FALTAN[@]} = 0 ] && [ ${#MAL[@]} = 0 ]; then api GET "/v1/projects/$FEL_TEST_REF" 2>/dev/null | grep -q '"nexa-fel-test"' && ok "(simulado) el proyecto falso se llama nexa-fel-test" || MAL+=("(simulado) el nombre del proyecto no es nexa-fel-test"); fi
[ ${#FALTAN[@]} = 0 ] || echo "FALTAN (${#FALTAN[@]}): ${FALTAN[*]}"
[ ${#MAL[@]} = 0 ] || printf 'MAL: %s\n' "${MAL[@]}"
[ ${#FALTAN[@]} = 0 ] && [ ${#MAL[@]} = 0 ] && { echo "PREFLIGHT OK"; exit 0; } || { echo "PREFLIGHT NO PASA"; exit 1; }
