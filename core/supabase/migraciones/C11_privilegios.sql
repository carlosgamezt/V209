-- NEXA CORE · C11 · privilegios mínimos (se reaplica tras cada migración): nada es ejecutable por public/anon; api y core_rls solo por authenticated; core_sys solo por core_worker; las tablas de core no son accesibles directamente.
begin;
do $p$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core', 'api', 'core_sys', 'core_rls') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('api', 'core_rls') loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'core_worker') then
    execute 'grant usage on schema core_sys to core_worker';
    for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core_sys' loop
      execute format('grant execute on function %s to core_worker', f.sig);
    end loop;
  end if;
end $p$;
revoke all on all tables in schema core from public, anon, authenticated;
revoke all on all sequences in schema core from public, anon, authenticated;
commit;
