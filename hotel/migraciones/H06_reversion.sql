-- Reversión de H06 (alta de hotel por importación). Solo retira la función: los hoteles ya importados son datos legítimos del cliente y se conservan.
begin;
drop function if exists hot.importar_hotel(uuid, jsonb, boolean);
commit;
