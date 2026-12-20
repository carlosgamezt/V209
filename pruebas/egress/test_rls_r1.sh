#!/usr/bin/env bash
# R1: las políticas reales de pa_docs con los ayudantes evaluados una vez por consulta.
# Comprueba sobre la réplica: lectura y escritura idénticas para los 12 perfiles, reversión exacta, idempotencia,
# y mide llamadas a pa_role() y tiempo del listado incremental con 3 000 planes.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/eg-r1-pg-$$; PORT=$((57900 + RANDOM % 300)); R=pruebas/egress/rls_real; P=supabase/propuestas/egress
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses= -c track_functions=all' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X "$@"; }
Q -f $R/01_esquema_y_ayudantes.sql; Q -f $R/02_politicas_reales_pa_docs.sql; Q -f $R/03_datos.sql >/dev/null 2>&1
Q <<'SQL'
create table public.zz_lect (fase text, u text, filas text[], primary key (fase, u));
create function public.zz_lectura(f text) returns void language plpgsql as $$ declare u record; a text[]; begin
  for u in select * from public.zz_u loop
    execute 'set local role authenticated'; perform set_config('request.jwt.claim.sub', u.uid::text, true);
    select coalesce(array_agg(col || '|' || id order by col, id), '{}') into a from public.pa_docs;
    execute 'reset role'; insert into public.zz_lect values (f, u.u, a);
  end loop; end $$;
create table public.zz_pol as select policyname, qual, with_check from pg_policies where tablename = 'pa_docs';
SQL
Q -c "select public.zz_lectura('pre'); select public.zz_matriz('pre')"
Q -f $P/R1_rls_una_vez_por_consulta.sql 2>&1 | grep -q "R1 OK" && echo "OK    R1 aplicada sobre las políticas reales"
Q -At -c "select string_agg(coalesce(qual,'') || coalesce(with_check,''), '') from pg_policies where tablename = 'pa_docs'" > /tmp/r1_a_$$
Q -f $P/R1_rls_una_vez_por_consulta.sql 2>&1 | grep -q "R1 OK"
Q -At -c "select string_agg(coalesce(qual,'') || coalesce(with_check,''), '') from pg_policies where tablename = 'pa_docs'" > /tmp/r1_b_$$
cmp -s /tmp/r1_a_$$ /tmp/r1_b_$$ && echo "OK    R1 aplicada por segunda vez sin cambios (idempotente)" || { echo "FALLO: la segunda aplicación cambió las políticas"; exit 1; }; rm -f /tmp/r1_[ab]_$$
Q -At -c "select count(*) from pg_policies where tablename = 'pa_docs' and coalesce(qual,'') || coalesce(with_check,'') ~* 'SELECT (public\.)?pa_role\(\) AS pa_role'" | xargs -I{} echo "OK    {} de 8 políticas evalúan pa_role() una vez por consulta"
Q -c "select public.zz_lectura('post'); select public.zz_matriz('post')"
Q <<'SQL' 2>&1 | grep -E "NOTICE|ERROR" | sed 's/^.*NOTICE:  //'
do $$ declare d int; l int; begin
  select count(*) into d from public.zz_res a join public.zz_res b using (u, plan) where a.fase = 'pre' and b.fase = 'post' and a.filas is distinct from b.filas;
  assert (select count(*) from public.zz_res where fase = 'post') = 144 and d = 0, 'escritura distinta en ' || d;
  select count(*) into l from public.zz_lect a join public.zz_lect b using (u) where a.fase = 'pre' and b.fase = 'post' and a.filas is distinct from b.filas;
  assert l = 0, 'lectura distinta en ' || l;
  raise notice 'OK    lectura idéntica (12 perfiles) y escritura idéntica (144 casos usuario × plan)'; end $$;
SQL
# Medición a escala: 3 000 planes ligeros más; listado incremental (col, id, updated_at) como lo pide la app
Q -c "insert into public.pa_docs (col, id, data) select 'plans', 'PX-' || g, jsonb_build_object('id', 'PX-' || g, 'region', (1 + g % 3)::text, 'branch', 'b' || (1 + g % 3) || (1 + g % 2), 'type', case when g % 4 = 0 then 'Inventarios' else 'Operaciones' end, 'status', 'En proceso', 'acts', '[]'::jsonb) from generate_series(1, 3000) g; analyze public.pa_docs"
medir() { Q -At <<SQL
select pg_stat_reset();
set role authenticated; select set_config('request.jwt.claim.sub', '$1', false);
select count(*) from (select col, id, updated_at from public.pa_docs order by col, id) x;
reset role; select pg_stat_force_next_flush();
set stats_fetch_consistency = none;
select coalesce((select calls from pg_stat_user_functions where funcname = 'pa_role'), 0);
SQL
}
tiempo() { Q -At -c "set role authenticated; select set_config('request.jwt.claim.sub', '$1', false); explain (analyze, format json) select col, id, updated_at from public.pa_docs order by col, id" | python3 -c "import json,sys; s=sys.stdin.read(); print(round(json.loads(s[s.index('['):])[0]['Execution Time'],1))"; }
SUP=00000000-0000-0000-0000-0000000000a5; SUC=00000000-0000-0000-0000-0000000000b1
d_sup=$(medir $SUP | tail -1); t_sup=$(tiempo $SUP); d_suc=$(medir $SUC | tail -1); t_suc=$(tiempo $SUC)
Q -f $P/R1_reversion.sql >/dev/null 2>&1
Q <<'SQL' 2>&1 | grep -E "NOTICE|ERROR" | sed 's/^.*NOTICE:  //'
do $$ begin assert (select count(*) from public.zz_pol o join pg_policies p using (policyname) where p.tablename = 'pa_docs' and o.qual is not distinct from p.qual and o.with_check is not distinct from p.with_check) = 8, 'reversión inexacta';
raise notice 'OK    reversión: las 8 políticas vuelven exactamente a su texto original'; end $$;
SQL
a_sup=$(medir $SUP | tail -1); ta_sup=$(tiempo $SUP); a_suc=$(medir $SUC | tail -1); ta_suc=$(tiempo $SUC)
echo "MEDICIÓN listado incremental, 3 012 planes (antes → con R1):"
echo "  supervisor: llamadas a pa_role() $a_sup → $d_sup; tiempo ${ta_sup} ms → ${t_sup} ms"
echo "  sucursal:   llamadas a pa_role() $a_suc → $d_suc; tiempo ${ta_suc} ms → ${t_suc} ms"
echo "PRUEBAS R1 OK"
