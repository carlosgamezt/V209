-- NEXA HOTEL · H25 · interruptor «Aviso de reservas simultáneas» por hotel (Carlos 2026-12-15, «dale entonces, públicalo»).
-- hot.politicas.aviso_simultaneo: encendido (por omisión) = mientras alguien tiene abierto el panel de una reserva, las demás pantallas ven en rosado
-- la habitación y noches que está reservando (Supabase Realtime Presence, sin leer ni escribir la base). Apagado = no se conecta. Misma RLS de politicas.
-- Aditiva e idempotente; no cambia datos ni políticas existentes. Reversión: hotel/migraciones/H25_reversion.sql (conserva la columna).
begin;
alter table hot.politicas add column if not exists aviso_simultaneo boolean not null default true;
grant update (aviso_simultaneo) on hot.politicas to authenticated;
commit;
