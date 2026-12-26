-- Solo lectura: tamaño de la comprobación de C2 (cuántos perfiles, planes, metadatos y combinaciones región/sucursal/tipo/estado) y políticas de pa_docs.
select json_build_object(
  'perfiles', (select count(*) from public.pa_profiles where auth_id is not null),
  'planes', (select count(*) from public.pa_docs where col = 'plans'),
  'meta', (select count(*) from public.pa_docs where col = 'meta'),
  'docs', (select count(*) from public.pa_docs),
  'combos_rbt', (select count(*) from (select distinct data ->> 'region', data ->> 'branch', data ->> 'type' from public.pa_docs where col = 'plans') x),
  'combos_rbts', (select count(*) from (select distinct data ->> 'region', data ->> 'branch', data ->> 'type', data ->> 'status' from public.pa_docs where col = 'plans') x),
  'politicas', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'pa_docs'),
  'politicas_envueltas', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'pa_docs' and coalesce(qual, '') || coalesce(with_check, '') ~* 'SELECT (public\.)?pa_role\(\) AS pa_role'),
  'disparadores_pa_docs', (select count(*) from pg_trigger where tgrelid = 'public.pa_docs'::regclass and not tgisinternal),
  'badge_estado', (select json_build_object('corrida', corrida) from public.nexa_badge_estado where id = 1)
) as c2_tamano;
