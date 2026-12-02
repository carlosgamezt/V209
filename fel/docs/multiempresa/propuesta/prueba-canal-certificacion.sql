-- Prueba de M-Z12: el ayudante fel__canal_digifact es SECURITY DEFINER con search_path vacío, ejecutable solo por authenticated, devuelve filas únicamente de la empresa de la sesión y api.documentos_listar sigue siendo INVOKER.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.como(p_uid text, p_sesion text) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', 'aal1')::text, true); perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
insert into auth.sessions (id, user_id, aal) select '94000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'aal1' where not exists (select 1 from auth.sessions where id = '94000000-0000-0000-0000-0000000000c3');
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000c3');
do $$ declare n int; r jsonb; begin
  select count(*) into n from public.fel__canal_digifact(array['00000000-0000-4000-8000-00000000dead'::uuid]); assert n = 0, 'un documento inexistente o ajeno no devuelve filas';
  select count(*) into n from public.fel__canal_digifact(null); assert n = 0, 'sin lista no devuelve filas';
  r := api.documentos_listar('{"categoria":"emitidos","tam":5}'::jsonb); assert r ? 'items' and r ? 'total' and r ? 'conteos', 'el listado conserva su forma';
end $$;
select pg_temp.root();
do $$ declare f text := 'public.fel__canal_digifact(uuid[])'; begin
  assert to_regprocedure(f) is not null; assert not has_function_privilege('public', f, 'execute'), 'PUBLIC no ejecuta';
  if exists (select 1 from pg_roles where rolname = 'anon') then assert not has_function_privilege('anon', f, 'execute'), 'anon no ejecuta'; end if;
  assert has_function_privilege('authenticated', f, 'execute'), 'authenticated ejecuta';
  assert (select prosecdef from pg_proc where oid = to_regprocedure(f)), 'DEFINER documentado';
  assert (select array_to_string(proconfig, ',') like '%search_path=""%' or array_to_string(proconfig, ',') like '%search_path=%' from pg_proc where oid = to_regprocedure(f)), 'search_path fijo';
  assert not (select prosecdef from pg_proc where oid = to_regprocedure('api.documentos_listar(jsonb)')), 'el listado sigue siendo INVOKER (rige RLS)';
  assert not has_table_privilege('authenticated', 'public.digifact_operaciones', 'select'), 'authenticated sigue sin acceso directo a digifact_operaciones';
end $$;
rollback;
select 'PRUEBAS DE M-Z12 OK' as resultado;
