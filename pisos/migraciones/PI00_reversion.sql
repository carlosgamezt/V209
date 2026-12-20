-- Reversión de PI00 (NEXA Pisos). NO borra datos: mueve todas las tablas de «pis» al esquema pis_respaldo_pi00 (sin permisos para nadie de la app),
-- quita las funciones y el esquema pis, y deja el módulo en el catálogo de CORE (para apagarlo por empresa se usa «Desactivar» en el panel maestro).
-- Si ya existe un respaldo anterior, se detiene sin tocar nada (renómbralo antes). Volver a aplicar PI00 crea el esquema vacío; los datos se recuperan desde el respaldo.
begin;
do $$ begin
  if to_regnamespace('pis') is null then raise notice 'PI00_REVERSION: no hay esquema pis; nada que hacer'; return; end if;
  if to_regnamespace('pis_respaldo_pi00') is not null then raise exception 'PI00_REVERSION: ya existe pis_respaldo_pi00; renómbralo antes de revertir'; end if;
end $$;
do $$ declare t text; begin
  if to_regnamespace('pis') is not null and exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    for t in select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'pis' loop execute format('alter publication supabase_realtime drop table pis.%I', t); end loop;
  end if;
end $$;
create schema if not exists pis_respaldo_pi00;
revoke all on schema pis_respaldo_pi00 from public, anon, authenticated;
do $$ declare r record; begin
  if to_regnamespace('pis') is null then return; end if;
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'pis' and c.relkind = 'r' loop
    execute format('alter table pis.%I set schema pis_respaldo_pi00', r.relname);
  end loop;
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'pis' loop execute format('drop function %s cascade', r.f); end loop;
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'pis_respaldo_pi00' and c.relkind = 'r' loop
    execute format('alter table pis_respaldo_pi00.%I disable row level security', r.relname);
    execute format('revoke all on pis_respaldo_pi00.%I from public, anon, authenticated', r.relname);
  end loop;
  drop schema pis;
end $$;
commit;
