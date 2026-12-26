#!/usr/bin/env bash
# C1 (huella del aviso de pendientes) y C3 (índices) sobre PostgreSQL local: privilegios, cambios de huella, idempotencia y reversión.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/eg-c13-$$; PORT=$((58300 + RANDOM % 200)); C=supabase/propuestas/consumo
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X -At "$@"; }
Q -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema core; create table core.membresia_roles (empresa_id uuid, user_id uuid, rol_id uuid, primary key (empresa_id, user_id, rol_id));
create table public.pa_docs (col text, id text, data jsonb, updated_at timestamptz default now(), primary key (col, id));
create table public.pa_descargas (id bigint generated always as identity primary key, plan_id text);
create table public.pa_push (user_id text, endpoint text primary key, sub jsonb);
grant all on all tables in schema public to service_role;
insert into public.pa_docs values ('plans','P1','{}'),('users','u1','{}'),('meta','cfg','{}'),('notifs','n1','{}');"
Q -f supabase/auto/consumo_c1_badge_huella.sql | grep -q '"anon_puede_ejecutar" : false, "authenticated_puede_ejecutar" : false, "authenticated_lee_estado" : false, "huella_ok" : true' && echo "OK    C1 aplicada: solo service_role ejecuta la huella y lee el estado"
Q -f supabase/auto/consumo_c1_badge_huella.sql >/dev/null && echo "OK    C1 idempotente (segunda aplicación sin error)"
h() { Q -c "set role service_role; select public.nexa_badge_huella()" | tail -1; }
h0=$(h); [ "$(h)" = "$h0" ] && echo "OK    misma huella sin cambios"
cambia() { local a=$(h); Q -c "$1"; local b=$(h); [ "$a" != "$b" ] && echo "OK    la huella cambia: $2" || { echo "FALLO no cambia: $2"; exit 1; }; }
cambia "update public.pa_docs set data='{\"x\":1}', updated_at=now()+interval '1s' where id='P1'" "plan editado"
cambia "insert into public.pa_docs values ('plans','P2','{}')" "plan nuevo"
cambia "delete from public.pa_docs where id='P2'" "plan borrado"
cambia "update public.pa_docs set updated_at=now()+interval '2s' where id='u1'" "usuario editado"
cambia "update public.pa_docs set updated_at=now()+interval '3s' where id='cfg'" "configuración editada"
cambia "insert into public.pa_descargas (plan_id) values ('P1')" "descarga registrada"
cambia "insert into public.pa_push values ('u1','https://e/1','{}')" "equipo suscrito"
cambia "delete from public.pa_push" "suscripción eliminada"
a=$(h); Q -c "insert into public.pa_docs values ('notifs','n2','{}')"; [ "$(h)" = "$a" ] && echo "OK    un aviso nuevo (notifs) no cambia la huella (no entra en el contador)"
Q -c "set role authenticated; select public.nexa_badge_huella()" >/dev/null 2>&1 && { echo "FALLO authenticated ejecuta la huella"; exit 1; } || echo "OK    authenticated no puede ejecutar la huella"
Q -f supabase/auto/consumo_c3_indices.sql | grep -q '"membresia_roles_user_idx" : true, "pa_push_user_idx" : true' && echo "OK    C3 índices creados"
Q -f supabase/auto/consumo_c3_indices.sql >/dev/null && echo "OK    C3 idempotente"
Q -f $C/C3_reversion.sql >/dev/null; Q -f $C/C1_reversion.sql >/dev/null
[ "$(Q -c "select count(*) from pg_indexes where indexname in ('membresia_roles_user_idx','pa_push_user_idx')")" = 0 ] && [ -z "$(Q -c "select to_regclass('public.nexa_badge_estado')")" ] && echo "OK    reversión de C1 y C3 completa"
echo "PRUEBAS C1 C3 OK"
