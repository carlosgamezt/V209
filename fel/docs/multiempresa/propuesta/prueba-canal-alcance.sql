-- Prueba de M-Z13: el ayudante conserva sus privilegios (solo authenticated, DEFINER con search_path fijo) y su definición exige permiso y alcance de documentos. La prueba funcional con personas reales es la fase «seguridad-canal».
\set ON_ERROR_STOP on
do $$ declare f text := 'public.fel__canal_digifact(uuid[])'; d text; begin
  assert to_regprocedure(f) is not null; d := pg_get_functiondef(to_regprocedure(f));
  assert d like '%fel__empresas_con_permiso(''borradores.ver'')%', 'exige el permiso de ver documentos'; assert d like '%fel__establecimientos_en_alcance%' and d like '%fel__establecimiento_por_usuario%', 'exige el alcance de establecimiento';
  assert not has_function_privilege('public', f, 'execute'), 'PUBLIC no ejecuta'; assert has_function_privilege('authenticated', f, 'execute');
  if exists (select 1 from pg_roles where rolname = 'anon') then assert not has_function_privilege('anon', f, 'execute'), 'anon no ejecuta'; end if;
  assert (select prosecdef from pg_proc where oid = to_regprocedure(f)); assert (select array_to_string(proconfig, ',') like '%search_path=%' from pg_proc where oid = to_regprocedure(f)), 'search_path fijo';
end $$;
select 'PRUEBAS DE M-Z13 OK' as resultado;
