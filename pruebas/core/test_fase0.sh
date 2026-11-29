#!/usr/bin/env bash
# Fase 0 de CORE EXACTAMENTE como se publicará (supabase/auto/core_fase0.sql), ejecutada como un rol SIN superusuario (como «postgres» de Supabase) sobre una réplica de NEXA con sus 8 políticas RLS reales.
# Comprueba: instalación, repetición, deshacer ante fallo (guarda, privilegio indebido), NEXA idéntico, nada residual, equivalencia con las migraciones probadas, disparador de perfiles y reversión.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/core-f0-$$; PORT=$((58900 + RANDOM % 300)); R=pruebas/egress/rls_real; M=core/supabase/migraciones; F=${FASE0:-supabase/auto/core_fase0.sql}
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
P() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q -X "$@"; }            # superusuario (solo para preparar la réplica)
S() { "$PGBIN/psql" -h /tmp -p $PORT -U pgsim -v ON_ERROR_STOP=1 -q -X "$@"; }              # rol «postgres» simulado: sin superusuario
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
preparar() { # $1 = base. Réplica de NEXA + entorno tipo Supabase
  P -d postgres -c "create database $1" ; local Q="P -d $1"
  P -d postgres -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if; if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if; if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if; end \$\$"
  sed 's/^create role anon nologin; create role authenticated nologin;$//' $R/01_esquema_y_ayudantes.sql | $Q >/dev/null; $Q -f $R/02_politicas_reales_pa_docs.sql >/dev/null; $Q -f $R/03_datos.sql >/dev/null 2>&1
  $Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1
  $Q >/dev/null <<'SQL'
create or replace function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then create role supabase_auth_admin nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'pgsim') then create role pgsim login createrole; end if;
end $$;
grant anon, authenticated, service_role to pgsim with set true, inherit true;
insert into auth.users (id, email) select auth_id, user_id || '@planes.sistegua.test' from public.pa_profiles on conflict do nothing;
insert into auth.users (id, email) select gen_random_uuid(), 'extra' || g || '@planes.sistegua.test' from generate_series(1, 3) g;
do $$ declare r record; begin
  for r in select c.oid::regclass as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S') loop execute format('alter table %s owner to pgsim', r.t); end loop;
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' loop execute format('alter function %s owner to pgsim', r.f); end loop;
end $$;
alter schema public owner to pgsim;
alter table auth.users owner to supabase_auth_admin; alter table auth.sessions owner to supabase_auth_admin; alter schema auth owner to supabase_auth_admin;
grant all on auth.users, auth.sessions to pgsim; grant usage on schema auth to pgsim, anon, authenticated; grant usage on type auth.aal_level to pgsim;
SQL
  P -d postgres -c "grant create on database $1 to pgsim"
}
HUELLA=$(sed -n "/'huella_estructura_public', (select md5/,/q),\$/p" supabase/consultas/core_verificar_fase0.sql | sed "s/^  'huella_estructura_public', //; s/,\$//")
H() { P -d "$1" -At -c "select $HUELLA"; }
preparar nexa1; ok "réplica de NEXA (11 perfiles, 8 políticas reales) con un rol de instalación sin superusuario y las estructuras reales de Auth"
H0=$(H nexa1); U0=$(P -d nexa1 -At -c "select count(*) from auth.users"); SES0=$(P -d nexa1 -At -c "select count(*) from auth.sessions")
# --- 1. instalación ---
S -d nexa1 -At -f $F >$D/inst.txt 2>$D/err.txt || { head -5 $D/err.txt; fallo "la instalación de la fase 0 falla"; }
grep -q '"ok": true' $D/inst.txt && ok "la fase 0 se instala (como rol sin superusuario) y su verificación final da ok" || { head -20 $D/inst.txt; fallo "verificación final"; }
[ "$(H nexa1)" = "$H0" ] && ok "NEXA intacto: la huella del esquema public es idéntica antes y después" || fallo "cambió public"
[ "$(P -d nexa1 -At -c "select count(*) from auth.users")" = "$U0" ] && [ "$(P -d nexa1 -At -c "select count(*) from auth.sessions")" = "$SES0" ] && ok "Auth intacto: ni personas ni sesiones nuevas (la prueba funcional se deshizo)" || fallo "residuos en Auth"
R1=$(P -d nexa1 -At -c "select (select count(*) from core.empresas)||'/'||(select count(*) from core.membresias)||'/'||(select count(*) from core.invitaciones)||'/'||(select count(*) from core.plataforma_admins)||'/'||(select count(*) from core.auditoria)||'/'||(select count(*) from core.eventos)||'/'||(select count(*) from core.empresa_modulos)||'/'||(select count(*) from core.perfiles)")
[ "$R1" = "0/0/0/0/0/0/0/$U0" ] && ok "sin residuos: 0 empresas, membresías, invitaciones, administradores, auditoría, eventos y módulos activados; un perfil por persona ($U0)" || fallo "residuos en CORE: $R1"
[ "$(P -d nexa1 -At -c "select string_agg(codigo, ',' order by codigo) from core.modulos")" = "core,operaciones" ] && ok "catálogo: solo core y operaciones (operaciones NO activado para ninguna empresa)" || fallo "catálogo"
# --- 2. repetición (idempotente) ---
S -d nexa1 -At -f $F >$D/inst2.txt 2>$D/err.txt || { head -5 $D/err.txt; fallo "la repetición falla"; }
grep -q '"ok": true' $D/inst2.txt && [ "$(H nexa1)" = "$H0" ] && ok "repetir la instalación es seguro (idempotente)" || fallo "repetición"
# --- 3. disparador de perfiles ---
S -d nexa1 -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000aaaa', 'nuevo@planes.sistegua.test')" && [ "$(P -d nexa1 -At -c "select count(*) from core.perfiles where user_id='00000000-0000-0000-0000-00000000aaaa'")" = 1 ] && ok "una persona nueva en Auth recibe su perfil de CORE automáticamente" || fallo "disparador"
# --- 3b. ensayo de Operaciones (solo lectura) y registro del primer administrador (solo ensayo con la persona «admin» de la réplica) ---
S -d nexa1 -At -f supabase/consultas/core_ensayo_operaciones.sql >$D/ens.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "el ensayo de Operaciones falla"; }
grep -q 'perfiles_en_nexa": 11' $D/ens.txt && grep -q 'integrables": 11' $D/ens.txt && ok "ensayo de Operaciones (solo lectura): 11 perfiles de NEXA, 11 integrables (todos con rol de fábrica y usuario en Auth)" || { grep -E "perfiles_en_nexa|integrables|sin_usuario" $D/ens.txt; fallo "contenido del ensayo"; }
[ "$(H nexa1)" = "$H0" ] && [ "$(P -d nexa1 -At -c "select count(*) from core.integraciones")" = 0 ] && [ "$(P -d nexa1 -At -c "select count(*) from core.membresias")" = 0 ] && ok "el ensayo no escribió nada (CORE sin membresías ni integración; NEXA intacto)" || fallo "el ensayo escribió"
AID=$(P -d nexa1 -At -c "select auth_id from public.pa_profiles where user_id = 'admin'")
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/$AID/g; s/carlosgamez/admin/g" supabase/auto/core_admin_maestro.sql > $D/adm.sql
S -d nexa1 -At -f $D/adm.sql >$D/adm.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "el registro del administrador falla"; }
S -d nexa1 -At -f $D/adm.sql >/dev/null 2>&1 && [ "$(P -d nexa1 -At -c "select count(*) from core.plataforma_admins where nivel='maestro' and activo")" = 1 ] && ok "registro del primer administrador maestro: correcto, idempotente y auditado (ensayo con la persona admin de la réplica)" || fallo "registro del administrador"
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/00000000-0000-0000-0000-000000000bad/g" supabase/auto/core_admin_maestro.sql > $D/adm2.sql
VID=$(P -d nexa1 -At -c "select auth_id from public.pa_profiles where user_id = 'vis'")
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/$VID/g; s/carlosgamez/vis/g" supabase/auto/core_admin_maestro.sql > $D/adm3.sql
if S -d nexa1 -At -f $D/adm3.sql >/dev/null 2>$D/err.txt; then fallo "debía rechazar a quien no es admin de NEXA"; fi; grep -q "no conserva el rol administrativo" $D/err.txt && ok "el registro rechaza a una persona que no conserva el rol «admin» de NEXA" || fallo "validación del rol"
if S -d nexa1 -At -f $D/adm2.sql >/dev/null 2>$D/err.txt; then fallo "debía rechazar un identificador inexistente"; fi; grep -q "no existe en Auth" $D/err.txt && ok "el registro rechaza un identificador que no es una persona de Auth y NEXA" || fallo "validación del identificador"
S -d nexa1 -At -f supabase/propuestas/core/datos_de_prueba.sql >$D/dp0.txt 2>&1 && [ "$(P -d nexa1 -At -c "select count(*) from core.empresas where nombre_comercial like 'PRUEBA-%'")" = 0 ] && ok "datos de prueba sin las cuentas creadas: no hacen nada" || fallo "datos de prueba sin cuentas"
P -d nexa1 -c "update auth.users set email = 'core.prueba.a@example.com' where email = 'extra1@planes.sistegua.test'; update auth.users set email = 'core.prueba.b@example.com' where email = 'extra2@planes.sistegua.test'" >/dev/null
cp supabase/propuestas/core/datos_de_prueba.sql $D/dp.sql
S -d nexa1 -At -f $D/dp.sql >$D/dp.txt 2>$D/err.txt || { head -4 $D/err.txt; fallo "los datos de prueba fallan"; }
[ "$(P -d nexa1 -At -c "select count(*) from core.empresas where nombre_comercial like 'PRUEBA-%'")" = 2 ] && [ "$(P -d nexa1 -At -c "select count(*) from core.membresias")" = 2 ] && ok "datos de prueba para la verificación real: 2 empresas, cada cuenta propietaria de una" || fallo "datos de prueba"
P -d nexa1 -c "delete from core.empresas where nombre_comercial like 'PRUEBA-%'" >/dev/null
sed "s/core.prueba.a@example.com/admin@planes.sistegua.test/" supabase/propuestas/core/datos_de_prueba.sql > $D/dp2.sql
if S -d nexa1 -At -f $D/dp2.sql >/dev/null 2>$D/err.txt; then fallo "debía rechazar una persona de NEXA como cuenta de prueba"; fi; grep -q "no deben ser personas de NEXA" $D/err.txt && ok "los datos de prueba rechazan cuentas que sean personas reales de NEXA" || fallo "validación de cuentas de prueba"
S -d nexa1 -At -f supabase/propuestas/core/datos_de_prueba.sql >/dev/null 2>&1; [ "$(P -d nexa1 -At -c "select count(*) from core.empresas where nombre_comercial like 'PRUEBA-%'")" = 2 ] && S -d nexa1 -At -f supabase/propuestas/core/retirar_datos_de_prueba.sql >$D/ret.txt 2>$D/err.txt && [ "$(P -d nexa1 -At -c "select count(*) from core.empresas where nombre_comercial like 'PRUEBA-%'")" = 0 ] && [ "$(P -d nexa1 -At -c "select count(*) from core.perfiles where user_id in (select auth_id from public.pa_profiles)")" = "$(P -d nexa1 -At -c "select count(*) from public.pa_profiles")" ] && [ "$(P -d nexa1 -At -c "select count(*) from auth.users where email like 'core.prueba.%'")" = 0 ] && [ "$(P -d nexa1 -At -c "select count(*) from auth.users u join public.pa_profiles p on p.auth_id = u.id")" = "$(P -d nexa1 -At -c "select count(*) from public.pa_profiles")" ] && ok "retiro de los datos de prueba: borra las 2 empresas y las 2 cuentas de prueba, sin tocar a las personas de NEXA ni sus perfiles" || { cat $D/err.txt | head -3; fallo "retiro de datos de prueba"; }
# --- 3c. FASE 2 de Operaciones (preparada): se ejecuta aquí en la réplica con la persona «admin»; incluye un perfil con el rol excluido r_muzz98k1 ---
P -d nexa1 -c "insert into public.pa_profiles (auth_id, user_id, role, region) select id, 'rolprueba', 'r_muzz98k1', '2' from auth.users where email = 'extra3@planes.sistegua.test'" >/dev/null
PERF0=$(P -d nexa1 -At -c "select md5(string_agg(p::text, '|' order by p.auth_id)) from public.pa_profiles p")
python3 core/herramientas/generar_fase2.py --verificar >/dev/null && ok "la fase 2 preparada coincide con su generador"
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/$AID/g; s/carlosgamez/admin/g" supabase/propuestas/core/core_fase2_operaciones.sql > $D/f2sinresp.sql
if S -d nexa1 -At -f $D/f2sinresp.sql >/dev/null 2>$D/err.txt; then fallo "la fase 2 debía detenerse sin un respaldo comprobable"; fi
grep -q "no se pudo comprobar un respaldo" $D/err.txt && [ "$(P -d nexa1 -At -c "select count(*) from core.empresas")" = 0 ] && ok "fase 2: sin un respaldo comprobable se detiene y no deja nada" || { head -3 $D/err.txt; fallo "guarda de respaldo"; }
P -d nexa1 -c "create table public.pa_docs_respaldo_e0 as select * from public.pa_docs limit 0" >/dev/null
H0=$(H nexa1)   # la copia E0 pasa a formar parte de la línea base de NEXA
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/00000000-0000-0000-0000-000000000bad/g" supabase/propuestas/core/core_fase2_operaciones.sql > $D/f2bad.sql
if S -d nexa1 -At -f $D/f2bad.sql >/dev/null 2>$D/err.txt; then fallo "la fase 2 debía detenerse con un propietario que no es la persona esperada"; fi
grep -q "no es la persona esperada" $D/err.txt && [ "$(P -d nexa1 -At -c "select count(*) from core.empresas")" = 0 ] && ok "fase 2: con un propietario distinto del esperado se detiene y no deja nada" || fallo "guarda de la fase 2"
sed "s/4049acab-9e63-4b37-8fa7-ae40d26fbdc3/$AID/g; s/carlosgamez/admin/g" supabase/propuestas/core/core_fase2_operaciones.sql > $D/f2.sql
S -d nexa1 -At -f $D/f2.sql >$D/f2.txt 2>$D/err.txt || { head -5 $D/err.txt; fallo "la fase 2 falla"; }
[ "$(P -d nexa1 -At -c "select count(*) from core.membresias")" = 11 ] && [ "$(P -d nexa1 -At -c "select count(*) from core.membresias m join public.pa_profiles p on p.auth_id = m.user_id where p.role = 'r_muzz98k1'")" = 0 ] && ok "fase 2: 11 membresías (los 11 perfiles de fábrica) y el rol propio excluido NO se integró" || { head -20 $D/f2.txt; fallo "resultado de la fase 2"; }
[ "$(P -d nexa1 -At -c "select md5(string_agg(p::text, '|' order by p.auth_id)) from public.pa_profiles p")" = "$PERF0" ] && [ "$(H nexa1)" = "$H0" ] && ok "fase 2: pa_profiles idéntico (incluido el rol excluido) y el esquema public de NEXA intacto" || fallo "la fase 2 tocó NEXA"
grep -q '"estado": "espejo"' $D/f2.txt && ok "fase 2: informe final del espejo (solo conteos)" || fallo "informe de la fase 2"
S -d nexa1 -At -f $D/f2.sql >/dev/null 2>$D/err.txt && [ "$(P -d nexa1 -At -c "select count(*) from core.membresias")" = 11 ] && [ "$(P -d nexa1 -At -c "select count(*) from core.empresas")" = 1 ] && ok "fase 2: repetirla es seguro (idempotente: misma empresa, mismas 11 membresías)" || fallo "idempotencia de la fase 2"
S -d nexa1 -At -c "select core.revertir_integracion_operaciones()" >/dev/null 2>$D/err.txt && [ "$(P -d nexa1 -At -c "select count(*) from core.membresias where origen = 'operaciones'")" = 0 ] && [ "$(P -d nexa1 -At -c "select md5(string_agg(p::text, '|' order by p.auth_id)) from public.pa_profiles p")" = "$PERF0" ] && ok "fase 2: reversión (retira solo el espejo; NEXA intacto)" || { head -3 $D/err.txt; fallo "reversión de la fase 2"; }
P -d nexa1 -c "delete from core.empresas; delete from public.pa_profiles where user_id = 'rolprueba'; delete from core.integraciones" >/dev/null 2>&1 || true
# --- 4. se deshace ante fallos ---
preparar nexa2; H1=$(H nexa2)
P -d nexa2 -c "create schema api; create function api.ajena() returns int language sql as 'select 1'"
if S -d nexa2 -At -f $F >$D/n.txt 2>$D/err.txt; then fallo "debía detenerse con un esquema api ajeno"; fi
grep -q "ya existe un esquema" $D/err.txt $D/n.txt && [ "$(P -d nexa2 -At -c "select count(*) from pg_namespace where nspname in ('core','core_sys','core_rls')")" = 0 ] && ok "guarda: con un esquema api ajeno la instalación se detiene y no deja nada" || fallo "guarda"
preparar nexa3; H3=$(H nexa3)
python3 - "$F" $D/mut.sql <<'PY'
import sys; s = open(sys.argv[1]).read(); a = "execute format('revoke all on function %s from public, anon, authenticated', f.sig);"
assert a in s; open(sys.argv[2], 'w').write(s.replace(a, "null;"))
PY
if S -d nexa3 -At -f $D/mut.sql >$D/n.txt 2>$D/err.txt; then fallo "debía deshacerse con un privilegio indebido"; fi
grep -q "DESHECHA" $D/err.txt $D/n.txt && [ "$(P -d nexa3 -At -c "select count(*) from pg_namespace where nspname in ('core','api','core_sys','core_rls')")" = 0 ] && [ "$(H nexa3)" = "$H3" ] && ok "verificación: un privilegio indebido (funciones ejecutables por anon) deshace TODA la instalación" || { head -5 $D/err.txt; fallo "deshacer"; }
preparar nexa4
python3 - $D/mut3.sql <<'PY'
import sys; s = open('supabase/auto/core_fase0.sql').read(); k = "-- ====== Catálogo:"
assert k in s; open(sys.argv[1], 'w').write(s.replace(k, "grant execute on function core.ctx() to authenticated;\n" + k, 1))
PY
if S -d nexa4 -At -f $D/mut3.sql >$D/n.txt 2>$D/err.txt; then fallo "debía deshacerse si authenticated ejecuta core.ctx"; fi
[ "$(P -d nexa4 -At -c "select count(*) from pg_namespace where nspname in ('core','api','core_sys','core_rls')")" = 0 ] && ok "una función interna ejecutable por authenticated deshace TODA la instalación (la verificación de seguridad o la prueba funcional lo detecta)" || fallo "mut3"
# --- 5. equivalencia con las migraciones probadas (C00…C11 una por una) ---
preparar nexa5
for f in C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios C12_integracion_exclusiones; do S -d nexa5 -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "$f no carga como rol sin superusuario"; }; done
ESTR="select md5(string_agg(x, '|' order by x)) from (
 select 'F:'||p.oid::regprocedure::text||':'||md5(pg_get_functiondef(p.oid))||':'||coalesce(p.proacl::text,'')||':'||pg_get_userbyid(p.proowner) as x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('core','api','core_sys','core_rls')
 union all select 'T:'||n.nspname||'.'||c.relname||':'||c.relkind::text||':'||c.relrowsecurity||':'||coalesce(c.relacl::text,'')||':'||pg_get_userbyid(c.relowner) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('core','api','core_sys','core_rls') and c.relkind in ('r','v','S','i')
 union all select 'C:'||c.relname||'.'||a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('core','api','core_sys','core_rls') and c.relkind='r' and a.attnum>0 and not a.attisdropped
 union all select 'X:'||indexdef from pg_indexes where schemaname in ('core','api','core_sys','core_rls')
 union all select 'K:'||conrelid::regclass::text||':'||pg_get_constraintdef(oid) from pg_constraint where connamespace in (select oid from pg_namespace where nspname in ('core','api','core_sys','core_rls'))
 union all select 'S:'||nspname||':'||coalesce(nspacl::text,'')||':'||pg_get_userbyid(nspowner) from pg_namespace where nspname in ('core','api','core_sys','core_rls')
 union all select 'Y:'||tablename||':'||policyname from pg_policies where schemaname in ('core','api','core_sys','core_rls')) q"
