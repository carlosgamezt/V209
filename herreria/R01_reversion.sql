-- Reversión de R01 (Nexa Herrería): retira SOLO las funciones de api (la pantalla deja de funcionar). Conserva el esquema her y TODOS los datos.
begin;
drop function if exists api.her_estado(timestamptz), api.her_producto_guardar(jsonb), api.her_existencia_sumar(bigint, int), api.her_cliente_guardar(jsonb), api.her_pedido_guardar(jsonb),
  api.her_pedido_estado(bigint, text, date), api.her_cobrar(bigint, numeric, text, boolean, date), api.her_venta(jsonb, text, text), api.her_fel(text, bigint, text, text, text, text),
  api.her_accesos(), api.her_acceso_dar(text, text, boolean);
commit;
