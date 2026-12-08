-- Prueba de M-Z25: `authenticated` tiene USAGE del esquema de datos; ninguna tabla queda abierta a anon por esto.
\set ON_ERROR_STOP on
do $$ begin
  if not has_schema_privilege('authenticated', 'public', 'USAGE') then raise exception 'FALLO: authenticated sin USAGE del esquema de datos'; end if;
  if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') and has_table_privilege('anon', c.oid, 'SELECT')) then
    raise exception 'FALLO: hay tablas legibles por anon en el esquema de datos'; end if;
  raise notice 'PRUEBAS DE M-Z25 OK';
end $$;
