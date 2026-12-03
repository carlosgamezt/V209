-- Prueba de M-Z17: nexa_app lee la lista de tipos certificables en TEST (incluye NCRE con la migración 31) y nada más cambia; authenticated y anon siguen sin acceso.
\set ON_ERROR_STOP on
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    assert has_function_privilege('nexa_app', 'public.fel_tipos_certificacion_test()', 'execute'), 'nexa_app lee los tipos certificables en TEST';
  end if;
  assert not has_function_privilege('authenticated', 'public.fel_tipos_certificacion_test()', 'execute') and not has_function_privilege('anon', 'public.fel_tipos_certificacion_test()', 'execute'), 'authenticated y anon siguen sin acceso';
  assert 'NCRE' = any (public.fel_tipos_certificacion_test()) and 'FACT' = any (public.fel_tipos_certificacion_test()), 'la lista trae FACT y NCRE';
end $$;
begin;
do $$ begin if exists (select 1 from pg_roles where rolname = 'nexa_app') then execute 'set local role nexa_app'; end if; end $$;
select case when 'NCRE' = any (public.fel_tipos_certificacion_test()) then 'PRUEBAS DE M-Z17 OK' end as resultado;
rollback;
