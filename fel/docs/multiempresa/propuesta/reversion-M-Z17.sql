-- Reversión de M-Z17: retira la lectura de los tipos certificables en TEST a nexa_app y nexa_sys (la función sigue existiendo para service_role).
do $$ begin
  if to_regprocedure('public.fel_tipos_certificacion_test()') is null then return; end if;
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then execute 'revoke execute on function public.fel_tipos_certificacion_test() from nexa_app'; end if;
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then execute 'revoke execute on function public.fel_tipos_certificacion_test() from nexa_sys'; end if;
end $$;
