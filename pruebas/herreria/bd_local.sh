#!/usr/bin/env bash
# NEXA · Herrería: base local para la prueba de interfaz (réplica de NEXA + CORE + herreria_r01 EXACTO). Queda encendida; la detiene interfaz_herreria.sh. Nunca toca producción.
# (políticas RLS reales de Planes de Acción) con CORE tal como está en producción (fase 0, admin maestro, panel maestro, privilegios mínimos, sin exposición automática).
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=${HER_BD:-/tmp/her-ui-db}; PORT=${HER_PUERTO:-60444}; R=pruebas/egress/rls_real; A=supabase/auto
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U pgboot >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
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
G=$A/herreria_r01.sql
S -d nexa -At -f $G >$D/g.txt 2>$D/err.txt || { head -8 $D/err.txt; fallo "no se instala herreria_r01"; }
grep -q '"funciones": 11' $D/g.txt && ok "herreria_r01 se instala (11 funciones, verificación de seguridad de CORE ok, public sin cambios)" || { cat $D/g.txt; fallo "resumen de herreria_r01"; }
S -d nexa -At -f $G >/dev/null 2>$D/err.txt && ok "herreria_r01: repetirlo es seguro (idempotente)" || { head -4 $D/err.txt; fallo "idempotencia"; }
# NEXA FEL simulado (columnas reales de fel en CORE) con la primera factura real (CF, Q1.00), una anulada, un borrador y otra empresa; luego R02
P -d nexa >/dev/null <<'SQL'
create schema fel;
create table fel.empresas (id uuid primary key default gen_random_uuid(), nombre_comercial text, nit text unique);
create table fel.documentos (id uuid primary key default gen_random_uuid(), empresa_id uuid not null references fel.empresas, tipo_dte text not null default 'FPEQ', estado_preparacion text not null default 'borrador',
  estado_fiscal text not null default 'ninguno', cliente_snapshot jsonb, total numeric, serie text, numero_fiscal text, autorizacion_sat text, certificacion_verificada_en timestamptz,
  anulado_en timestamptz, anulacion_motivo text, documento_origen_id uuid, creado_en timestamptz not null default now());
create table fel.documento_lineas (id uuid primary key default gen_random_uuid(), documento_id uuid not null, empresa_id uuid not null, orden int not null, descripcion text not null, cantidad numeric not null, precio_unitario numeric not null);
alter table fel.empresas enable row level security; alter table fel.documentos enable row level security; alter table fel.documento_lineas enable row level security;
alter schema fel owner to postgres; alter table fel.empresas owner to postgres; alter table fel.documentos owner to postgres; alter table fel.documento_lineas owner to postgres;
insert into fel.empresas (id, nombre_comercial, nit) values ('00000000-0000-4000-8000-000000000001', 'HERRERÍA LA BENDICION', '000117461059'), ('00000000-0000-4000-8000-000000000002', 'OTRA', '1234567');
insert into fel.documentos (id, empresa_id, estado_preparacion, estado_fiscal, total, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en, anulado_en, anulacion_motivo, cliente_snapshot) values
  ('00000000-0000-4000-9000-000000000001', '00000000-0000-4000-8000-000000000001', 'revisado', 'certificado', 1, 'CDF0A574', '1211190196', 'CDF0A574-4832-4E3C-A1B2-000000000001', now() - interval '3 days', null, null, null),
  ('00000000-0000-4000-9000-000000000003', '00000000-0000-4000-8000-000000000001', 'revisado', 'anulado', 75, 'CDF0A574', '1211190250', 'CDF0A574-4832-4E3C-A1B2-000000000003', now() - interval '2 days', now() - interval '2 days', 'Error en el precio', null),
  ('00000000-0000-4000-9000-000000000002', '00000000-0000-4000-8000-000000000001', 'revisado', 'certificado', 2715, 'CDF0A574', '1211190300', 'CDF0A574-4832-4E3C-A1B2-000000000002', now() - interval '1 hour', null, null, '{"numero_identificacion":"1122334-5","nombre":"FARMACIA SAN RAFAEL"}'),
  ('00000000-0000-4000-9000-000000000004', '00000000-0000-4000-8000-000000000001', 'borrador', 'ninguno', 50, null, null, null, null, null, null, null),
  ('00000000-0000-4000-9000-000000000005', '00000000-0000-4000-8000-000000000002', 'revisado', 'certificado', 9, 'AAAA0000', '1', 'AAAA0000-0000-4000-8000-000000000009', now(), null, null, null);
insert into fel.documento_lineas (documento_id, empresa_id, orden, descripcion, cantidad, precio_unitario) values
  ('00000000-0000-4000-9000-000000000001', '00000000-0000-4000-8000-000000000001', 1, 'ESTANTE METÁLICO', 1, 1);
SQL
S -d nexa -At -f $A/herreria_r02.sql >$D/g2.txt 2>$D/err.txt || { head -8 $D/err.txt; fallo "no se instala herreria_r02"; }
grep -q '"documentos_certificados": 3' $D/g2.txt && ok "herreria_r02 sobre NEXA FEL simulado (3 documentos certificados)" || { cat $D/g2.txt; fallo "resumen de herreria_r02"; }
# personas: creador (admin), Damián (dueño), ayudante y otro usuario sin acceso
mapfile -t U < <(Q -At -c "select auth_id from public.pa_profiles where user_id <> 'admin' order by user_id limit 3")
Q -c "update auth.users set email = 'damian@planes.sistegua.com' where id = '${U[0]}'; update auth.users set email = 'ayudante@planes.sistegua.com' where id = '${U[1]}'" >/dev/null
echo "AID=$AID DAM=${U[0]} AYU=${U[1]} OTRO=${U[2]}" > ${HER_IDS:-/tmp/her-ids.env}
echo listo
