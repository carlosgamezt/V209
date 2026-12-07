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
# ---- Digifact TEST (apagado por defecto): con digifact=habilitado los cinco secretos son OBLIGATORIOS (todo o nada) y se comprueba su FORMA; apagado, los secretos ni llegan al paso y solo se informa PRESENCIA (booleano de GitHub: nunca el valor)
presente() { local n=$1 p="PRESENTE_$1"; [ -n "${!n:-}" ] || [ "${!p:-}" = true ]; }
if digifact_pedido || correo_pedido || anulacion_pedida; then
  while IFS= read -r l; do [ -n "$l" ] || continue; case "$l" in "falta el secreto "*) FALTAN+=("${l#falta el secreto }");; *) MAL+=("$l");; esac; done < <(digifact_problemas)
  digifact_pedido && [ ${#FALTAN[@]} = 0 ] && ok "Digifact TEST: los cinco secretos están y tienen forma válida (empresa $(digifact_empresa | cut -c1-8)…, referencia $(digifact_referencia | cut -c1-9))"
  correo_pedido && ok "correo de la factura por Digifact pedido: sin lista de destinatarios; rige el consentimiento TEST (M-X2)"
  anulacion_pedida && ok "anulación en Digifact TEST pedida (FEL_DIGIFACT_ANULACION=test; solo la empresa de pruebas; requiere la migración 32)"
else
  faltan_dg=(); for v in "${DIGIFACT_SECRETOS[@]}"; do presente "$v" || faltan_dg+=("$v"); done
  [ ${#faltan_dg[@]} = 0 ] && aviso "Digifact TEST APAGADO (entrada digifact): los cinco secretos FEL_TEST_DIGIFACT_* existen pero no se cargan" || aviso "Digifact TEST APAGADO; para activarlo faltaría crear en el entorno fel-test: ${faltan_dg[*]}"
fi
# ---- WhatsApp (Cloud API oficial; apagado por defecto): con whatsapp=habilitado sus cinco secretos son OBLIGATORIOS y se comprueba su FORMA (nunca el valor)
if whatsapp_pedido; then
  while IFS= read -r l; do [ -n "$l" ] || continue; case "$l" in "falta el secreto "*) FALTAN+=("${l#falta el secreto }");; *) MAL+=("$l");; esac; done < <(whatsapp_problemas)
  ok "WhatsApp pedido (PRUEBAS: solo a la lista cerrada de teléfonos)$([ -n "${FEL_TEST_WHATSAPP_PLANTILLA:-}" ] && echo ', con plantilla' || echo ', sin plantilla')"
else
  faltan_wa=(); for v in "${WHATSAPP_SECRETOS[@]}"; do presente "$v" || faltan_wa+=("$v"); done
  [ ${#faltan_wa[@]} = 0 ] && aviso "WhatsApp APAGADO (entrada whatsapp): sus secretos existen pero no se cargan" || aviso "WhatsApp APAGADO; para activarlo faltaría crear en el entorno fel-test: ${faltan_wa[*]}"
fi
# ---- página web de pruebas (Cloudflare Pages, proyecto propio nexa-fel-test-web)
if pagina_pedida; then
  for v in "${CF_SECRETOS[@]}"; do [ -n "${!v:-}" ] && ok "presente: $v" || FALTAN+=("$v"); done
  [ -z "${FEL_TEST_CF_ACCOUNT_ID:-}" ] || [[ "$FEL_TEST_CF_ACCOUNT_ID" =~ ^[0-9a-f]{32}$ ]] || MAL+=("FEL_TEST_CF_ACCOUNT_ID no tiene 32 caracteres hexadecimales")
else
  faltan_cf=(); for v in "${CF_SECRETOS[@]}"; do presente "$v" || faltan_cf+=("$v"); done
  [ ${#faltan_cf[@]} = 0 ] && aviso "página web APAGADA (entrada con_pagina): los secretos de Cloudflare existen pero no se cargan" || aviso "página web APAGADA; para publicarla faltaría crear en fel-test: ${faltan_cf[*]}"
fi
# ---- cuenta de acceso (opcional): el correo de la persona que entrará (creada por el propietario en Supabase → Authentication → Users)
[ -z "${FEL_TEST_CUENTA_CORREO:-}" ] || [[ "$FEL_TEST_CUENTA_CORREO" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || MAL+=("cuenta_correo no es un correo válido")
[ -n "${FEL_TEST_CUENTA_CORREO:-}" ] && ok "cuenta de acceso indicada (se vinculará a la empresa de pruebas)" || aviso "sin cuenta_correo: nadie podrá iniciar sesión hasta ejecutar la fase «cuenta»"
# opcionales de fases posteriores (solo informativo: «no configurado» no es un error del preflight)
for v in FEL_TEST_RESEND_API_KEY FEL_TEST_CORE_URL; do [ -n "${!v:-}" ] && ok "opcional presente: $v" || aviso "opcional ausente: $v (solo su fase)"; done
if [ ${#FALTAN[@]} = 0 ] && [ ${#MAL[@]} = 0 ] && [ -n "${FEL_TEST_ACCESS_TOKEN:-}${FEL_HOSP_SIMULADO:-}" ] && ! [ "${FEL_HOSP_SIMULADO:-0}" = 1 ]; then
  n=$(api GET "/v1/projects/$FEL_TEST_REF" 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin).get("name",""))' 2>/dev/null) || n=""
  [ "$n" = "nexa-fel-test" ] && ok "el proyecto de la referencia se llama nexa-fel-test" || MAL+=("el nombre del proyecto no es nexa-fel-test (o el token no lo ve): se niega")
fi
if simulado && [ ${#FALTAN[@]} = 0 ] && [ ${#MAL[@]} = 0 ]; then api GET "/v1/projects/$FEL_TEST_REF" 2>/dev/null | grep -q '"nexa-fel-test"' && ok "(simulado) el proyecto falso se llama nexa-fel-test" || MAL+=("(simulado) el nombre del proyecto no es nexa-fel-test"); fi
[ ${#FALTAN[@]} = 0 ] || echo "FALTAN (${#FALTAN[@]}): ${FALTAN[*]}"
[ ${#MAL[@]} = 0 ] || printf 'MAL: %s\n' "${MAL[@]}"
[ ${#FALTAN[@]} = 0 ] && [ ${#MAL[@]} = 0 ] && { echo "PREFLIGHT OK"; exit 0; } || { echo "PREFLIGHT NO PASA"; exit 1; }
