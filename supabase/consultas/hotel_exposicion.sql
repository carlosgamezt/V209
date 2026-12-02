select jsonb_build_object(
  'authenticator', (select coalesce(to_jsonb(rolconfig), '[]'::jsonb) from pg_roles where rolname = 'authenticator'),
  'hot_en_esquemas_expuestos', exists (select 1 from pg_roles r, unnest(r.rolconfig) c where r.rolname = 'authenticator' and c like 'pgrst.db_schemas=%' and c ~ '(=|,|\s)hot(,|\s|$)')
) as hotel_exposicion;
