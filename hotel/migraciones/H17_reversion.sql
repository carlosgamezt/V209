-- Reversión de H17: retira hot.fel_contexto_hotel. No toca datos ni la bitácora.
begin;
drop function if exists hot.fel_contexto_hotel(bigint);
commit;
