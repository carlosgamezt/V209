-- Prueba de M-Z10: la función de la Data API existe, la ejecuta solo `authenticated` (no PUBLIC ni anon) y no recibe actor, empresa ni sesión (la identidad sale del JWT).
\set ON_ERROR_STOP on
do $$ declare f text := 'api.documento_guardar_solicitud(uuid,text,uuid,date,text,jsonb,numeric,numeric,numeric,jsonb,text,text,text)'; begin
  assert to_regprocedure(f) is not null, 'falta api.documento_guardar_solicitud';
  assert not has_function_privilege('public', f, 'execute'), 'PUBLIC no ejecuta';
  if exists (select 1 from pg_roles where rolname = 'anon') then assert not has_function_privilege('anon', f, 'execute'), 'anon no ejecuta'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then assert has_function_privilege('authenticated', f, 'execute'), 'authenticated ejecuta'; end if;
  assert (select prosecdef from pg_proc where oid = to_regprocedure(f)), 'SECURITY DEFINER';
  assert (select array_to_string(proconfig, ',') like '%search_path=%' from pg_proc where oid = to_regprocedure(f)), 'search_path fijo';
  assert (select pg_get_function_arguments(oid) not like '%p_actor%' and pg_get_function_arguments(oid) not like '%p_empresa%' and pg_get_function_arguments(oid) not like '%p_sesion%' from pg_proc where oid = to_regprocedure(f)), 'no recibe actor, empresa ni sesión';
end $$;
select 'PRUEBAS DE M-Z10 OK' as resultado;
