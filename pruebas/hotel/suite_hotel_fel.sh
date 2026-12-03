#!/usr/bin/env bash
# Suite de la factura FEL de PRUEBAS de NEXA Hotel (H09 + función hotel-fel + pantalla). Local; nunca toca producción ni Digifact real. Sale con 1 si algo falla.
cd "$(dirname "$0")/../.."; fall=0; T=/tmp/suite_hotel_fel_$$; mkdir -p $T
run() { local n="$1"; shift; if "$@" > $T/$n.txt 2>&1; then echo "OK    $n ($(grep -cE '^OK|ok \|' $T/$n.txt) comprobaciones)"; else echo "FALLO $n"; grep -E "^FALLO|FAILED|error" $T/$n.txt | head -5; fall=1; fi; }
run motor_fel_sin_cambios bash -c 'cd supabase/functions/hotel-fel/_fel && sha256sum -c SHA256SUMS'
run auto_generado python3 hotel/herramientas/generar_auto.py --verificar
run hotel_h01_h05 pruebas/hotel/test_hotel_h01_h05.sh
run hotel_h09_fel pruebas/hotel/test_hotel_h09_fel.sh
run hotel_h10 pruebas/hotel/test_hotel_h10.sh
run hotel_auto pruebas/hotel/test_hotel_auto.sh
run funcion_hotel_fel pruebas/hotel/test_hotel_fel_funcion.sh
run interfaz_factura node pruebas/hotel/interfaz/factura_fel.cjs
for t in clave_primera mi_cuenta nexa_boton_hotel roles_permisos; do run interfaz_$t node pruebas/hotel/interfaz/$t.cjs; done
[ $fall = 0 ] && echo "SUITE HOTEL FEL OK" || echo "SUITE HOTEL FEL CON FALLOS"; exit $fall