[ "$(P -d nexa1 -At -c "$ESTR")" = "$(P -d nexa5 -At -c "$ESTR")" ] && ok "equivalencia: el archivo generado deja EXACTAMENTE la misma estructura (funciones, tablas, columnas, índices, restricciones, privilegios, dueños) que C00…C11 aplicadas una por una" || fallo "el archivo generado difiere de las migraciones probadas"
# --- 6. reversión ---
UBEF=$(P -d nexa1 -At -c "select count(*) from auth.users")
S -d nexa1 -f $M/reversion.sql >/dev/null 2>$D/err.txt || { head -4 $D/err.txt; fallo "reversión como rol sin superusuario"; }
[ "$(P -d nexa1 -At -c "select count(*) from pg_trigger where tgname = 'core_perfil_nuevo'")" = 0 ] && [ "$(H nexa1)" = "$H0" ] && [ "$(P -d nexa1 -At -c "select count(*) from pg_namespace where nspname in ('core','api','core_sys','core_rls')")" = 0 ] && [ "$(P -d nexa1 -At -c "select count(*) from auth.users")" = "$UBEF" ] && ok "reversión (sin ser dueño de auth.users): desaparecen los esquemas de CORE y su disparador; NEXA y las personas de Auth intactos" || fallo "reversión"
echo "FASE0 OK"
