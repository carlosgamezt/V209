#!/usr/bin/env bash
# Prueba I1 (integridad de planes por rol) sobre la réplica con las POLÍTICAS REALES de pa_docs. Nunca toca producción.
set -euo pipefail
cd "$(dirname "$0")/../.."
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)}; D=/tmp/eg-int-pg-$$; PORT=$((57900 + RANDOM % 300)); R=pruebas/egress/rls_real; P=supabase/propuestas/egress; I=supabase/propuestas/integridad
id pgtest >/dev/null 2>&1 || useradd -m pgtest
su pgtest -s /bin/bash -c "mkdir -p '$D' && '$PGBIN/initdb' -D '$D' -A trust -U postgres >/dev/null && '$PGBIN/pg_ctl' -D '$D' -o '-p $PORT -k /tmp -c listen_addresses=' -w -l '$D/log' start >/dev/null"
trap 'su pgtest -s /bin/bash -c "'"$PGBIN"'/pg_ctl -D '"$D"' -m immediate stop >/dev/null" || true; rm -rf "$D"' EXIT
"$PGBIN/psql" -h /tmp -p $PORT -U postgres -d postgres -q -X -c "create database nexa"
Q() { "$PGBIN/psql" -h /tmp -p $PORT -U postgres -d nexa -v ON_ERROR_STOP=1 -q -X "$@"; }
Q -f $R/01_esquema_y_ayudantes.sql; Q -f $R/02_politicas_reales_pa_docs.sql; Q -f $R/03_datos.sql >/dev/null 2>&1
Q -c "create role service_role nologin bypassrls; grant all on public.pa_docs to service_role"
Q -c "create table public.pa_descargas (id bigint generated always as identity primary key, plan_id text, user_id text, user_name text, role text, manual boolean default false, created_at timestamptz default now())"; Q -f $P/E0_respaldo.sql >/dev/null 2>&1; Q -f $P/E1a_vista_ligera.sql >/dev/null 2>&1; Q -f $P/E1_miniaturas_y_listados.sql >/dev/null 2>&1; Q -f $P/E3_guardado_parcial.sql >/dev/null; echo "OK    réplica con políticas reales + E0, E1a, E1 y E3 (como producción)"
Q -At -c "select public.zz_matriz('pre')" >/dev/null
Q -f $I/I1_integridad_planes.sql 2>/dev/null; Q -f $I/I1_integridad_planes.sql 2>/dev/null; echo "OK    I1 aplicada dos veces (idempotente)"
Q -At -c "select public.zz_matriz('post')" >/dev/null
Q -At -c "select count(*) from public.zz_res a join public.zz_res b using (u, plan) where a.fase='pre' and b.fase='post' and a.filas is distinct from b.filas" | grep -qx 0 && echo "OK    matriz de escritura idéntica antes y después en modo registro (12 usuarios × 12 planes)"
Q <<'SQL' 2>&1 | grep -E "NOTICE:  OK|ERROR" | sed 's/^.*NOTICE:  //'
create function pg_temp.como(u text) returns void language plpgsql as $$ declare x text; begin select uid::text into x from public.zz_u where zz_u.u = como.u; perform set_config('request.jwt.claim.sub', x, true); execute 'set local role authenticated'; end $$;
do $$ declare n int; ok boolean; d jsonb; begin
  -- 1. flujo normal de la sucursal: foto + Enviada + quitar eficacia (reenvío tras corrección)
  update public.pa_docs set data = jsonb_set(jsonb_set(data, '{acts,0,st}', '"Rechazada"'), '{acts,0,eff}', '"Malo"') where col='plans' and id='PA-111';
  perform pg_temp.como('suc11');
  update public.pa_docs set data = jsonb_set(jsonb_set(data, '{acts,0,st}', '"Enviada"'), '{acts,0,dr}', 'null') #- '{acts,0,eff}' where col='plans' and id='PA-111';
  get diagnostics n = row_count; reset role; assert n = 1, 'la sucursal debe poder enviar';
  assert (select count(*) from public.pa_integridad) = 0, 'el flujo normal no debe anotarse';
  raise notice 'OK sucursal envía evidencia (y reenvía tras corrección) sin anotaciones';
  -- 2. guardado parcial (E3) de la sucursal: sigue funcionando
  perform pg_temp.como('suc11'); perform public.pa_docs_patch('plans', 'PA-111', '[{"path":["acts","1","st"],"value":"Enviada"},{"path":["acts","1","obs"],"value":""}]'); reset role;
  assert (select count(*) from public.pa_integridad) = 0; raise notice 'OK guardado parcial (E3) de la sucursal sin anotaciones';
  -- 3. modo registro: la sucursal se aprueba → se permite pero se anota
  perform pg_temp.como('suc11');
  update public.pa_docs set data = jsonb_set(jsonb_set(jsonb_set(data, '{acts,2,st}', '"Aprobada"'), '{acts,2,eff}', '"Eficiente"'), '{status}', '"Completado"') where col='plans' and id='PA-111';
  reset role;
  assert (select data #>> '{acts,2,st}' from public.pa_docs where col='plans' and id='PA-111') = 'Aprobada', 'registro no bloquea';
  assert (select cardinality(motivos) from public.pa_integridad order by id desc limit 1) = 3, 'debe anotar estado, eficacia y Completado';
  raise notice 'OK modo registro: autoaprobación permitida y anotada (%)', (select array_to_string(motivos, ' | ') from public.pa_integridad order by id desc limit 1);
  -- 4. modo obligar: rechazada
  update public.pa_integridad_cfg set modo = 'obligar';
  perform pg_temp.como('suc11'); ok := false;
  begin update public.pa_docs set data = jsonb_set(data, '{acts,3,st}', '"Aprobada"') where col='plans' and id='PA-111'; exception when insufficient_privilege then ok := true; end;
  reset role; assert ok, 'obligar debe rechazar'; assert (select data #>> '{acts,3,st}' from public.pa_docs where col='plans' and id='PA-111') = 'Enviada';
  perform pg_temp.como('suc11'); ok := false;
  begin update public.pa_docs set data = jsonb_set(data, '{deadline}', '"2099-01-01"') where col='plans' and id='PA-111'; exception when insufficient_privilege then ok := true; end;
  reset role; assert ok, 'obligar debe rechazar cambio de fecha límite';
  raise notice 'OK modo obligar: autoaprobación y cambio de fecha límite rechazados';
  -- 5. en obligar la sucursal sigue enviando fotos
  perform pg_temp.como('suc11'); update public.pa_docs set data = jsonb_set(data, '{acts,3,ev,k}', '"nueva"') where col='plans' and id='PA-111'; get diagnostics n = row_count; reset role;
  assert n = 1; raise notice 'OK modo obligar: la sucursal sigue subiendo fotos';
  -- 6. supervisor aprueba con revisor falso → el servidor sella su usuario
  perform pg_temp.como('sup1');
  update public.pa_docs set data = jsonb_set(jsonb_set(data, '{acts,3,st}', '"Aprobada"'), '{acts,3,rv}', '{"n":"Otro","id":"admin","t":1,"ok":true}') where col='plans' and id='PA-111';
  get diagnostics n = row_count; reset role; assert n = 1, 'el supervisor aprueba';
  select data -> 'acts' -> 3 -> 'rv' into d from public.pa_docs where col='plans' and id='PA-111';
  assert d ->> 'id' = 'sup1' and (d ->> 't')::bigint > 1700000000000, 'revisor sellado por el servidor: ' || d::text;
  raise notice 'OK modo obligar: el supervisor aprueba y el servidor sella revisor y hora (%)', d ->> 'id';
  -- 7. apagado: nada
  update public.pa_integridad_cfg set modo = 'apagado'; n := (select count(*) from public.pa_integridad);
  perform pg_temp.como('suc11'); update public.pa_docs set data = jsonb_set(data, '{acts,0,st}', '"Aprobada"') where col='plans' and id='PA-111'; reset role;
  assert (select count(*) from public.pa_integridad) = n; raise notice 'OK interruptor apagado: sin efecto';
  -- 8. sin acceso a la bitácora ni a la configuración para usuarios
  perform pg_temp.como('admin'); ok := false; begin perform count(*) from public.pa_integridad; exception when insufficient_privilege then ok := true; end; reset role; assert ok;
  perform pg_temp.como('suc11'); ok := false; begin update public.pa_integridad_cfg set modo = 'apagado'; exception when insufficient_privilege then ok := true; end; reset role; assert ok;
  raise notice 'OK bitácora y configuración inaccesibles para usuarios (ni el administrador por API)';
end $$;
SQL
Q -c "update public.pa_integridad_cfg set modo='registro'" >/dev/null && Q -f supabase/auto/pa_integridad_obligar.sql >/dev/null && Q -f supabase/auto/pa_integridad_obligar.sql >/dev/null && Q -At -c "select modo from public.pa_integridad_cfg" | grep -qx obligar && Q -At -f supabase/consultas/integridad_modo.sql | grep -q '^obligar|' && echo "OK    supabase/auto/pa_integridad_obligar.sql pasa de registro a obligar (idempotente) y la consulta lo muestra"
Q -f supabase/propuestas/integridad/I1_reversion.sql && Q -At -c "select count(*) from pg_trigger where tgname='pa_integridad_planes'" | grep -qx 0 && echo "OK    reversión: disparador quitado, bitácora conservada ($(Q -At -c 'select count(*) from public.pa_integridad') anotaciones)"
echo "PRUEBAS I1 OK"
