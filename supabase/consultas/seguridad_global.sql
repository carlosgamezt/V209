-- Auditoria global de seguridad (solo lectura, solo nombres de objetos y conteos; sin datos de personas ni valores).
with esq as (
  select nspname from pg_namespace
  where nspname not in ('pg_catalog','information_schema','pg_toast','auth','storage','realtime','supabase_functions','extensions','graphql','graphql_public','vault','pgsodium','pgsodium_masks','net','cron','supabase_migrations','pgbouncer','_realtime','_analytics','pg_temp_1','pg_toast_temp_1')
    and nspname not like 'pg_temp%' and nspname not like 'pg_toast_temp%'
), tablas as (
  select n.nspname esquema, c.relname tabla, c.relrowsecurity rls, c.relforcerowsecurity forzada,
         has_table_privilege('anon', c.oid, 'SELECT') anon_lee,
         has_table_privilege('authenticated', c.oid, 'SELECT') auth_lee
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r','p') and n.nspname in (select nspname from esq)
), funcs as (
  select n.nspname esquema, p.proname nombre, p.prosecdef definer,
         has_function_privilege('anon', p.oid, 'EXECUTE') anon_ejecuta,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_ejecuta,
         coalesce(array_to_string(p.proconfig, ','), '') ~ 'search_path' fija_ruta
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in (select nspname from esq) and p.prokind = 'f'
)
select json_build_object(
  'esquemas', (select json_agg(nspname order by nspname) from esq),
  'tablas_total', (select count(*) from tablas),
  'tablas_sin_rls', (select coalesce(json_agg(esquema||'.'||tabla order by 1), '[]') from tablas where not rls),
  'tablas_sin_rls_con_lectura_authenticated', (select coalesce(json_agg(esquema||'.'||tabla order by 1), '[]') from tablas where not rls and auth_lee),
  'tablas_con_lectura_anon', (select coalesce(json_agg(esquema||'.'||tabla order by 1), '[]') from tablas where anon_lee),
  'politicas_total', (select count(*) from pg_policies where schemaname in (select nspname from esq)),
  'politicas_abiertas_true', (select coalesce(json_agg(schemaname||'.'||tablename||':'||policyname||':'||cmd), '[]') from pg_policies
       where schemaname in (select nspname from esq) and (trim(coalesce(qual,'')) = 'true' or trim(coalesce(with_check,'')) = 'true')),
  'politicas_para_anon_o_public', (select coalesce(json_agg(schemaname||'.'||tablename||':'||policyname||':'||cmd), '[]') from pg_policies
       where schemaname in (select nspname from esq) and (roles && array['anon','public']::name[])),
  'funciones_definer_total', (select count(*) from funcs where definer),
  'funciones_definer_sin_search_path', (select coalesce(json_agg(esquema||'.'||nombre order by 1), '[]') from funcs where definer and not fija_ruta),
  'funciones_definer_ejecutables_por_anon', (select coalesce(json_agg(esquema||'.'||nombre order by 1), '[]') from funcs where definer and anon_ejecuta),
  'funciones_ejecutables_por_anon_total', (select count(*) from funcs where anon_ejecuta),
  'buckets_publicos', (select coalesce(json_agg(name), '[]') from storage.buckets where public),
  'buckets_total', (select count(*) from storage.buckets),
  'usuarios_auth_total', (select count(*) from auth.users),
  'usuarios_con_segundo_factor', (select count(distinct user_id) from auth.mfa_factors where status = 'verified'),
  'usuarios_sin_entrar_90_dias', (select count(*) from auth.users where last_sign_in_at < now() - interval '90 days' or last_sign_in_at is null),
  'conexiones_activas', (select count(*) from pg_stat_activity),
  'conexiones_max', (select setting::int from pg_settings where name = 'max_connections'),
  'tamano_base_mb', (select round(pg_database_size(current_database()) / 1048576.0)),
  'tablas_mas_grandes_mb', (select json_agg(x) from (select n.nspname||'.'||c.relname t, round(pg_total_relation_size(c.oid)/1048576.0,1) mb
       from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' order by pg_total_relation_size(c.oid) desc limit 6) x),
  'publicacion_realtime', (select coalesce(json_agg(schemaname||'.'||tablename), '[]') from pg_publication_tables where pubname = 'supabase_realtime')
) as seguridad_global;
