-- Reversión de C22: quita las dos funciones del panel (estado y definición de la facturación por empresa).
-- No toca datos: lo que el creador haya encendido (módulo fel de cada empresa y su configuración PRUEBAS/REAL) se conserva tal cual
-- y sigue editable desde «Módulos» de la ficha de la empresa, como antes de C22.
begin;
drop function if exists api.pla_facturacion_definir(uuid, boolean, boolean);
drop function if exists api.pla_facturacion(uuid);
commit;
