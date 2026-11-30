-- Prueba de M-Z7: nexa_app puede LEER fel_tipos_dte y NADA más sobre esa tabla; la política es solo de lectura y solo para nexa_app; el catálogo no tiene datos de empresa.
\set ON_ERROR_STOP on
do $$
declare n_pol int; n_cols int;
begin
  if not has_table_privilege('nexa_app', 'public.fel_tipos_dte', 'select') then raise exception 'M-Z7: nexa_app no puede leer fel_tipos_dte'; end if;
  if has_table_privilege('nexa_app', 'public.fel_tipos_dte', 'insert') or has_table_privilege('nexa_app', 'public.fel_tipos_dte', 'update') or has_table_privilege('nexa_app', 'public.fel_tipos_dte', 'delete') then raise exception 'M-Z7: nexa_app tiene más que SELECT sobre fel_tipos_dte'; end if;
  select count(*) into n_pol from pg_policies where schemaname = 'public' and tablename = 'fel_tipos_dte' and policyname = 'fel_tipos_dte_nexa_app' and cmd = 'SELECT' and roles = '{nexa_app}';
  if n_pol <> 1 then raise exception 'M-Z7: la política de lectura para nexa_app no es exactamente una de SELECT'; end if;
  select count(*) into n_cols from information_schema.columns where table_schema = 'public' and table_name = 'fel_tipos_dte' and column_name in ('empresa_id', 'user_id');
  if n_cols <> 0 then raise exception 'M-Z7: fel_tipos_dte tiene columnas de empresa o persona: la política abierta no sería válida'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.fel_tipos_dte'::regclass) then raise exception 'M-Z7: RLS de fel_tipos_dte quedó desactivada'; end if;
  raise notice 'PRUEBAS DE M-Z7 OK: nexa_app lee el catálogo de tipos (solo SELECT, política propia, RLS activa, sin datos de empresa)';
end $$;
