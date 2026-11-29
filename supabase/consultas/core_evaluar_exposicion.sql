-- NEXA CORE · evaluación de «Automatically expose new tables» (solo lectura; nombres de objetos y conteos, sin datos).
-- ¿Qué depende hoy de los permisos por defecto? Los objetos existentes conservan sus permisos al desactivar la opción: solo cambian los NUEVOS.
select jsonb_pretty(jsonb_build_object(
 'tablas_public', (select jsonb_agg(jsonb_build_object('tabla', c.relname, 'rls', c.relrowsecurity,
     'anon', (select string_agg(distinct a.privilege_type, ',') from aclexplode(c.relacl) a where a.grantee = (select oid from pg_roles where rolname = 'anon')),
     'authenticated', (select string_agg(distinct a.privilege_type, ',') from aclexplode(c.relacl) a where a.grantee = (select oid from pg_roles where rolname = 'authenticated')),
     'politicas', (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)) order by c.relname)
   from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p')),
 'tablas_expuestas_sin_rls', (select coalesce(jsonb_agg(c.relname order by c.relname), '[]'::jsonb) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'))),
 'vistas_public', (select coalesce(jsonb_agg(jsonb_build_object('vista', c.relname, 'security_invoker', coalesce((select option_value from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'), 'false'), 'anon_lee', has_table_privilege('anon', c.oid, 'select')) order by c.relname), '[]'::jsonb)
   from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('v', 'm')),
 'funciones_public_ejecutables_por_anon', (select coalesce(jsonb_agg(p.proname order by p.proname), '[]'::jsonb) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')),
 'funciones_public_total', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'),
 'privilegios_por_defecto_en_public', (select coalesce(jsonb_agg(jsonb_build_object('rol', pg_get_userbyid(d.defaclrole), 'tipo', d.defaclobjtype::text, 'acl', d.defaclacl::text)), '[]'::jsonb) from pg_default_acl d where d.defaclnamespace = (select oid from pg_namespace where nspname = 'public'))
)) as core_evaluar_exposicion;
