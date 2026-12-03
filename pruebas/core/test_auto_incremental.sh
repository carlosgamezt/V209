#!/usr/bin/env bash
# Los archivos incrementales de supabase/auto (admin maestro, panel maestro, privilegios mínimos, fin de la exposición automática) EXACTAMENTE como se publicarán, ejecutados como el rol «postgres» de Supabase (sin superusuario)
# sobre la réplica de NEXA con sus políticas RLS reales y los permisos por defecto de Supabase.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/core-inc-$$; PORT=$((59700 + RANDOM % 250)); R=pruebas/egress/rls_real; A=supabase/auto
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U pgboot >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
P() { "$PGBIN/psql" -h /tmp -p $PORT -U pgboot -v ON_ERROR_STOP=1 -q -X "$@"; }            # superusuario de arranque (solo prepara la réplica)
S() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q -X "$@"; }          # «postgres» de Supabase: sin superusuario
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
P -d postgres -c "create role postgres login createrole; create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role authenticator nologin noinherit; create role supabase_auth_admin nologin; grant anon, authenticated, service_role to postgres with set true, inherit true"
P -d postgres -c "create database nexa owner postgres"
Q() { P -d nexa "$@"; }
sed 's/^create role anon nologin; create role authenticated nologin;$//' $R/01_esquema_y_ayudantes.sql | Q >/dev/null; Q -f $R/02_politicas_reales_pa_docs.sql >/dev/null; Q -f $R/03_datos.sql >/dev/null 2>&1; Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1
Q >/dev/null <<'SQL'
create or replace function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
insert into auth.users (id, email) select auth_id, user_id || '@planes.sistegua.test' from public.pa_profiles on conflict do nothing;
do $$ declare r record; begin
  for r in select c.oid::regclass as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S') loop execute format('alter table %s owner to postgres', r.t); end loop;
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' loop execute format('alter function %s owner to postgres', r.f); end loop;
end $$;
alter schema public owner to postgres; alter table auth.users owner to supabase_auth_admin; alter table auth.sessions owner to supabase_auth_admin; alter table auth.mfa_factors owner to supabase_auth_admin; alter schema auth owner to supabase_auth_admin;
grant all on auth.users, auth.sessions, auth.mfa_factors to postgres; grant usage on schema auth to postgres, anon, authenticated; grant usage on type auth.aal_level to postgres;
grant all on all tables in schema public to anon, authenticated, service_role; grant all on all sequences in schema public to anon, authenticated, service_role; grant execute on all functions in schema public to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role; alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role; alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
SQL
# funciones de NEXA con permisos restringidos a propósito (como nexa_push_pendientes: solo service_role; nexa_foto_acceso: solo authenticated) y una ejecutable por todos
Q -c "create function public.zz_solo_servicio() returns int language sql as 'select 1'; revoke all on function public.zz_solo_servicio() from public, anon, authenticated; grant execute on function public.zz_solo_servicio() to service_role; create function public.zz_solo_auth() returns int language sql as 'select 2'; revoke all on function public.zz_solo_auth() from public, anon, service_role; grant execute on function public.zz_solo_auth() to authenticated; alter function public.zz_solo_servicio() owner to postgres; alter function public.zz_solo_auth() owner to postgres" >/dev/null
P -d postgres -c "grant create on database nexa to postgres" >/dev/null
ok "réplica de NEXA (políticas reales, 11 perfiles) con el rol «postgres» sin superusuario y los permisos por defecto de Supabase"
S -d nexa -f $A/core_fase0.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no se instala la fase 0"; }; ok "fase 0 instalada (archivo real de supabase/auto)"
AID=$(Q -At -c "select auth_id from public.pa_profiles where user_id = 'admin'")
# como en producción: «login» es una columna aparte (carlosgamez) y user_id es el identificador interno (admin)
Q -c "alter table public.pa_profiles add column login text; update public.pa_profiles set login = 'carlosgamez' where user_id = 'admin'" >/dev/null
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/$AID/g" $A/core_admin_maestro.sql | S -d nexa -At >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "admin maestro"; }; ok "administrador maestro registrado (login «carlosgamez» ≠ user_id «admin», como en producción)"
S -d nexa -At -f $A/core_panel_maestro.sql >$D/panel.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_panel_maestro"; }
grep -q '"verificacion_ok": "true"\|"verificacion_ok":"true"\|verificacion_ok' $D/panel.txt && ok "core_panel_maestro: instalado con verificación y prueba de sesiones reales (se deshace sola si falla)" || { cat $D/panel.txt | head -5; fallo "resultado del panel"; }
S -d nexa -At -f $A/core_panel_maestro.sql >/dev/null 2>$D/err.txt && ok "core_panel_maestro: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia del panel"; }
[ "$(Q -At -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='api' and p.proname like 'pla\\_%'")" -ge 36 ] && ok "el panel dispone de $(Q -At -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='api' and p.proname like 'pla\\_%'") funciones de plataforma (api.pla_*)" || fallo "faltan funciones del panel"
# --- mutación: un endurecimiento que rompa lo que ve una persona se deshace ---
python3 - $A/core_privilegios_minimos.sql $D/mut.sql <<'PY'
import sys; s = open(sys.argv[1]).read(); k = "select core.privilegios_minimos_aplicar('h1');"
assert k in s; open(sys.argv[2], 'w').write(s.replace(k, k + "\nrevoke select on public.pa_docs from authenticated;", 1))
PY
ANON0=$(Q -At -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname='public' and c.relkind='r' and a.grantee::regrole::text='anon'")
if S -d nexa -At -f $D/mut.sql >/dev/null 2>$D/err.txt; then fallo "debía deshacerse un endurecimiento que quita SELECT a authenticated"; fi
grep -qE "DESHECHO|permission denied" $D/err.txt && [ "$(Q -At -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname='public' and c.relkind='r' and a.grantee::regrole::text='anon'")" = "$ANON0" ] && [ "$(Q -At -c "select count(*) from core.respaldo_privilegios")" = 0 ] && ok "un endurecimiento que cambie lo que ven las personas se DESHACE por completo (nada queda aplicado ni respaldado)" || { head -3 $D/err.txt; fallo "la mutación no se detectó"; }
Q -c "begin; select public.zz_matriz('pre'); commit;" >/dev/null
# --- privilegios mínimos ---
S -d nexa -At -f $A/core_privilegios_minimos.sql >$D/min.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se aplican los privilegios mínimos"; }
grep -q "anon_con_permisos_en_tablas" $D/min.txt && grep -q '"anon_con_permisos_en_tablas": 0\|anon_con_permisos_en_tablas\\": 0\|: 0' $D/min.txt && ok "privilegios mínimos aplicados con verificación de personas reales (filas visibles y permisos DML idénticos)" || { cat $D/min.txt | head; fallo "resultado de privilegios mínimos"; }
S -d nexa -At -f $A/core_privilegios_minimos.sql >/dev/null 2>$D/err.txt && ok "privilegios mínimos: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de privilegios mínimos"; }
[ "$(Q -At -c "select has_function_privilege('authenticated', 'public.zz_solo_servicio()', 'execute') or has_function_privilege('anon', 'public.zz_solo_servicio()', 'execute') or has_function_privilege('anon', 'public.zz_solo_auth()', 'execute') or has_function_privilege('service_role', 'public.zz_solo_auth()', 'execute')")" = f ] && [ "$(Q -At -c "select has_function_privilege('service_role', 'public.zz_solo_servicio()', 'execute') and has_function_privilege('authenticated', 'public.zz_solo_auth()', 'execute')")" = t ] && ok "las funciones con permisos restringidos a propósito (solo service_role / solo authenticated) conservan EXACTAMENTE su restricción (no se amplía ningún permiso)" || fallo "se alteraron funciones restringidas"
Q -c "begin; select public.zz_matriz('post'); commit;" >/dev/null
[ "$(Q -At -c "select count(*) filter (where a.filas is distinct from b.filas) || '/' || count(*) from public.zz_res a join public.zz_res b on a.u=b.u and a.plan=b.plan where a.fase='pre' and b.fase='post'")" = "0/144" ] && ok "matriz de escritura RLS de NEXA idéntica (144 combinaciones, 0 diferencias)" || fallo "cambió la matriz RLS"
# --- fin de la exposición automática ---
S -d nexa -At -f $A/core_sin_exposicion_automatica.sql >$D/exp.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se desactiva la exposición automática"; }
S -d nexa -c "create table public.zz_nuevo (id int)" >/dev/null; [ "$(Q -At -c "select has_table_privilege('anon', 'public.zz_nuevo', 'select') or has_table_privilege('authenticated', 'public.zz_nuevo', 'select') or has_table_privilege('service_role', 'public.zz_nuevo', 'select')")" = f ] && ok "exposición automática desactivada: una tabla nueva creada por postgres no queda expuesta" || fallo "sigue expuesta"
S -d nexa -At -f $A/core_sin_exposicion_automatica.sql >/dev/null 2>$D/err.txt && ok "fin de la exposición automática: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de exposición"; }
# --- invitaciones propias (C16) ---
S -d nexa -At -f $A/core_invitaciones_propias.sql >$D/inv.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_invitaciones_propias"; }
grep -q '"funcion": true' $D/inv.txt && grep -q '"anon_ejecuta": false' $D/inv.txt && grep -q '"verificacion_ok": "true"' $D/inv.txt && ok "core_invitaciones_propias: instalado con verificación y prueba con sesión real" || { cat $D/inv.txt; fallo "resultado de core_invitaciones_propias"; }
S -d nexa -At -f $A/core_invitaciones_propias.sql >/dev/null 2>$D/err.txt && ok "core_invitaciones_propias: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de invitaciones propias"; }
S -d nexa -At -f $A/core_invitacion_enlace.sql >$D/enl.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_invitacion_enlace"; }
grep -q '"funcion": true' $D/enl.txt && grep -q '"anon_ejecuta": false' $D/enl.txt && grep -q '"verificacion_ok": "true"' $D/enl.txt && ok "core_invitacion_enlace: instalado con verificación y prueba con sesión real" || { cat $D/enl.txt; fallo "resultado de core_invitacion_enlace"; }
S -d nexa -At -f $A/core_invitacion_enlace.sql >/dev/null 2>$D/err.txt && ok "core_invitacion_enlace: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de invitación con enlace"; }
S -d nexa -At -f $A/core_roles_por_empresa.sql >$D/rol.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_roles_por_empresa"; }
grep -q '"funcion": true' $D/rol.txt && grep -q '"anon_ejecuta": false' $D/rol.txt && grep -q '"verificacion_ok": "true"' $D/rol.txt && ok "core_roles_por_empresa: instalado con verificación y prueba con sesión real" || { cat $D/rol.txt; fallo "resultado de core_roles_por_empresa"; }
S -d nexa -At -f $A/core_roles_por_empresa.sql >/dev/null 2>$D/err.txt && ok "core_roles_por_empresa: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de roles por empresa"; }
S -d nexa -At -f $A/core_accesos_con_clave.sql >$D/acc.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_accesos_con_clave"; }
grep -q '"funcion": true' $D/acc.txt && grep -q '"anon_ejecuta": false' $D/acc.txt && grep -q '"deben_cambiar": 0' $D/acc.txt && grep -q '"verificacion_ok": "true"' $D/acc.txt && ok "core_accesos_con_clave: instalado con verificación y prueba con sesión real (nadie existente debe cambiar contraseña)" || { cat $D/acc.txt; fallo "resultado de core_accesos_con_clave"; }
S -d nexa -At -f $A/core_accesos_con_clave.sql >/dev/null 2>$D/err.txt && ok "core_accesos_con_clave: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de accesos con clave"; }
# --- reversiones ---
S -d nexa -At -c "select core.privilegios_minimos_revertir('h1')" >/dev/null && [ "$(Q -At -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname='public' and c.relkind='r' and a.grantee::regrole::text='anon'")" = "$ANON0" ] && ok "reversión de privilegios mínimos: anon recupera exactamente lo que tenía" || fallo "reversión de privilegios"
S -d nexa -At -c "select core.exposicion_automatica_revertir('d1')" >/dev/null && S -d nexa -c "create table public.zz_nuevo2 (id int)" >/dev/null && [ "$(Q -At -c "select has_table_privilege('anon', 'public.zz_nuevo2', 'select')")" = t ] && ok "reversión de la exposición automática: vuelve el comportamiento anterior" || fallo "reversión de exposición"
echo "AUTO INCREMENTAL OK"
