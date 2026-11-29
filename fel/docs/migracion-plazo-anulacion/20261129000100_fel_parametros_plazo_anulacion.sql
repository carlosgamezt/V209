-- PROPUESTA (NO aplicada; fuera de supabase/migrations; requiere autorización específica): parámetros de PLATAFORMA del plazo de anulación de un DTE.
-- Aditiva e idempotente: SOLO inserta filas en `plataforma_parametros`. No toca RLS, privilegios, funciones ni datos de ninguna empresa.
-- Los valores coinciden con los de omisión del código (proveedores/src/plazo_anulacion.ts): SIN esta migración el servidor usa exactamente esos valores (la prueba tests/anulacion_plazo_api_test.ts lo comprueba).
-- La tabla es de solo-servidor (sin privilegios para anon, authenticated ni service_role); un parámetro sin clasificar en `fel__parametro_clase` (propuesta M-R) es «interno» y no sale de la base hacia ningún cliente.
-- Informe de fuentes, certeza y preguntas para el contador: docs/anulacion-normativa-sat.md. Lo CONFIRMADO en fuente oficial es la regla (vencimiento del IVA por fecha de emisión; Consumidor Final = día de emisión y el siguiente);
-- el DÍA EXACTO del vencimiento del IVA y el trato de tipos CF no listados son INFERIDOS: por eso los modos son parámetros y el valor por omisión es el más conservador de los plausibles.
-- Los feriados (AAAA-MM-DD) no caben en una columna numérica: se entregan por la variable del servidor FEL_ANULACION_FERIADOS (lista separada por comas) hasta que se decida una tabla de calendario.
insert into public.plataforma_parametros (clave, valor, descripcion) values
  ('anulacion_plazo_aplicar', 1,  '1 = el servidor RECHAZA una anulación fuera de plazo o con plazo no verificable; 0 = solo informa (apagado de emergencia: decide el certificador/SAT)'),
  ('anulacion_iva_modo',      1,  'Vencimiento de la declaración mensual del IVA del período de la emisión (INFERIDO, sin fuente oficial leída): 1 = último día hábil (lunes a viernes) del mes siguiente; 2 = último día calendario del mes siguiente; 0 = fin del mes de emisión (el más estricto)'),
  ('anulacion_margen_dias',   0,  'Días que se RESTAN al límite del IVA (margen de prudencia, p. ej. por un feriado no configurado), de 0 a 28. No afecta a Consumidor Final'),
  ('anulacion_margen_seg',    30, 'Segundos antes de medianoche (hora de Guatemala) desde los que ya no se envía una anulación (el certificador estampa la fecha al recibirla), de 0 a 3600'),
  ('anulacion_cf_dias',       1,  'Consumidor Final: días POSTERIORES al de la emisión en que aún se puede anular (CONFIRMADO en SAT «Reglas y Validaciones» v2.2: el día de la emisión y el día posterior = 1), de 0 a 30')
on conflict (clave) do nothing;
