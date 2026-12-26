#!/usr/bin/env bash
# NEXA POS: supabase/auto/pos_p00_p02.sql EXACTAMENTE como se publicará, ejecutado como el rol «postgres» de Supabase (sin superusuario) sobre la réplica de NEXA
# (políticas RLS reales de Planes de Acción) con CORE tal como está en producción (fase 0, admin maestro, panel maestro, privilegios mínimos, sin exposición automática).
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/pos-auto-$$; PORT=$((59450 + RANDOM % 90)); R=pruebas/egress/rls_real; A=supabase/auto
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
Q -c "begin; select public.zz_matriz('pre'); commit;" >/dev/null
S -d nexa -c "create publication supabase_realtime" >/dev/null   # como en Supabase: la publicación existe y la administra postgres
F=$A/pos_p00_p02.sql
# --- mutación: si una tabla de pos queda sin RLS, todo se deshace ---
python3 - $F $D/mut.sql <<'PY'
import sys; s = open(sys.argv[1]).read(); k = "-- ====== catálogo de CORE"
assert k in s; open(sys.argv[2], 'w').write(s.replace(k, "alter table pos.ventas disable row level security;\n" + k, 1))
PY
if S -d nexa -At -f $D/mut.sql >/dev/null 2>$D/err.txt; then fallo "debía deshacerse con una tabla de pos sin RLS"; fi
grep -q "sin RLS" $D/err.txt || { head -3 $D/err.txt; fallo "motivo inesperado"; }
[ "$(Q -At -c "select count(*) from pg_namespace where nspname = 'pos'")" = 0 ] && [ "$(Q -At -c "select count(*) from core.modulos where codigo = 'pos'")" = 0 ] || fallo "quedaron restos tras deshacer"
ok "mutación: una tabla de pos sin RLS deshace todo (ni esquema ni catálogo)"
OUT=$(S -d nexa -At -f $F 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no se instala pos_p00_p02"; }
echo "$OUT" | grep -q '"verificacion_ok": "true"\|"verificacion_ok":"true"' || { echo "$OUT" | tail -2; fallo "verificación de CORE"; }
echo "$OUT" | tail -1 | grep -q '"roles_pos": 6' || { echo "$OUT" | tail -1; fallo "roles del módulo"; }
ok "instalado como postgres sin superusuario: $(echo "$OUT" | tail -1)"
Q -c "update core.roles set nombre = 'Cajero (editado)' where modulo = 'pos' and codigo = 'cajero' and empresa_id is null" >/dev/null
S -d nexa -At -f $F >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "repetir el archivo"; }
[ "$(Q -At -c "select nombre from core.roles where modulo = 'pos' and codigo = 'cajero' and empresa_id is null")" = "Cajero (editado)" ] || fallo "repetir el archivo pisó el catálogo"
ok "repetir el archivo no falla ni pisa cambios hechos después en el catálogo"
Q -c "begin; select public.zz_matriz('post'); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "las políticas reales de Planes de Acción cambiaron"; }
ok "Planes de Acción: la matriz de acceso con las políticas reales no cambia"
Q -c "insert into pos.tiendas (empresa_id, nombre) values ('11111111-1111-1111-1111-111111111111','Tienda Uno')" >/dev/null
S -d nexa -f pos/migraciones/P_reversion.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "reversión"; }
RS=$(Q -At -c "select nspname from pg_namespace where nspname like 'pos_respaldo_%' limit 1")
[ "$(Q -At -c "select count(*) from pg_namespace where nspname = 'pos'")" = 0 ] && [ "$(Q -At -c "select nombre from $RS.tiendas")" = "Tienda Uno" ] || fallo "la reversión debía conservar los datos en el respaldo"
[ "$(Q -At -c "select has_schema_privilege('authenticated','$RS','usage')")" = f ] || fallo "el respaldo no debe ser visible para la app"
ok "reversión: retira pos y conserva los datos en $RS, invisible para la app"
S -d nexa -At -f $F >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "reinstalar tras revertir"; }
ok "se puede volver a instalar después de revertir"
python3 pos/herramientas/generar_auto.py --verificar >/dev/null || fallo "supabase/auto/pos_p00_p02.sql no es el generado desde las migraciones"
ok "el archivo publicado es exactamente el generado desde P00–P02 probadas"
# --- P03–P04 (caja, clave del encargado, devoluciones, factura de pruebas) sobre lo publicado ---
F3=$A/pos_p03_p04.sql
python3 - $F3 $D/mut3.sql <<'PY'
import sys; s = open(sys.argv[1]).read(); k = "-- ====== P04_fel_pruebas"
assert k in s; open(sys.argv[2], 'w').write(s.replace(k, "grant select on pos.claves to authenticated;\n" + k, 1))
PY
if S -d nexa -At -f $D/mut3.sql >/dev/null 2>$D/err.txt; then fallo "debía deshacerse si la clave quedara legible"; fi
grep -q "clave del encargado sería legible" $D/err.txt || { head -3 $D/err.txt; fallo "motivo inesperado (P03)"; }
[ "$(Q -At -c "select count(*) from pg_class where relname = 'turnos' and relnamespace = 'pos'::regnamespace")" = 0 ] || fallo "quedaron restos de P03 tras deshacer"
ok "mutación: si la clave del encargado quedara legible, P03–P04 se deshace completo"
OUT=$(S -d nexa -At -f $F3 2>$D/err.txt) || { grep -v NOTICE $D/err.txt | head -4; fallo "no se instala pos_p03_p04"; }
echo "$OUT" | tail -1 | grep -q '"verificacion_ok": "true"' || { echo "$OUT" | tail -1; fallo "verificación de CORE tras P03–P04"; }
ok "P03–P04 instalado como postgres sin superusuario: $(echo "$OUT" | tail -1)"
S -d nexa -At -f $F3 >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "repetir P03–P04"; }
ok "repetir P03–P04 no falla"
Q -c "begin; delete from public.zz_res where fase = 'post'; select public.zz_matriz('post'); commit;" >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "las políticas reales de Planes de Acción cambiaron con P03–P04"; }
ok "Planes de Acción: la matriz de acceso no cambia con P03–P04"
python3 pos/herramientas/generar_auto_p03.py --verificar >/dev/null || fallo "supabase/auto/pos_p03_p04.sql no es el generado desde P03–P04"
ok "el archivo publicado es exactamente el generado desde P03–P04 probadas"
echo "NEXA POS AUTO OK"
