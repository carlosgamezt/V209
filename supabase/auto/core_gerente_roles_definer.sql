-- core.gerente_roles_ok (core_accesos_gerente, 12-dic) quedó sin SECURITY DEFINER y la verificación de seguridad de CORE
-- (toda función de core/api/core_sys/core_rls con DEFINER + search_path) marca ok=false; eso detiene cualquier SQL nuevo que la exija.
-- La función es pura (solo revisa el jsonb recibido, no lee tablas) y nadie de fuera puede ejecutarla (revoke a public/anon/authenticated):
-- marcarla DEFINER no da acceso nuevo. Idempotente.
begin;
alter function core.gerente_roles_ok(jsonb) security definer;
revoke all on function core.gerente_roles_ok(jsonb) from public, anon, authenticated;
do $v$ begin
  if not (select prosecdef from pg_proc where oid = 'core.gerente_roles_ok(jsonb)'::regprocedure) then raise exception 'DESHECHO: no quedó DEFINER'; end if;
  if has_function_privilege('authenticated', 'core.gerente_roles_ok(jsonb)', 'execute') then raise exception 'DESHECHO: authenticated la puede ejecutar'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core', 'api', 'core_sys', 'core_rls') and p.prokind = 'f'
             and (not p.prosecdef or p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))) then
    raise exception 'DESHECHO: aún hay funciones de CORE sin DEFINER o search_path'; end if;
end $v$;
commit;
select 'verificacion_ok' as resultado;
