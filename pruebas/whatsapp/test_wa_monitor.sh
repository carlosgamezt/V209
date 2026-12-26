#!/usr/bin/env bash
# W01 · Monitor de WhatsApp con PostgreSQL REAL (CORE + PI00 + PI01 + S01 + W01) y Meta SIMULADO: tablas cerradas, solo el creador, crear plantilla, prueba con tiempos,
# webhook propio (firma, guarda tiempos y categoría, reenvía igual al webhook de NEXA FEL), conectar / desconectar. Nunca llama a Meta.
set -euo pipefail
cd "$(dirname "$0")/../.."
DENO=${DENO:-$(command -v deno || echo /tmp/deno)}
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/wamon-$$; PORT=$((59650 + RANDOM % 90)); M=core/supabase/migraciones
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=127.0.0.1' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database r"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d r -v ON_ERROR_STOP=1 -q -X "$@"; }
ok() { echo "OK    $1"; }; fallo() { echo "FALLO $1"; exit 1; }
Q -f pruebas/core/shim_supabase.sql >/dev/null 2>&1; Q -c "create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb)" >/dev/null
for f in $(ls $M | grep -E '^C[0-9]{2}_' | sed 's/\.sql$//'); do Q -f $M/$f.sql >/dev/null 2>$D/err.txt || { head -3 $D/err.txt; fallo "no carga $f"; }; done
Q -f supabase/auto/pisos_pi00_base.sql >/dev/null 2>&1 || fallo "no carga PI00"
Q -f supabase/auto/pisos_pi01_fel_pruebas.sql >/dev/null 2>&1 || fallo "no carga PI01"
Q -f supabase/auto/felstg_s01_fel_pruebas.sql >/dev/null 2>&1 || fallo "no carga S01"
Q -f pruebas/core/ayudantes.sql >/dev/null
Q -f supabase/auto/core_w01_whatsapp_monitor.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "W01 no carga"; }
Q -f supabase/auto/core_w01_whatsapp_monitor.sql >/dev/null 2>$D/err.txt || { grep -v NOTICE $D/err.txt | head -4; fallo "W01 no es idempotente"; }
for r in anon authenticated; do
  [ "$(Q -At -c "select has_schema_privilege('$r','wamon','usage')")" = f ] || fallo "$r usa el esquema wamon"
  [ "$(Q -At -c "select has_table_privilege('$r','wamon.estados','select')")" = f ] || fallo "$r lee wamon.estados"
done
[ "$(Q -At -c "select has_function_privilege('anon','api.wa_monitor_permitido()','execute')")" = f ] || fallo "anon ejecuta wa_monitor_permitido"
Q -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','plat@t.co'),('00000000-0000-0000-0000-0000000000b1','otro@t.co'); insert into core.plataforma_admins (user_id, nivel) values ('00000000-0000-0000-0000-0000000000a1','maestro')" >/dev/null
[ "$(Q -At -c "begin; select t.como('plat@t.co'); select api.wa_monitor_permitido(); rollback;" | tail -1)" = t ] || fallo "el creador no pasa"
if Q -c "begin; select t.como('otro@t.co'); select api.wa_monitor_permitido(); rollback;" >/dev/null 2>$D/err.txt; then fallo "otro usuario pasó"; fi
grep -q WA_MONITOR_SOLO_CREADOR $D/err.txt || fallo "mensaje inesperado para otro usuario"
ok "W01 carga, es idempotente, wamon cerrado a anon/authenticated y solo el creador pasa api.wa_monitor_permitido"
cd pruebas/whatsapp && WAMON_PG="postgres://postgres@127.0.0.1:$PORT/r" "$DENO" test -A wa_monitor_test.ts
