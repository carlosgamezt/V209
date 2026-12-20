-- NEXA Mesa: estado del esquema res (solo lectura). Conteos y nombres, sin datos de clientes.
select jsonb_build_object(
  'esquema_res', exists (select 1 from pg_namespace where nspname = 'res'),
  'tablas', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'res' and c.relkind = 'r'),
  'tablas_sin_rls', (select coalesce(jsonb_agg(c.relname), '[]'::jsonb) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'res' and c.relkind = 'r' and not c.relrowsecurity),
  'politicas', (select count(*) from pg_policies where schemaname = 'res'),
  'funciones', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'res'),
  'funciones_definer', (select coalesce(jsonb_agg(p.proname), '[]'::jsonb) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'res' and p.prosecdef),
  'anon_en_tablas', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'res' and a.grantee in (0::oid, 'anon'::regrole::oid)),
  'anon_ejecuta_funciones', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'res' and has_function_privilege('anon', p.oid, 'execute')),
  'anon_usa_esquema', case when exists (select 1 from pg_namespace where nspname = 'res') then has_schema_privilege('anon', 'res', 'usage') end,
  'tablas_en_realtime', (select coalesce(jsonb_agg(tablename order by tablename), '[]'::jsonb) from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'res'),
  'modulo_registrado', exists (select 1 from core.modulos where codigo = 'restaurante'),
  'roles_del_modulo', (select count(*) from core.roles where modulo = 'restaurante' and empresa_id is null),
  'empresas_con_mesa_activo', (select count(*) from core.empresa_modulos where modulo = 'restaurante' and estado = 'activo')
) as restaurante_verificar;
