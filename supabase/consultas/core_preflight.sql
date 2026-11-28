-- NEXA CORE · comprobación PREVIA a la fase 0 (solo lectura; solo conteos, nombres de objetos y huellas; sin datos personales).
select jsonb_pretty(jsonb_build_object(
 'ahora', now(), 'version', version(), 'usuario_actual', current_user,
 'esquemas_en_conflicto', (select coalesce(jsonb_agg(nspname), '[]'::jsonb) from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls')),
 'objetos_en_esquema_api', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'api'),
 'funciones_en_esquema_api', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api'),
 'rol_core_worker_existe', exists (select 1 from pg_roles where rolname = 'core_worker'),
 'privilegios_del_rol_actual', jsonb_build_object(
    'rolsuper', (select rolsuper from pg_roles where rolname = current_user), 'rolcreaterole', (select rolcreaterole from pg_roles where rolname = current_user),
    'privilegios_en_base', (select coalesce(jsonb_agg(a.privilege_type), '[]'::jsonb) from pg_database d, aclexplode(d.datacl) a where d.datname = current_database() and a.grantee = (select oid from pg_roles where rolname = current_user)),
    'es_miembro_de_supabase_admin', pg_has_role(current_user, 'supabase_admin', 'member'),
    'dueno_de_auth_users', (select pg_get_userbyid(relowner) from pg_class where oid = 'auth.users'::regclass),
    'usage_en_auth', has_schema_privilege('auth', 'usage'), 'trigger_en_auth_users', has_table_privilege('auth.users', 'trigger')),
 'auth_sessions_columnas', (select jsonb_object_agg(attname, format_type(atttypid, atttypmod)) from pg_attribute where attrelid = 'auth.sessions'::regclass and attnum > 0 and not attisdropped),
 'auth_users_triggers', (select coalesce(jsonb_agg(tgname), '[]'::jsonb) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal),
 'auth_users', (select count(*) from auth.users),
 'pa_profiles', (select count(*) from public.pa_profiles),
 'pa_profiles_por_rol', (select coalesce(jsonb_object_agg(coalesce(role, '(vacío)'), n), '{}'::jsonb) from (select role, count(*) n from public.pa_profiles group by role) x),
 'pa_profiles_sin_usuario_auth', (select count(*) from public.pa_profiles p where not exists (select 1 from auth.users u where u.id = p.auth_id)),
 'usuarios_auth_sin_perfil_nexa', (select count(*) from auth.users u where not exists (select 1 from public.pa_profiles p where p.auth_id = u.id)),
 'pa_docs_por_col', (select coalesce(jsonb_object_agg(col, n), '{}'::jsonb) from (select col, count(*) n from public.pa_docs group by col) x),
 'tamano_base_mb', pg_database_size(current_database()) / 1048576,
 'politicas_pa_docs', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'pa_docs'),
 'huella_estructura_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q),
 'objetos_public', jsonb_build_object('tablas', (select count(*) from pg_tables where schemaname = 'public'), 'funciones', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'), 'politicas', (select count(*) from pg_policies where schemaname = 'public')),
 'privilegios_por_defecto', (select coalesce(jsonb_agg(jsonb_build_object('rol', pg_get_userbyid(defaclrole), 'esquema', coalesce((select nspname from pg_namespace where oid = defaclnamespace), '(todos)'), 'tipo', defaclobjtype::text, 'acl', defaclacl::text)), '[]'::jsonb) from pg_default_acl),
 'esquemas_expuestos_por_la_api', (select s.setconfig from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator' limit 1),
 'extensiones', (select jsonb_agg(extname order by extname) from pg_extension),
 'respaldos_en_la_base', (select coalesce(jsonb_agg(jsonb_build_object('tabla', tablename, 'tamano_kb', pg_total_relation_size(format('%I.%I', schemaname, tablename)::regclass) / 1024)), '[]'::jsonb) from pg_tables where tablename ~* '(respaldo|backup|bak)'),
 'wal_archivado', jsonb_build_object('archive_mode', current_setting('archive_mode'), 'archivados', (select archived_count from pg_stat_archiver), 'ultimo', (select last_archived_time from pg_stat_archiver)),
 'tareas_programadas', (select coalesce(jsonb_agg(jobname order by jobname), '[]'::jsonb) from cron.job),
 'limites', jsonb_build_object('statement_timeout', current_setting('statement_timeout'), 'lock_timeout', current_setting('lock_timeout'), 'max_connections', current_setting('max_connections'))
)) as core_preflight;
