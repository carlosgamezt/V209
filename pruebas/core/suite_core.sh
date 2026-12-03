#!/usr/bin/env bash
# Suite integral de NEXA CORE: comportamiento + idempotencia + reversión, y mutaciones de seguridad. Sale con 1 si algo falla.
cd "$(dirname "$0")/../.."; fall=0; T=/tmp/suite_core_$$; mkdir -p $T
run() { local n="$1"; shift; if "$@" > $T/$n.txt 2>&1; then echo "OK    $n ($(grep -c '^OK' $T/$n.txt) comprobaciones)"; else echo "FALLO $n"; grep -E "^FALLO" $T/$n.txt | head -5; fall=1; fi; }
run comportamiento pruebas/core/test_core.sh
run fase0_generada python3 core/herramientas/generar_fase0.py --verificar
run fase2_generada python3 core/herramientas/generar_fase2.py --verificar
run flujo_validacion python3 pruebas/core/test_workflow.py
run hotel_base pruebas/hotel/test_hotel_base.sh
run hotel_h01_h05 pruebas/hotel/test_hotel_h01_h05.sh
run hotel_auto_generado python3 hotel/herramientas/generar_auto.py --verificar
run hotel_auto pruebas/hotel/test_hotel_auto.sh
run hotel_importar pruebas/hotel/test_hotel_importar.sh
run roles_permisos node pruebas/hotel/interfaz/roles_permisos.cjs
run accesos deno test -A pruebas/core/accesos_test.ts
run clave_primera node pruebas/hotel/interfaz/clave_primera.cjs
run mi_cuenta node pruebas/hotel/interfaz/mi_cuenta.cjs
run auto_generado python3 core/herramientas/generar_auto.py --verificar
run auto_incremental pruebas/core/test_auto_incremental.sh
run endurecimiento pruebas/core/test_endurecimiento.sh
run panel_ui pruebas/core/test_panel_ui.sh
run mfa_ui node pruebas/core/mfa_ui_test.cjs
run validacion_local pruebas/core/test_validacion_local.sh
run fase0_instalacion pruebas/core/test_fase0.sh
run integracion_nexa pruebas/core/test_integracion_nexa.sh
run herramientas_cliente deno run -A pruebas/core/herramientas_cliente_test.ts
run pasarela_unidad deno run -A pruebas/core/gateway_test.ts
run mutaciones pruebas/core/mutaciones.sh
[ $fall = 0 ] && echo "SUITE CORE OK" || echo "SUITE CORE CON FALLOS"; exit $fall
