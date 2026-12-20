#!/usr/bin/env bash
# NEXA · gastos personales (G01): supabase/auto/gastos_g01_personales.sql EXACTAMENTE como se publicará, como el rol «postgres» de Supabase sin superusuario, sobre la réplica de NEXA con CORE como en producción. Nunca toca producción.
# (políticas RLS reales de Planes de Acción) con CORE tal como está en producción (fase 0, admin maestro, panel maestro, privilegios mínimos, sin exposición automática).
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/gas-auto-$$; PORT=$((60100 + RANDOM % 250)); R=pruebas/egress/rls_real; A=supabase/auto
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
for f in core_fase0; do S -d nexa -f $A/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no se instala $f"; }; done
AID=$(Q -At -c "select auth_id from public.pa_profiles where user_id = 'admin'")
Q -c "alter table public.pa_profiles add column login text; update public.pa_profiles set login = 'carlosgamez' where user_id = 'admin'" >/dev/null
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/$AID/g" $A/core_admin_maestro.sql | S -d nexa -At >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "admin maestro"; }
for f in core_panel_maestro core_privilegios_minimos core_sin_exposicion_automatica; do S -d nexa -At -f $A/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "no se instala $f"; }; done
ok "CORE como en producción: fase 0, administrador maestro, panel maestro, privilegios mínimos y sin exposición automática"
# los demás SQL de CORE ya publicados (orden de llegada a main), para probar sobre el estado real
for f in core_roles_por_empresa core_invitaciones_propias core_invitacion_enlace core_accesos_con_clave core_limites_modulos core_control_facturacion; do S -d nexa -At -f $A/$f.sql >/dev/null 2>$D/err.txt || echo "aviso: $f no se instaló en la réplica ($(head -1 $D/err.txt | cut -c1-120))"; done
G=$A/gastos_g01_personales.sql
S -d nexa -At -f $G >$D/g.txt 2>$D/err.txt || { head -6 $D/err.txt; fallo "no se instala gastos_g01"; }
grep -q '"funciones": 3' $D/g.txt && ok "gastos_g01 se instala (3 funciones, verificación de seguridad de CORE ok, public sin cambios)" || { cat $D/g.txt; fallo "resumen de gastos_g01"; }
S -d nexa -At -f $G >/dev/null 2>$D/err.txt && ok "gastos_g01: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia de gastos_g01"; }
OID=$(Q -At -c "select auth_id from public.pa_profiles where user_id <> 'admin' limit 1")
como() { echo "begin; set local role authenticated; set local request.jwt.claim.sub = '$1'; $2; commit;"; }
R=$(Q -At -c "$(como $AID "select api.gastos_guardar(null, '2026-12-05', 'Maxi', 350.5, 'mitad', 'super')->>'id'")") && [ -n "$R" ] && ok "el creador guarda un gasto (id $R)" || fallo "el creador no pudo guardar"
Q -At -c "$(como $AID "select api.gastos_guardar(null, '2026-12-06', 'Pago', 100, 'pago', 'abono')")" >/dev/null
Q -At -c "$(como $AID "select api.gastos_guardar($R, '2026-12-05', 'Maxi diciembre', 400, 'mitad', 'super')")" >/dev/null && ok "el creador edita su gasto"
N=$(Q -At -c "$(como $AID "select jsonb_array_length(api.gastos_listar()->'movimientos')")"); [ "$N" = 2 ] && ok "el creador ve sus 2 movimientos" || fallo "listar ($N)"
Q -At -c "$(como $AID "select api.gastos_borrar($R)")" | grep -q t && ok "borrar marca el movimiento (no lo elimina)" || fallo "borrar"
[ "$(Q -At -c "select count(*)||'/'||count(*) filter (where borrado) from gastos.movimientos")" = "2/1" ] && ok "la fila borrada sigue en la tabla (no se pierde información)" || fallo "borrado lógico"
N=$(Q -At -c "$(como $AID "select jsonb_array_length(api.gastos_listar()->'movimientos')")"); [ "$N" = 1 ] && ok "la lista completa ya no trae el borrado" || fallo "lista tras borrar ($N)"
N=$(Q -At -c "$(como $AID "select jsonb_array_length(api.gastos_listar(now() - interval '1 hour')->'movimientos')")"); [ "$N" = 2 ] && ok "la lista incremental trae cambios y borrados" || fallo "incremental ($N)"
Q -At -c "$(como $OID "select api.gastos_listar()")" >/dev/null 2>$D/err.txt && fallo "otro usuario pudo listar" || { grep -q GASTOS_SOLO_CREADOR $D/err.txt && ok "otro usuario de NEXA no puede listar (GASTOS_SOLO_CREADOR)"; }
Q -At -c "$(como $OID "select api.gastos_guardar(null, '2026-12-05', 'x', 1, 'mitad', 'otro')")" >/dev/null 2>&1 && fallo "otro usuario pudo guardar" || ok "otro usuario no puede guardar"
Q -At -c "$(como $AID "select count(*) from gastos.movimientos")" >/dev/null 2>&1 && fallo "authenticated lee la tabla directo" || ok "ni el creador puede leer la tabla directo (esquema no expuesto)"
Q -At -c "begin; set local role anon; select api.gastos_listar(); commit;" >/dev/null 2>&1 && fallo "anon ejecuta gastos" || ok "anon no puede usar las funciones"
Q -At -c "$(como $AID "select api.gastos_guardar(null, '2026-12-05', 'x', -5, 'mitad', 'otro')")" >/dev/null 2>&1 && fallo "aceptó monto negativo" || ok "rechaza montos negativos"
Q -At -c "$(como $AID "select api.gastos_guardar(null, '2026-12-05', 'x', 5, 'otra', 'otro')")" >/dev/null 2>&1 && fallo "aceptó división inválida" || ok "rechaza divisiones inválidas"
Q -c "update core.plataforma_admins set activo = false where user_id = '$AID'" >/dev/null
Q -At -c "$(como $AID "select api.gastos_listar()")" >/dev/null 2>&1 && fallo "admin inactivo pudo listar" || ok "si deja de ser administrador de plataforma, ya no entra"
Q -c "update core.plataforma_admins set activo = true where user_id = '$AID'" >/dev/null
V=$(S -d nexa -At -f supabase/consultas/core_verificar_fase0.sql); echo "$V" | grep -q '"ok": true' && ok "verificación de superficie de CORE sigue ok" || { echo "$V" | head -20; fallo "verificación de CORE"; }
S -d nexa -f gastos/G01_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión"; }
[ "$(Q -At -c "select (to_regprocedure('api.gastos_listar(timestamptz)') is null)::text || (select count(*) from gastos.movimientos)")" = "true2" ] && ok "la reversión retira las funciones y conserva los datos" || fallo "reversión"
S -d nexa -At -f $G >/dev/null 2>$D/err.txt && ok "gastos_g01 se reaplica tras la reversión" || { head -3 $D/err.txt; fallo "reaplicar"; }
echo "GASTOS G01 OK"
