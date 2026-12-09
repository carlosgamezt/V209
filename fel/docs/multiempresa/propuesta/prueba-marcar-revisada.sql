-- Prueba de M-Z28: registro de revisiones SOLO INSERTAR y cerrado; funciones DEFINER acotadas; el ayudante deja de marcar las revisadas.
\set ON_ERROR_STOP on
do $$ declare f text; begin
  if to_regclass('public.revisiones_dudosas') is null then raise exception 'FALLO: falta revisiones_dudosas'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.revisiones_dudosas'::regclass) then raise exception 'FALLO: revisiones_dudosas sin RLS'; end if;
  if has_table_privilege('authenticated', 'public.revisiones_dudosas', 'SELECT') or has_table_privilege('authenticated', 'public.revisiones_dudosas', 'INSERT') or has_table_privilege('anon', 'public.revisiones_dudosas', 'SELECT') then raise exception 'FALLO: revisiones_dudosas abierta a la Data API'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.revisiones_dudosas'::regclass and tgname = 'revisiones_dudosas_solo_insertar' and not tgisinternal) then raise exception 'FALLO: falta el disparador de solo insertar'; end if;
  foreach f in array array['api.documento_revisado(uuid,text)', 'api.documento_revision(uuid)'] loop
    if to_regprocedure(f) is null then raise exception 'FALLO: falta %', f; end if;
    if not (select prosecdef from pg_proc where oid = to_regprocedure(f)) then raise exception 'FALLO: % debe ser DEFINER (tabla cerrada)', f; end if;
    if not exists (select 1 from pg_proc where oid = to_regprocedure(f) and array_to_string(proconfig, ',') like '%search_path=%') then raise exception 'FALLO: % sin search_path fijo', f; end if;
    if has_function_privilege('anon', f, 'EXECUTE') then raise exception 'FALLO: anon ejecuta %', f; end if;
    if not has_function_privilege('authenticated', f, 'EXECUTE') then raise exception 'FALLO: authenticated no ejecuta %', f; end if;
  end loop;
  if pg_get_functiondef('public.fel__revisar_digifact(uuid[])'::regprocedure) not like '%revisiones_dudosas%' then raise exception 'FALLO: el ayudante sigue marcando las revisadas'; end if;
  if pg_get_functiondef('api.documento_revisado(uuid,text)'::regprocedure) not like '%fiscal.certificar%' then raise exception 'FALLO: marcar revisada no exige fiscal.certificar'; end if;
end $$;
begin;
create or replace function pg_temp.como(p_uid text, p_sesion text) returns void language plpgsql as $f$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', 'aal1')::text, true); perform set_config('role', 'authenticated', true); end $f$;
insert into auth.sessions (id, user_id, aal) select '94000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'aal1' where not exists (select 1 from auth.sessions where id = '94000000-0000-0000-0000-0000000000c3');
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000c3');
do $$ declare ok boolean := false; begin
  begin perform api.documento_revisado('00000000-0000-4000-8000-00000000dead'::uuid, 'x'); exception when others then ok := true; end;
  if not ok then raise exception 'FALLO: se marcó revisada una factura inexistente o ajena'; end if;
  if api.documento_revision('00000000-0000-4000-8000-00000000dead'::uuid) is not null then raise exception 'FALLO: revisión de una factura inexistente'; end if;
end $$;
rollback;
select 'PRUEBAS DE M-Z28 OK' as resultado;
