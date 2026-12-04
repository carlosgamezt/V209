-- Reversión de R00 (NEXA Mesa). NO borra datos: mueve todas las tablas de «res» al esquema res_respaldo_r00 (sin permisos para nadie de la app),
-- quita las funciones y el esquema res, y deja el módulo en el catálogo de CORE (para apagarlo por empresa se usa «Desactivar» en el panel maestro).
-- Si ya existe un respaldo anterior, se detiene sin tocar nada (renómbralo antes). Volver a aplicar R00 crea el esquema vacío; los datos se recuperan desde el respaldo.
begin;
do $$ begin
  if to_regnamespace('res') is null then raise notice 'R00_REVERSION: no hay esquema res; nada que hacer'; return; end if;
  if to_regnamespace('res_respaldo_r00') is not null then raise exception 'R00_REVERSION: ya existe res_respaldo_r00; renómbralo antes de revertir'; end if;
end $$;
do $$ declare t text; begin
  if to_regnamespace('res') is not null and exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    for t in select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'res' loop execute format('alter publication supabase_realtime drop table res.%I', t); end loop;
  end if;
end $$;
create schema if not exists res_respaldo_r00;
revoke all on schema res_respaldo_r00 from public, anon, authenticated;
do $$ declare r record; begin
  if to_regnamespace('res') is null then return; end if;
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'res' and c.relkind = 'r' loop
    execute format('alter table res.%I set schema res_respaldo_r00', r.relname);
  end loop;
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'res' loop execute format('drop function %s cascade', r.f); end loop;
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'res_respaldo_r00' and c.relkind = 'r' loop
    execute format('alter table res_respaldo_r00.%I disable row level security', r.relname);
    execute format('revoke all on res_respaldo_r00.%I from public, anon, authenticated', r.relname);
  end loop;
  drop schema res;
end $$;
commit;
