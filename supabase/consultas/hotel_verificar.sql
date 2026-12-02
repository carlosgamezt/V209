select jsonb_build_object(
  'esquema_hot', exists (select 1 from pg_namespace where nspname = 'hot'),
  'tablas', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r'),
  'tablas_sin_rls', (select coalesce(jsonb_agg(c.relname), '[]'::jsonb) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r' and not c.relrowsecurity and c.relname not like 'respaldo%'),
  'politicas', (select count(*) from pg_policies where schemaname = 'hot'),
  'funciones', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot'),
  'funciones_definer', (select coalesce(jsonb_agg(p.proname), '[]'::jsonb) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef),
  'anon_en_tablas', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid)),
  'anon_ejecuta_funciones', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and has_function_privilege('anon', p.oid, 'execute')),
  'anon_usa_esquema', case when exists (select 1 from pg_namespace where nspname = 'hot') then has_schema_privilege('anon', 'hot', 'usage') end,
  'modulo_registrado', exists (select 1 from core.modulos where codigo = 'hotel'),
  'empresas_con_hotel_activo', (select count(*) from core.empresa_modulos where modulo = 'hotel' and estado = 'activo')
) as hotel_verificar;
