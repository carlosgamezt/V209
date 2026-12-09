-- Reversión de H22. Quita las dos funciones (registrar y listar); la tabla hot.demo_visitas y sus datos se conservan (no se borra información).
-- Sin hot.demo_registrar la función hotel-demo responde que el registro está apagado y la demostración sigue funcionando igual.
begin;
drop function if exists api.hotel_demo_visitas(integer);
drop function if exists hot.demo_registrar(uuid, text, text, integer, jsonb);
commit;
