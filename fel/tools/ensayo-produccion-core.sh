#!/usr/bin/env bash
# ENSAYO LOCAL de la producción de NEXA FEL dentro de CORE, con el MISMO camino que usará el flujo real: copia transformada (fel/fel_api) →
# cadena remota por la «API de gestión» (aquí una falsa en 127.0.0.1 sobre un PostgreSQL temporal con CORE ya cargado) → segunda pasada (idempotente) → pruebas de CORE.
#   CORE_RAIZ=<checkout de V209 main con core/> bash tools/ensayo-produccion-core.sh        No toca ningún proyecto de Supabase.
set -uo pipefail
RAIZ=$(cd "$(dirname "$0")/.." && pwd); C=${CORE_RAIZ:?CORE_RAIZ = checkout de V209 main con core/}; T=${FEL_CORE_TMP:-$(mktemp -d)}
PGBIN=${FEL_PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/ens-prod-pg-$$; PORT=$((59000 + RANDOM % 300)); APORT=$((59400 + RANDOM % 300))
FEL_CORE_TMP=$T FEL_CORE_SOLO_PREPARAR=1 bash "$RAIZ/tools/servidor-core.sh" >/dev/null || { echo "FALLO preparar la copia"; exit 1; }
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p $D && $PGBIN/initdb -D $D -A trust -U postgres >/dev/null && $PGBIN/pg_ctl -D $D -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l $D/log start >/dev/null"
APID=""; trap '[ -n "$APID" ] && kill $APID 2>/dev/null; su pgtest -s /bin/bash -c "'$PGBIN'/pg_ctl -D '$D' -m immediate stop" >/dev/null 2>&1' EXIT
$PGBIN/psql -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa_core"
Q() { $PGBIN/psql -h /tmp -p $PORT -U postgres -d nexa_core -v ON_ERROR_STOP=1 -q -X "$@"; }
MIGS=$(grep -o 'MIGS="[^"]*"' $C/pruebas/core/test_core.sh | cut -d'"' -f2)
(cd $C && Q -f pruebas/core/shim_supabase.sql >/dev/null && for m in $MIGS; do Q -f core/supabase/migraciones/$m.sql >/dev/null 2>/tmp/ens-e.txt || { head -3 /tmp/ens-e.txt; echo "FALLO CORE $m"; exit 1; }; done) || exit 1
echo "OK    CORE cargado (${MIGS// /, })"
(cd $T/fel && $PGBIN/psql -h /tmp -p $PORT -U postgres -d nexa_core -q -X -f tools/shim_supabase.sql >/dev/null 2>&1); echo "OK    complemento de Supabase de FEL (lo que ya existe en CORE se conserva)"
python3 "$RAIZ/tools/api-gestion-falsa-sql.py" $APORT "host=127.0.0.1 port=$PORT user=postgres dbname=nexa_core" & APID=$!; sleep 1
export FEL_DESTINO=produccion-core FEL_PROD_REF=aaaaaaaaaaaaaaaaaaaa FEL_PROD_ACCESS_TOKEN=token-de-ensayo FEL_PROD_CONFIRMO=PRODUCCION-NEXA-CORE FEL_HOSP_SIMULADO=1 FEL_API_GESTION=http://127.0.0.1:$APORT FEL_CADENA_REMOTO_POLITICA=1
(cd $T/fel && bash tools/cadena-migraciones.sh remoto) > /tmp/ens-prod-1.log 2>&1 || { tail -15 /tmp/ens-prod-1.log; echo "FALLO primera pasada"; exit 1; }
grep -E "aplicado|OMITE|CADENA" /tmp/ens-prod-1.log | tail -4; echo "OK    primera pasada: $(grep -c ' aplicado$' /tmp/ens-prod-1.log) pasos aplicados por la API de gestión"
(cd $T/fel && bash tools/cadena-migraciones.sh remoto) > /tmp/ens-prod-2.log 2>&1 || { tail -15 /tmp/ens-prod-2.log; echo "FALLO segunda pasada"; exit 1; }
n=$(grep -c ' aplicado$' /tmp/ens-prod-2.log); [ "$n" = 0 ] && echo "OK    segunda pasada: nada que aplicar (idempotente)" || { echo "FALLO la segunda pasada aplicó $n pasos"; exit 1; }
# registro perdido (como el 429 real del 8-dic tras M-F): se borra el registro de M-F y la tercera pasada debe ADOPTARLO sin reaplicarlo
Q -c "delete from fel.zz_cadena_registro where id = 'M-F'"
(cd $T/fel && bash tools/cadena-migraciones.sh remoto) > /tmp/ens-prod-3.log 2>&1 || { tail -15 /tmp/ens-prod-3.log; echo "FALLO tercera pasada (adopción)"; exit 1; }
grep -q "M-F ya estaba completo en el destino sin registro: adoptado" /tmp/ens-prod-3.log && [ "$(grep -c ' aplicado$' /tmp/ens-prod-3.log)" = 0 ] && echo "OK    tercera pasada: M-F sin registro se adopta (no se reaplica)" || { grep -E "M-F|aplicado" /tmp/ens-prod-3.log | head; echo "FALLO adopción de M-F"; exit 1; }
# fase empresa (alta de Damián y emisión real) contra el mismo ensayo: un maestro de CORE ficticio con correo confirmado y TOTP verificado; dos pasadas (idempotente)
Q -c "insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-00000000a001', 'maestro.ensayo@ejemplo.com', now()) on conflict do nothing;
      insert into auth.mfa_factors (user_id, factor_type, status) values ('00000000-0000-0000-0000-00000000a001', 'totp', 'verified');
      insert into core.plataforma_admins (user_id) values ('00000000-0000-0000-0000-00000000a001') on conflict do nothing" >/dev/null
for pasada in 1 2; do FEL_PROD_EMPRESA_CLAVE=DAMIAN bash "$RAIZ/tools/produccion-core.sh" empresa > /tmp/ens-prod-emp.log 2>&1 || { tail -8 /tmp/ens-prod-emp.log; echo "FALLO fase empresa (pasada $pasada)"; exit 1; }; done
grep -E "^OK +empresa DAMIAN" /tmp/ens-prod-emp.log | sed -E 's/\([0-9a-f-]{36}\)/(<id>)/'
[ "$(Q -At -c "select count(*) from fel.empresas")" = 1 ] && [ "$(Q -At -c "select count(*) from fel.auditoria where accion = 'empresa.emision_habilitada'")" = 1 ] && [ "$(Q -At -c "select count(*) from fel.plataforma_admins")" = 0 ] && [ "$(Q -At -c "select count(*) from fel.miembros where rol = 'propietario' and activo")" = 1 ] && echo "OK    fase empresa idempotente (y el maestro queda solo como propietario) (una empresa, una sola habilitación auditada)" || { echo "FALLO la segunda pasada de la fase empresa duplicó algo"; exit 1; }
Q -At -c "select 'esquemas: ' || string_agg(nspname, ', ' order by nspname) from pg_namespace where nspname in ('fel','fel_api','api','core','public')"
Q -At -c "select 'objetos de FEL que cayeron en public: ' || count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname !~ '^(pa_|supervision_|nexa_cron|zz_orig)'"
Q -At -c "select 'roles: ' || string_agg(rolname || case when rolcanlogin then '(login)' else '' end, ', ') from pg_roles where rolname in ('nexa_app','nexa_sys')"
cd $C && for p in prueba_core prueba_modulos prueba_pase prueba_operaciones prueba_panel prueba_limites prueba_facturacion; do [ -f pruebas/core/$p.sql ] || continue; Q -At -f pruebas/core/$p.sql >/dev/null 2>/tmp/ens-e.txt || { grep -m3 ERROR /tmp/ens-e.txt; echo "FALLO CORE $p con FEL cargada"; exit 1; }; done; echo "OK    pruebas de CORE con FEL cargada"
echo "ENSAYO DE PRODUCCIÓN EN CORE OK"
