#!/usr/bin/env bash
# Prueba LOCAL de NEXA CORE (PostgreSQL efímero + simulación mínima de Supabase). Nunca toca un proyecto real.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/core-pg-$$; PORT=$((58100 + RANDOM % 300)); M=${MIGDIR:-core/supabase/migraciones}; MIGS="C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones C13_panel_maestro C14_privilegios_minimos C15_panel_acciones C20_limites_modulos C21_control_facturacion C22_facturacion_por_empresa"
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa_core"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa_core -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null
for f in $MIGS; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga $f"; }; done; ok "las 12 migraciones cargan en orden"
for f in $MIGS; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "$f no es idempotente"; }; done; ok "las migraciones son idempotentes (segunda aplicación sin error)"
N1=$(Q -At -c "select (select count(*) from core.permisos)||'/'||(select count(*) from core.roles)||'/'||(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('core','api','core_sys','core_rls'))")
Q -At -f pruebas/core/prueba_core.sql 2>$D/e.txt > $D/o.txt || { cat $D/e.txt | grep -E "FALLO|ERROR" | head -5; fallo "pruebas de comportamiento de CORE"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e.txt || true; } | sed 's/^.*NOTICE:  //'
grep -q "PRUEBAS DE CORE OK" $D/o.txt && ok "pruebas de comportamiento de CORE: $(grep -c 'NOTICE:  OK' $D/e.txt) comprobaciones"
Q -At -f pruebas/core/prueba_modulos.sql 2>$D/e2.txt >$D/o2.txt || { grep -E -A4 "ERROR" $D/e2.txt | head -8; fallo "pruebas de módulos"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e2.txt || true; } | sed "s/^.*NOTICE:  //"; ok "pruebas de módulos: $(grep -c "NOTICE:  OK" $D/e2.txt) comprobaciones"
Q -At -f pruebas/core/prueba_pase.sql 2>$D/e3.txt >$D/o3.txt || { grep -E -A4 "ERROR" $D/e3.txt | head -8; fallo "pruebas del pase"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e3.txt || true; } | sed "s/^.*NOTICE:  //"; ok "pruebas del pase de módulo: $(grep -c "NOTICE:  OK" $D/e3.txt) comprobaciones"
Q -At -f pruebas/core/prueba_operaciones.sql 2>$D/e4.txt >$D/o4.txt || { grep -E -A4 "ERROR" $D/e4.txt | head -8; fallo "pruebas de Operaciones"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e4.txt || true; } | sed "s/^.*NOTICE:  //"; ok "pruebas de integración de Operaciones: $(grep -c "NOTICE:  OK" $D/e4.txt) comprobaciones"
Q -At -f pruebas/core/prueba_panel.sql 2>$D/e7.txt >$D/o7.txt || { grep -E -A4 "ERROR" $D/e7.txt | head -8; fallo "pruebas del panel maestro"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e7.txt || true; } | sed "s/^.*NOTICE:  //"; ok "API del panel maestro: $(grep -c "NOTICE:  OK" $D/e7.txt) comprobaciones"
Q -At -f pruebas/core/prueba_limites.sql 2>$D/e8.txt >$D/o8.txt || { grep -E -A4 "ERROR" $D/e8.txt | head -8; fallo "pruebas de límites de uso (C20)"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e8.txt || true; } | sed "s/^.*NOTICE:  //"; ok "límites de uso por plan y excepción (C20): $(grep -c "NOTICE:  OK" $D/e8.txt) comprobaciones"
Q -At -f pruebas/core/prueba_facturacion.sql 2>$D/e9.txt >$D/o9.txt || { grep -E -A4 "ERROR" $D/e9.txt | head -8; fallo "pruebas de facturación por empresa (C22)"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e9.txt || true; } | sed "s/^.*NOTICE:  //"; ok "facturación por empresa (C22): $(grep -c "NOTICE:  OK" $D/e9.txt) comprobaciones"
sed 's/__MOD__/demo/g; s/__ESQ__/dem/g' core/plantilla-modulo/modulo.sql | Q >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no carga la plantilla de módulo"; }
sed 's/__MOD__/demo/g; s/__ESQ__/dem/g' core/plantilla-modulo/modulo.sql | Q >/dev/null 2>$D/err.txt || fallo "la plantilla de módulo no es idempotente"
MP=$(sed 's/__MOD__/demo/g; s/__ESQ__/dem/g' core/plantilla-modulo/manifiesto.json | tr -d '\n')
Q -c "begin; select t.como('admin@t.co', 'aal2'); select api.pla_modulo_registrar(\$j\$$MP\$j\$::jsonb); commit;" >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no registra el manifiesto de la plantilla"; }
Q -At -f pruebas/core/prueba_plantilla.sql 2>$D/e6.txt >$D/o6.txt || { grep -E -A4 "ERROR" $D/e6.txt | head -8; fallo "pruebas de la plantilla de módulo"; }
{ grep -E "NOTICE:  (OK|FALLO)" $D/e6.txt || true; } | sed "s/^.*NOTICE:  //"; ok "plantilla de módulo local: $(grep -c "NOTICE:  OK" $D/e6.txt) comprobaciones"
PGSOCK=/tmp PGPORT=$PORT deno run -A pruebas/core/gateway_e2e_test.ts >$D/e5.txt 2>&1 || { grep -E "FALLO|rror" $D/e5.txt | head -8; fallo "pruebas de la pasarela (extremo a extremo)"; }
ok "pasarela de módulos extremo a extremo: $(grep -c "^OK" $D/e5.txt) comprobaciones (HTTP + firma Ed25519 + PostgreSQL reales, módulo simulado)"
V=$(Q -At -f supabase/consultas/core_verificar_fase0.sql); echo "$V" | grep -q '"ok": true' && ok "verificación de superficie de la fase 0 (privilegios, RLS, funciones, esquemas): ok" || { echo "$V" | head -30; fallo "verificación de superficie"; }
Q -c "grant select on core.empresas to anon" >/dev/null; V=$(Q -At -f supabase/consultas/core_verificar_fase0.sql); echo "$V" | grep -q '"ok": false' && ok "la verificación detecta un permiso indebido (anon con acceso a una tabla interna)" || fallo "la verificación no detectó el permiso indebido"; Q -c "revoke all on core.empresas from anon" >/dev/null
Q -c "insert into core.empresa_limites (empresa_id, modulo, limites, motivo) select id, 'fel', '{\"certificaciones_mes\": 7}', 'prueba de reversión' from core.empresas limit 1" >/dev/null
Q -c "update core.plan_modulos set limites = '{\"certificaciones_mes\": 9}' where plan_codigo = 'completo' and modulo = 'fel'" >/dev/null
Q -f $M/reversion_C20.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión de C20"; }
[ "$(Q -At -c "select (to_regclass('core.empresa_limites') is null)::text || (select count(*) from core.respaldo_empresa_limites where limites->>'certificaciones_mes' = '7') || (select limites->>'certificaciones_mes' from core.plan_modulos where plan_codigo = 'completo' and modulo = 'fel') || (to_regprocedure('api.pla_limites_resumen()') is null)::text")" = "true19true" ] && ok "la reversión de C20 respalda las excepciones, conserva los límites de los planes y retira la API" || fallo "reversión de C20"
Q -f $M/C20_limites_modulos.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "C20 no se reaplica tras su reversión"; }
Q -At -c "select 1" >/dev/null; ok "C20 se reaplica tras su reversión"
Q -f $M/reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión"; }
[ "$(Q -At -c "select count(*) from pg_namespace where nspname in ('core','api','core_sys','core_rls')")" = 0 ] && ok "la reversión elimina por completo los esquemas de CORE (sin tocar auth)"
[ "$(Q -At -c "select count(*) from auth.users")" -ge 5 ] && ok "y no borra a las personas de Auth"
for f in ${MIGS#C00_roles }; do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no se reaplica $f tras la reversión"; }; done
[ "$(Q -At -c "select (select count(*) from core.permisos)||'/'||(select count(*) from core.roles)||'/'||(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('core','api','core_sys','core_rls'))")" = "$N1" ] && ok "tras revertir se puede volver a aplicar con el mismo resultado"
echo "CORE SQL OK"
