-- Reversión de C29 (prefijo único): quita las tres funciones. No toca usuarios ni membresías. core-accesos anterior no las usa.
begin;
drop function if exists api.prefijos_libres(uuid, text[]);
drop function if exists core.prefijo_ocupado(text, uuid);
drop function if exists core.prefijo_de(text);
commit;
