-- Sondeo de SOLO LECTURA antes de montar NEXA FEL dentro de CORE (8-dic-2026): con qué rol corre la API de gestión, esquemas, roles y la Data API.
select jsonb_build_object(
  'usuario', current_user, 'sesion', session_user,
  'superusuario', (select rolsuper from pg_roles where rolname = current_user),
  'version', current_setting('server_version'),
  'esquemas', (select jsonb_agg(nspname order by nspname) from pg_namespace where nspname !~ '^(pg_|information_schema)'),
  'roles_fel', (select jsonb_agg(rolname) from pg_roles where rolname in ('nexa_app', 'nexa_sys')),
  'authenticator', (select rolconfig from pg_roles where rolname = 'authenticator'),
  'admins_plataforma_core', (select count(*) from core.plataforma_admins),
  'tablas_public', (select count(*) from pg_tables where schemaname = 'public'),
  'extensiones', (select jsonb_agg(extname || ':' || n.nspname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace),
  'tamano_bd_mb', (select pg_database_size(current_database()) / 1048576)
) as sondeo;
