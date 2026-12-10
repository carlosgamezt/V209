-- Reversión de G01. Retira las 3 funciones de api (la pantalla deja de funcionar). La tabla y sus datos se CONSERVAN (no se borra información).
begin;
drop function if exists api.gastos_listar(timestamptz);
drop function if exists api.gastos_guardar(bigint, date, text, numeric, text, text);
drop function if exists api.gastos_borrar(bigint);
commit;
