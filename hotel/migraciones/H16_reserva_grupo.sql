-- NEXA HOTEL · H16 · reservación de grupo: una persona (el encargado, huesped_id) reserva varias habitaciones a la vez.
-- Cada habitación sigue siendo su propia reserva (misma regla de traslapes, capacidad y permisos); las une el código de grupo.
-- ocupante: nombre opcional de quien ocupa esa habitación (vacío = a nombre del encargado); ocupante_doc: su documento al hacer check-in.
-- Aditivo e idempotente: columnas opcionales, secuencia para el código G-0001 y función SECURITY INVOKER. No cambia políticas ni datos.
begin;
alter table hot.reservas add column if not exists grupo text;
alter table hot.reservas add column if not exists ocupante text;
alter table hot.reservas add column if not exists ocupante_doc text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'reservas_grupo_ck') then
    alter table hot.reservas add constraint reservas_grupo_ck check (grupo is null or grupo ~ '^G-[0-9]{4,10}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'reservas_ocupante_ck') then
    alter table hot.reservas add constraint reservas_ocupante_ck check (ocupante is null or length(btrim(ocupante)) between 1 and 120);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'reservas_ocupante_doc_ck') then
    alter table hot.reservas add constraint reservas_ocupante_doc_ck check (ocupante_doc is null or length(ocupante_doc) <= 60);
  end if;
end $c$;
create index if not exists reservas_grupo_idx on hot.reservas (empresa_id, grupo) where grupo is not null;
create sequence if not exists hot.grupos_seq;
create or replace function hot.nuevo_grupo() returns text language sql volatile security invoker set search_path = '' as $$
  select 'G-' || lpad(nextval('hot.grupos_seq')::text, 4, '0')
$$;
revoke all on sequence hot.grupos_seq from public, anon;
grant usage on sequence hot.grupos_seq to authenticated;
revoke all on function hot.nuevo_grupo() from public, anon;
grant execute on function hot.nuevo_grupo() to authenticated;
grant update (ocupante, ocupante_doc) on hot.reservas to authenticated;
commit;
