-- NEXA HOTEL · H10: el propietario y el administrador del hotel (permiso «habitaciones.gestionar») dan de alta módulos físicos de SUS hoteles. Dar de alta hoteles sigue siendo solo del creador (H07). Decisión de Carlos 2026-12-03.
-- Cambia solo la política de alta (insert) de hot.modulos; la llave (empresa_id, hotel_id) → hot.hoteles impide crear un módulo en un hotel de otra empresa.
-- Aditivo e idempotente. Reversión: hotel/migraciones/H10_reversion.sql (vuelve a la regla de H07; no borra datos).
begin;
drop policy if exists modulos_ins on hot.modulos;
create policy modulos_ins on hot.modulos for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
commit;
