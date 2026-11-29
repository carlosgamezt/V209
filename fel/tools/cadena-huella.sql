-- HUELLA ESTRUCTURAL de la base (solo lectura): una línea por objeto, ordenada. La usa tools/cadena-migraciones.sh para comprobar que revertir un paso deja EXACTAMENTE la estructura anterior (funciones con su definición y
-- privilegios, tablas con columnas y privilegios, políticas, disparadores, restricciones, índices, catálogo de permisos, roles de la aplicación). No incluye filas de datos salvo los catálogos de permisos.
\pset format unaligned
\pset tuples_only on
select l from (
  select 'F|' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')|' || md5(pg_get_functiondef(p.oid)) || '|' || coalesce(p.proacl::text, '') as l
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'api') and p.prokind in ('f', 'p')
  union all
  select 'T|' || n.nspname || '.' || c.relname || '|' || c.relkind::text || '|' || c.relrowsecurity::text || '|' || coalesce(c.relacl::text, '') || '|' ||
         md5(coalesce((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), ''), ',' order by a.attname) from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped), ''))
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'api') and c.relkind in ('r', 'v', 'm', 'p', 'S')
  union all
  select 'P|' || schemaname || '.' || tablename || '|' || policyname || '|' || permissive::text || '|' || array_to_string(roles, ',') || '|' || cmd || '|' || md5(coalesce(qual, '') || '~' || coalesce(with_check, '')) from pg_policies where schemaname in ('public', 'api')
  union all
  select 'G|' || tgrelid::regclass::text || '|' || tgname || '|' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text ~ '^(public|api)\.|^[a-z_]+$' and exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.oid = t.tgrelid and n.nspname in ('public', 'api'))
  union all
  select 'C|' || conrelid::regclass::text || '|' || conname || '|' || md5(pg_get_constraintdef(k.oid)) from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'api')
  union all
  select 'I|' || schemaname || '.' || indexname || '|' || md5(indexdef) from pg_indexes where schemaname in ('public', 'api')
  union all
  select 'K|permiso|' || codigo || '|' || md5(descripcion) from public.permisos_catalogo
  union all
  select 'K|rol_permiso|' || rol || '|' || permiso from public.rol_permisos
  union all
  select 'R|' || rolname from pg_roles where rolname in ('nexa_app', 'nexa_sys')
  union all
  select 'E|esquema|' || nspname from pg_namespace where nspname in ('api')
) x order by l;
