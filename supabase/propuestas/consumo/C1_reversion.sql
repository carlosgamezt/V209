-- Reversión de C1: la función recordatorios-de-nexa vuelve sola a la corrida completa en cada llamada.
begin;
drop function if exists public.nexa_badge_huella();
drop table if exists public.nexa_badge_estado;
commit;
