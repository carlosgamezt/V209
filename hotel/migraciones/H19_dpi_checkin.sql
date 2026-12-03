-- NEXA HOTEL · H19 · interruptor por hotel: pedir el DPI o pasaporte del huésped en el check-in (apagado por omisión).
-- Aditivo e idempotente: columna con valor por omisión y permiso de editarla (la misma política de hot.politicas decide quién). No cambia políticas ni datos. Decisión de Carlos 2026-12-03.
begin;
alter table hot.politicas add column if not exists pedir_dpi_checkin boolean not null default false;
grant update (pedir_dpi_checkin) on hot.politicas to authenticated;
commit;
