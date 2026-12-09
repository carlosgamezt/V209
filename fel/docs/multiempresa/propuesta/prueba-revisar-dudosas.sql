-- Prueba de M-Z27: ayudante cerrado (definer, search_path vacío, solo authenticated) y el listado agrega «revisar».
\set ON_ERROR_STOP on
do $$ begin
  if to_regprocedure('public.fel__revisar_digifact(uuid[])') is null then raise exception 'FALLO: falta fel__revisar_digifact'; end if;
  if not (select prosecdef from pg_proc where oid = 'public.fel__revisar_digifact(uuid[])'::regprocedure) then raise exception 'FALLO: el ayudante debe ser SECURITY DEFINER (lee digifact_operaciones)'; end if;
  if not exists (select 1 from pg_proc where oid = 'public.fel__revisar_digifact(uuid[])'::regprocedure and array_to_string(proconfig, ',') like '%search_path=%') then raise exception 'FALLO: el ayudante debe fijar search_path vacío'; end if;
  if has_function_privilege('anon', 'public.fel__revisar_digifact(uuid[])', 'EXECUTE') then raise exception 'FALLO: anon puede ejecutar el ayudante'; end if;
  if not has_function_privilege('authenticated', 'public.fel__revisar_digifact(uuid[])', 'EXECUTE') then raise exception 'FALLO: authenticated no puede ejecutar el ayudante'; end if;
  if pg_get_functiondef('api.documentos_listar(jsonb)'::regprocedure) not like '%fel__revisar_digifact%' then raise exception 'FALLO: el listado no usa el ayudante'; end if;
  if (select prosecdef from pg_proc where oid = 'api.documentos_listar(jsonb)'::regprocedure) then raise exception 'FALLO: el listado debe seguir SECURITY INVOKER'; end if;
  if has_table_privilege('authenticated', 'public.digifact_operaciones', 'SELECT') then raise exception 'FALLO: digifact_operaciones quedó legible'; end if;
end $$;
begin;
create or replace function pg_temp.como(p_uid text, p_sesion text) returns void language plpgsql as $f$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', 'aal1')::text, true); perform set_config('role', 'authenticated', true); end $f$;
insert into auth.sessions (id, user_id, aal) select '94000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'aal1' where not exists (select 1 from auth.sessions where id = '94000000-0000-0000-0000-0000000000c3');
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000c3');
do $$ declare n int; r jsonb; begin
  select count(*) into n from public.fel__revisar_digifact(array['00000000-0000-4000-8000-00000000dead'::uuid]); if n <> 0 then raise exception 'FALLO: un documento inexistente o ajeno devuelve filas'; end if;
  select count(*) into n from public.fel__revisar_digifact(null); if n <> 0 then raise exception 'FALLO: sin lista devuelve filas'; end if;
  r := api.documentos_listar('{"categoria":"todos","tam":5}'::jsonb); if not (r ? 'items' and r ? 'total' and r ? 'conteos') then raise exception 'FALLO: el listado perdió su forma'; end if;
end $$;
rollback;
select 'PRUEBAS DE M-Z27 OK' as resultado;
