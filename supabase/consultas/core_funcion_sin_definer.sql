-- Solo lectura: funciones de core/api/core_sys/core_rls sin SECURITY DEFINER o sin search_path (comprobación de CORE).
select n.nspname, p.proname, p.prosecdef, p.proconfig, p.oid::regprocedure::text as firma
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('core', 'api', 'core_sys', 'core_rls') and p.prokind = 'f'
  and (not p.prosecdef or p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'));
