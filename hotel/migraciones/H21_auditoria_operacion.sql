-- NEXA HOTEL · H21 · mejoras de la auditoría de operación (8-dic-2026, «Haz los cambios» de Carlos).
-- 1) hot.reservas.origen admite además 'whatsapp', 'booking', 'expedia' y 'otro' (canal de la reserva; los valores existentes siguen válidos).
-- 2) hot.reservas.hora_llegada (hora estimada de llegada, opcional) y permiso de editarla.
-- 3) hot.cierres_dia: un cierre del día por hotel y fecha con su resumen fijo (no se cambia ni se borra).
--    Lo cierra quien opera caja (caja.operar) o gestiona el hotel; lo ven quienes ven reportes o caja. RLS nueva solo en la tabla nueva.
-- Aditiva e idempotente; no cambia políticas existentes ni borra datos. Reversión: hotel/migraciones/H21_reversion.sql.
begin;
do $o$ begin
  if exists (select 1 from pg_constraint where conrelid = 'hot.reservas'::regclass and conname = 'reservas_origen_check') then
    alter table hot.reservas drop constraint reservas_origen_check;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'hot.reservas'::regclass and conname = 'reservas_origen_ck') then
    alter table hot.reservas add constraint reservas_origen_ck check (origen in ('directa', 'telefono', 'correo', 'mostrador', 'whatsapp', 'booking', 'expedia', 'otro'));
  end if;
end $o$;
alter table hot.reservas add column if not exists hora_llegada time;
grant update (hora_llegada) on hot.reservas to authenticated;
create table if not exists hot.cierres_dia (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null, fecha date not null,
  resumen jsonb not null default '{}'::jsonb check (jsonb_typeof(resumen) = 'object' and length(resumen::text) <= 8000),
  notas text check (notas is null or length(notas) <= 500),
  cerrado_por uuid not null default auth.uid(), cerrado_en timestamptz not null default now(),
  unique (hotel_id, fecha),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
alter table hot.cierres_dia enable row level security;
do $p$ begin
  if not exists (select 1 from pg_policies where schemaname = 'hot' and tablename = 'cierres_dia' and policyname = 'cie_sel') then
    create policy cie_sel on hot.cierres_dia for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reportes.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.operar'))::uuid[]));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'hot' and tablename = 'cierres_dia' and policyname = 'cie_ins') then
    create policy cie_ins on hot.cierres_dia for insert to authenticated with check (cerrado_por = auth.uid() and (core_rls.puede(empresa_id, 'hotel', 'caja.operar') or core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar')));
  end if;
end $p$;
grant select, insert on hot.cierres_dia to authenticated;
create index if not exists cierres_dia_hotel_idx on hot.cierres_dia (hotel_id, fecha desc);
commit;
