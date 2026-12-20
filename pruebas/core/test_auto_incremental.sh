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
# --- C16…C19 (ya publicados) y C20, límites de uso por plan (NUEVO): como en producción, en orden ---
for f in core_invitaciones_propias core_invitacion_enlace core_roles_por_empresa core_accesos_con_clave; do S -d nexa -At -f $A/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "$f"; }; done
HC20=$(Q -At -c "select md5(string_agg(x, '|' order by x)) from (select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') as x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' union all select 'T:' || c.relname || ':' || coalesce(c.relacl::text, '') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public') q")
S -d nexa -At -f $A/core_limites_modulos.sql >$D/c20.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_limites_modulos (C20)"; }
grep -q 'verificacion_ok' $D/c20.txt && grep -q '"excepciones": 0' $D/c20.txt && ok "core_limites_modulos (C20): instalado con verificación de seguridad y prueba de sesión real; sin excepciones inventadas" || { head -5 $D/c20.txt; fallo "resultado de C20"; }
[ "$(Q -At -c "select md5(string_agg(x, '|' order by x)) from (select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') as x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' union all select 'T:' || c.relname || ':' || coalesce(c.relacl::text, '') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public') q")" = "$HC20" ] && ok "C20 no toca el esquema public de NEXA" || fallo "C20 cambió public"
S -d nexa -At -f $A/core_limites_modulos.sql >/dev/null 2>$D/err.txt && ok "C20: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de C20"; }
# --- C21, control de facturación (NUEVO): solo datos del catálogo; sin tocar excepciones ni public ---
S -d nexa -At -f $A/core_control_facturacion.sql >$D/c21.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_control_facturacion (C21)"; }
grep -q '"verificacion_ok": "true"' $D/c21.txt && grep -q 'bloquear_al_llegar' $D/c21.txt && ok "core_control_facturacion (C21): clave «Bloquear al llegar» en el catálogo, con verificación de seguridad" || { head -5 $D/c21.txt; fallo "resultado de C21"; }
[ "$(Q -At -c "select descripcion like '%cada anulación%' from core.limites_catalogo where modulo = 'fel' and clave = 'certificaciones_mes'")" = t ] && ok "C21: la descripción dice que las anulaciones cuentan" || fallo "descripción de C21"
S -d nexa -At -f $A/core_control_facturacion.sql >/dev/null 2>$D/err.txt && ok "C21: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de C21"; }
S -d nexa -At -f core/supabase/migraciones/reversion_C21.sql >/dev/null 2>$D/err.txt && [ "$(Q -At -c "select count(*) from core.limites_catalogo where clave = 'bloquear_al_llegar'")" = 0 ] && ok "C21: la reversión quita la clave" || { head -4 $D/err.txt; fallo "reversión de C21"; }
S -d nexa -At -f $A/core_control_facturacion.sql >/dev/null 2>$D/err.txt && ok "C21: se reaplica tras revertir" || { head -4 $D/err.txt; fallo "reaplicar C21"; }
# --- C22, pausa de la verificación en dos pasos (NUEVO) ---
SID=$(Q -At -c "select gen_random_uuid()"); Q -c "insert into auth.sessions (id, user_id, aal) values ('$SID', '$AID', 'aal1')" >/dev/null
C1() { S -d nexa -At -c "select set_config('request.jwt.claims', json_build_object('sub', '$AID', 'session_id', '$SID', 'aal', 'aal1', 'role', 'authenticated')::text, false); select $1;" 2>&1 || true; }
grep -q CORE_MFA_REQUERIDA <<<"$(C1 "core.exigir_maestro_aal2() is not null")" && grep -q CORE_MFA_REQUERIDA <<<"$(C1 "core.exigir_plataforma(true) is not null")" && ok "antes de C22: sin dos pasos (aal1) el maestro es rechazado" || fallo "antes de C22 el maestro con aal1 no fue rechazado"
S -d nexa -At -f $A/core_mfa_pausa.sql >$D/c22.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_mfa_pausa (C22)"; }
grep -q '"plataforma_mfa_obligatoria": 0' $D/c22.txt && grep -q '"exigir_respeta_parametro": true' $D/c22.txt && grep -q '"permiso_publico": false' $D/c22.txt && ok "C22: parámetro en 0, exigir_maestro_aal2 respeta el parámetro y sigue sin permiso público" || { cat $D/c22.txt; fallo "resultado de C22"; }
[ "$(C1 "core.exigir_maestro_aal2() is not null" | tail -1)" = t ] && [ "$(C1 "core.exigir_plataforma(true) is not null" | tail -1)" = t ] && ok "C22: el maestro con contraseña (aal1) ya entra" || fallo "C22: el maestro con aal1 sigue rechazado"
[ "$(Q -At -c "select count(*) from core.auditoria where accion = 'parametro_definido' and entidad_id = 'plataforma_mfa_obligatoria'")" = 1 ] && ok "C22: el cambio queda en la auditoría" || fallo "C22 sin auditoría"
OTRO=$(Q -At -c "select auth_id from public.pa_profiles where user_id <> 'admin' limit 1"); Q -c "insert into core.perfiles (user_id, nombre) values ('$OTRO', 'otro') on conflict do nothing" >/dev/null 2>&1 || true; SID2=$(Q -At -c "select gen_random_uuid()"); Q -c "insert into auth.sessions (id, user_id, aal) values ('$SID2', '$OTRO', 'aal1')" >/dev/null
grep -q "CORE_PLATAFORMA_REQUERIDA\|CORE_PERFIL_INACTIVO" <<<"$(S -d nexa -At -c "select set_config('request.jwt.claims', json_build_object('sub', '$OTRO', 'session_id', '$SID2', 'aal', 'aal1', 'role', 'authenticated')::text, false); select core.exigir_maestro_aal2();" 2>&1 || true)" && ok "C22: quien no es administrador de plataforma sigue rechazado" || fallo "C22 dejó pasar a quien no es plataforma"
S -d nexa -At -f $A/core_mfa_pausa.sql >/dev/null 2>$D/err.txt && [ "$(Q -At -c "select count(*) from core.auditoria where entidad_id = 'plataforma_mfa_obligatoria'")" = 1 ] && ok "C22: repetirlo es seguro (idempotente, sin auditoría duplicada)" || { head -4 $D/err.txt; fallo "idempotencia de C22"; }
S -d nexa -At -f core/supabase/migraciones/reversion_C22.sql >/dev/null 2>$D/err.txt && grep -q CORE_MFA_REQUERIDA <<<"$(C1 "core.exigir_maestro_aal2() is not null")" && ok "C22: la reversión vuelve a exigir dos pasos" || { head -4 $D/err.txt; fallo "reversión de C22"; }
S -d nexa -At -f $A/core_mfa_pausa.sql >/dev/null 2>$D/err.txt && [ "$(C1 "core.exigir_maestro_aal2() is not null" | tail -1)" = t ] && ok "C22: se reaplica tras revertir" || fallo "reaplicar C22"
# --- C23, el creador elige empresa al entrar a cada app (v613) — instalado como «postgres» sin superusuario, igual que en producción ---
MOD=$(Q -At -c "select codigo from core.modulos where codigo <> 'core' order by codigo limit 1")
S -d nexa -At -f $A/core_creador_empresas.sql >$D/c23.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_creador_empresas (C23)"; }
grep -q '"funciones": 2' $D/c23.txt && grep -q '"anon_ejecuta": false' $D/c23.txt && grep -q '"authenticated_ejecuta": true' $D/c23.txt && ok "C23: 2 funciones definer, sin anon, ejecutables con sesión" || { cat $D/c23.txt; fallo "resultado de C23"; }
grep -q '^\[' <<<"$(C1 "api.creador_empresas('$MOD')" | tail -1)" && ok "C23: el maestro obtiene el listado de empresas de un módulo ($MOD)" || { C1 "api.creador_empresas('$MOD')"; fallo "C23 listado del maestro"; }
grep -q "CORE_PLATAFORMA_REQUERIDA\|CORE_PERFIL_INACTIVO" <<<"$(S -d nexa -At -c "select set_config('request.jwt.claims', json_build_object('sub', '$OTRO', 'session_id', '$SID2', 'aal', 'aal1', 'role', 'authenticated')::text, false); select api.creador_empresas('$MOD');" 2>&1 || true)" && ok "C23: otra persona es rechazada" || fallo "C23: otra persona no fue rechazada"
S -d nexa -At -f $A/core_creador_empresas.sql >/dev/null 2>$D/err.txt && ok "C23: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de C23"; }
S -d nexa -At -f core/supabase/migraciones/reversion_C23.sql >/dev/null 2>$D/err.txt && S -d nexa -At -f $A/core_creador_empresas.sql >/dev/null 2>>$D/err.txt && ok "C23: reversión y reaplicación" || { head -4 $D/err.txt; fallo "reversión de C23"; }
# --- C24, crear empresa desde la app + grupos de empresas (v616) — también como «postgres» sin superusuario (ALTER de core.empresas y tabla nueva) ---
S -d nexa -At -f $A/core_grupos_empresas.sql >$D/c24.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala core_grupos_empresas (C24)"; }
grep -q '"funciones": 3' $D/c24.txt && grep -q '"grupos_rls": true' $D/c24.txt && grep -q '"columna_grupo": true' $D/c24.txt && grep -q '"anon_ejecuta": false' $D/c24.txt && ok "C24: 3 funciones definer, core.grupos con RLS, columna grupo_id, sin anon" || { cat $D/c24.txt; fallo "resultado de C24"; }
grep -q '^\[' <<<"$(C1 "api.creador_empresas('$MOD')" | tail -1)" && ok "C24: el listado del maestro sigue funcionando ($MOD)" || { C1 "api.creador_empresas('$MOD')"; fallo "C24 listado"; }
S -d nexa -At -f $A/core_grupos_empresas.sql >/dev/null 2>$D/err.txt && S -d nexa -At -f core/supabase/migraciones/reversion_C24.sql >/dev/null 2>>$D/err.txt && S -d nexa -At -f $A/core_grupos_empresas.sql >/dev/null 2>>$D/err.txt && ok "C24: idempotente, reversión y reaplicación" || { head -4 $D/err.txt; fallo "C24 idempotencia/reversión"; }
# --- reversiones ---
S -d nexa -At -c "select core.privilegios_minimos_revertir('h1')" >/dev/null && [ "$(Q -At -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname='public' and c.relkind='r' and a.grantee::regrole::text='anon'")" = "$ANON0" ] && ok "reversión de privilegios mínimos: anon recupera exactamente lo que tenía" || fallo "reversión de privilegios"
S -d nexa -At -c "select core.exposicion_automatica_revertir('d1')" >/dev/null && S -d nexa -c "create table public.zz_nuevo2 (id int)" >/dev/null && [ "$(Q -At -c "select has_table_privilege('anon', 'public.zz_nuevo2', 'select')")" = t ] && ok "reversión de la exposición automática: vuelve el comportamiento anterior" || fallo "reversión de exposición"
echo "AUTO INCREMENTAL OK"
