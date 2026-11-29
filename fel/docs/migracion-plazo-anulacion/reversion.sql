-- REVERSIÓN de 20261129000100_fel_parametros_plazo_anulacion.sql (PROPUESTA, NO aplicada). Solo quita las cinco filas que esa migración agregó; el servidor vuelve a los valores de omisión del código.
-- Conserva cualquier otra fila de la tabla. Idempotente.
delete from public.plataforma_parametros
 where clave in ('anulacion_plazo_aplicar', 'anulacion_iva_modo', 'anulacion_margen_dias', 'anulacion_margen_seg', 'anulacion_cf_dias');
