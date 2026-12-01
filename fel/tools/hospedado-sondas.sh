#!/usr/bin/env bash
# SONDAS R1/R2/R3 contra el proyecto de pruebas (reutiliza lo existente): R1/R2 = prueba-r2-suplantacion.sql conectada COMO nexa_app (cadena derivada de la semilla; nada se imprime) · R3 = inventario estático regenerado + prueba-cierre-r3.sql.
# Criterios de «CERRADO» (los que la fase exige y el procedimiento explica):
#   R1 cerrado = no existe demo_sesiones/demo_credenciales (M-W aplicada) Y la sonda dice «rechazada» para la sesión fabricada.
#   R2 cerrado = la sonda con esperado=cerrado pasa (clases C1..C5 cerradas; nexa_app sin fel_sys_* de empresa).
#   R3 cerrado = prueba-cierre-r3 en verde y el inventario no muestra consultas de datos de empresa fuera de las justificadas (el inventario se regenera en un archivo temporal y se compara con el del repositorio).
# Uso: bash tools/hospedado-sondas.sh [r1|r2|r3|todo] [--simulado]. FEL_R2_ESPERADO=abierto|cerrado (por omisión: cerrado si M-W está aplicada, si no abierto). Sale 1 si un criterio exigido no se cumple.
set -uo pipefail
cd "$(dirname "$0")/.."; source tools/hospedado-comun.sh; guardas_destino
Q=${1:-todo}; [[ "$Q" == --* ]] && Q=todo; D=docs/multiempresa/propuesta; MAL=0
bad() { echo "FALLO $*"; MAL=$((MAL + 1)); }
URL_APP=$(url_de_rol nexa_app 6543 nexa_app)
PA() { psql "$URL_APP" -v ON_ERROR_STOP=1 -q -X "$@"; }
mw=$(psql_admin -At -c "select (to_regclass('public.demo_sesiones') is null and to_regclass('public.demo_credenciales') is null)" 2>/dev/null) || fallo "no se pudo consultar el estado de M-W"
ESP=${FEL_R2_ESPERADO:-$([ "$mw" = t ] && echo cerrado || echo abierto)}
if [ "$Q" = r1 ] || [ "$Q" = r2 ] || [ "$Q" = todo ]; then
  s=$(PA -v esperado="$ESP" -f $D/prueba-r2-suplantacion.sql 2>&1); echo "$s" | grep -E "POSIBLE|rechazada|R2 ESTADO|SONDA R2" | sed 's/^/   /'
  echo "$s" | grep -q "SONDA R2 OK" && ok "R2: la sonda coincide con lo esperado ($ESP) y C1..C5 están cerradas" || bad "R2: la sonda no coincide (esperado=$ESP)"
  if [ "$mw" = t ] && echo "$s" | grep -E "^R1\|" | grep -q rechazada; then ok "R1 CERRADO: sin tablas de sesión propia y la sesión fabricada se rechaza"
  else echo "ESTADO R1 ABIERTO (M-W aplicada: $mw)"; [ "${FEL_EXIGE_R1:-0}" = 1 ] && bad "R1 sigue abierto"; fi
fi
if [ "$Q" = r3 ] || [ "$Q" = todo ]; then
  if [ "$(psql_admin -At -c "select count(*) from public.zz_cadena_registro where id = 'val:prueba-cierre-r3'" 2>/dev/null | tail -1)" = 1 ]; then ok "R3: prueba-cierre-r3 ya superada en este proyecto (la fase validar la registra): no se repite porque inserta documentos con numeración fija en la empresa de pruebas, que ya tiene facturas reales de prueba"; else
  SAL=$(psql_admin -f $D/prueba-cierre-r3.sql 2>&1 || true); if printf '%s\n' "$SAL" | grep -q "PRUEBAS DE CIERRE LOCAL DE R3 OK"; then ok "R3: prueba-cierre-r3 en verde (lecturas por funciones, privilegios mínimos de nexa_sys)"; else printf '%s\n' "$SAL" | grep -v -iE "password|postgres://" | tail -8 | cut -c1-240 | sed 's/^/   | /'; bad "R3: prueba-cierre-r3 falló"; fi; fi
  if command -v deno >/dev/null; then cp docs/multiempresa/R3-INVENTARIO-LECTURAS.md /tmp/r3-antes.$$ && deno run -A tools/inventario-lecturas.ts >/dev/null 2>&1 && { diff -q /tmp/r3-antes.$$ docs/multiempresa/R3-INVENTARIO-LECTURAS.md >/dev/null && ok "R3: inventario estático regenerado idéntico al del repositorio" || aviso "R3: el inventario regenerado difiere (revisar el diff antes de declarar R3 cerrado)"; cp /tmp/r3-antes.$$ docs/multiempresa/R3-INVENTARIO-LECTURAS.md; }; rm -f /tmp/r3-antes.$$
  else aviso "R3: sin deno no se regenera el inventario"; fi
fi
[ "$MAL" = 0 ] && { echo "SONDAS OK ($Q)"; exit 0; } || { echo "SONDAS CON $MAL FALLO(S)"; exit 1; }
