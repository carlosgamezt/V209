#!/usr/bin/env bash
# Suite integral de pruebas de Egress/optimización (locales; nunca tocan producción). Uso: ./suite_integral.sh   → imprime un resumen y termina con código 1 si algo falla.
cd "$(dirname "$0")"; R=../../nexa; X='--extra server_extra.js'; C='{"lite":true,"patch":true}'; fall=0; T=/tmp/suite_$$; mkdir -p $T
run() { local n="$1"; shift; if timeout 600 "$@" > $T/$n.txt 2>&1; then echo "OK    $n ($(grep -c '^OK' $T/$n.txt) comprobaciones)"; else echo "FALLO $n"; grep -E "^FALLO|Error|error" $T/$n.txt | head -4; fall=1; fi; }
run sql ./test_sql.sh
run rls_reales ./test_rls_real.sh
run integridad_planes ./test_integridad.sh
run sql_automaticos ./test_auto_sql.sh
run recordatorios ./test_recordatorios.sh
run sql_super_api ./test_super_api_sql.sh
run super_api deno run -A super_api_test.ts
run funcion_recordatorios deno run -A recordatorios_fn_test.ts
run funcional node funcional.cjs --root $R --out $T/f.json $X --caps "$C"
run recuperacion node recuperacion.cjs --root $R --out $T/r.json $X --caps "$C"
run cache node cache_test.cjs --root $R --out $T/c.json --cache true $X --caps "$C"
run arqueos node arqueos_test.cjs --root $R --out $T/a.json $X --caps "$C"
run guardado_parcial node parcial_test.cjs --root $R --out $T/p.json $X --caps "$C"
run informe_enviado node informe_enviado_test.cjs --root $R
run evidencias_region node evidencias_region_test.cjs --root $R
run arqueo_ctrlp node arqueo_ctrlp_test.cjs
run gesto_mantener node ../gesto/gesto_test.cjs
run region_selector node ../rutas/region_test.cjs
run borrador_publicado node ../sistegua/borrador_test.cjs
run nuevo_plan node ../sistegua/nuevo_plan_test.cjs
run rutas_pantalla node ../rutas/prueba.cjs
run rutas_sql ../rutas/test_rutas_sql.sh
for m in cors nocors exp; do run descarga_$m node descarga_test.cjs --root $R --out $T/d.json --od $m --directo $X --caps "$C"; done
for m in cors nocors mid; do run subida_$m node subida_test.cjs --root $R --out $T/s.json --od $m $X --caps "$C"; done
run descarga_apagada node descarga_test.cjs --root $R --out $T/d.json --odoff $X --caps "$C"
run activacion_admin_escritorio node activacion_test.cjs --root $R --out $T/ac.json --realcfg $X --caps "$C"
run activacion_admin_movil node activacion_test.cjs --root $R --out $T/ac.json --realcfg --movil $X --caps "$C"
run descarga_directa_movil node descarga_test.cjs --root $R --out $T/d.json --od cors --directo --movil --realcfg $X --caps "$C"
run subida_directa_movil node subida_test.cjs --root $R --out $T/s.json --od cors --movil --realcfg $X --caps "$C"
run epp_sql ../epp/test_epp_sql.sh
run epp_pantalla node ../epp/prueba.cjs
run vacaciones_sql ../vacaciones/test_vacaciones_sql.sh
run vacaciones_pantalla node ../vacaciones/prueba.cjs
run ausencias_sql ../ausencias/test_ausencias_sql.sh
run ausencias_pantalla node ../ausencias/prueba.cjs
run creador_sql ../creador/test_creador_empresas.sh
run creador_grupos ../creador/test_grupos_empresas.sh
run creador_gerente ../creador/test_gerente_accesos.sh
run creador_funcion deno run -A ../creador/core_accesos_nuevo_test.ts
run creador_restaurantes ../creador/test_creador_interfaz.sh
run creador_grupos_interfaz ../creador/test_grupos_interfaz.sh
run creador_pisos ../creador/test_creador_pisos.sh
run hotel_huesped_empresa node ../hotel/interfaz/huesped_empresa.cjs
run hotel_formato_factura node ../hotel/interfaz/formato_factura.cjs
run hotel_cobro_hoja node ../hotel/interfaz/cobro_hoja.cjs
run creador_hotel node ../creador/interfaz/hotel.cjs
run pos_sql ../pos/test_pos_p00_p02.sh
run pos_auto ../pos/test_pos_auto.sh
run pos_p03 ../pos/test_pos_p03.sh
run pos_fel ../pos/test_pos_fel.sh
run pos_pantalla ../pos/test_pos_interfaz.sh
run pos_apps node ../pos/apps_mosaico.cjs
run aviso_actualizar node ../actualizar/prueba.cjs
run whatsapp_monitor ../whatsapp/test_wa_monitor.sh
run velocidad_sql ../velocidad/test_sql.sh
run velocidad_medicion node ../velocidad/navegador.cjs
run velocidad_app node ../velocidad/app_test.cjs
run cache_movil node cache_test.cjs --root $R --out $T/c.json --cache true --movil $X --caps "$C"
run consumo_c4_sql ./test_consumo_c4.sh
run consumo_c4_planes node broadcast_planes.cjs
run consumo_c4_restaurantes ./test_broadcast_restaurante.sh
run restaurante_interfaz ../restaurante/test_restaurante_interfaz.sh
[ $fall = 0 ] && echo "SUITE INTEGRAL OK" || echo "SUITE INTEGRAL CON FALLOS"; exit $fall
