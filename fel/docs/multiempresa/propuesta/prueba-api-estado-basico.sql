-- Prueba de M-Z11: api.estado_basico() entrega SOLO establecimientos y parámetros (jamás clientes ni conceptos), idénticos a los de estado_catalogos, solo para `authenticated` y acotada a la empresa de la sesión.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.como(p_uid text, p_sesion text) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', 'aal1')::text, true); perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
insert into auth.sessions (id, user_id, aal) select '94000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'aal1' where not exists (select 1 from auth.sessions where id = '94000000-0000-0000-0000-0000000000c3');
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000c3');
do $$ declare b jsonb; c jsonb; begin
  b := api.estado_basico(); c := api.estado_catalogos();
  assert (select array_agg(k order by k) from jsonb_object_keys(b) k) = array['establecimientos', 'parametros'], 'solo establecimientos y parámetros: ' || (select string_agg(k, ',') from jsonb_object_keys(b) k);
  assert not (b ? 'clientes') and not (b ? 'conceptos'), 'sin catálogos de clientes ni productos';
  assert b -> 'establecimientos' = c -> 'establecimientos', 'mismos establecimientos que estado_catalogos (campos y orden)';
  assert b -> 'parametros' = c -> 'parametros', 'mismos parámetros que estado_catalogos';
end $$;
select pg_temp.root();
do $$ declare f text := 'api.estado_basico()'; begin
  assert to_regprocedure(f) is not null; assert not has_function_privilege('public', f, 'execute'), 'PUBLIC no ejecuta';
  if exists (select 1 from pg_roles where rolname = 'anon') then assert not has_function_privilege('anon', f, 'execute'), 'anon no ejecuta'; end if;
  assert has_function_privilege('authenticated', f, 'execute'), 'authenticated ejecuta';
  assert not (select prosecdef from pg_proc where oid = to_regprocedure(f)), 'SECURITY INVOKER (rige RLS)';
  assert (select array_to_string(proconfig, ',') like '%search_path=%' from pg_proc where oid = to_regprocedure(f)), 'search_path fijo';
end $$;
rollback;
select 'PRUEBAS DE M-Z11 OK' as resultado;
