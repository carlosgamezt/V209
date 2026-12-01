-- NEXA FEL · catálogo de PRUEBA (20 conceptos ficticios) para la «Empresa A» de la fixture. IDEMPOTENTE y reversible (retiro-catalogo-prueba.sql). Solo la empresa A; nunca otras.
-- Esquema real de public.conceptos: (empresa_id, codigo, descripcion, tipo bien|servicio, unidad_medida, precio_unitario, categoria_fiscal). NO hay columna de código de barras ni de categoría:
--   · `codigo`  = código de barras de PRUEBA (EAN-13 válido, prefijo 200 de uso interno): el lector HID y «Escanear código» resuelven por `codigo` EXACTO (web/js/lector_barras.js → buscarPorCodigo) y el buscador también lo encuentra por texto.
--   · `descripcion` = «[PRUEBA] <código interno> · <nombre> (<categoría>)»: así el código interno y la categoría se ven y se buscan, sin cambiar el esquema.
--   · precio_unitario en quetzales CON IVA incluido (como el resto del catálogo de la aplicación). Unidades: UND, y LB para el arroz (los servicios usan UND como los servicios existentes de la aplicación).
-- Idempotente: ON CONFLICT (empresa_id, codigo) solo actualiza si la fila es de este catálogo (descripción «[PRUEBA] …»); jamás pisa un concepto real.
insert into public.conceptos (empresa_id, codigo, descripcion, tipo, unidad_medida, precio_unitario, activo)
select '10000000-0000-0000-0000-00000000000a'::uuid, v.codigo, v.descripcion, v.tipo, v.unidad, v.precio, true
from (values
  ('2000007770010', '[PRUEBA] FER-001 · Martillo de uña 16 oz (Ferretería)', 'bien', 'UND', 65.00, 'FER-001'),
  ('2000007770027', '[PRUEBA] FER-002 · Destornillador plano 6 pulgadas (Ferretería)', 'bien', 'UND', 18.50, 'FER-002'),
  ('2000007770034', '[PRUEBA] FER-003 · Cinta métrica 5 metros (Ferretería)', 'bien', 'UND', 32.00, 'FER-003'),
  ('2000007770041', '[PRUEBA] FER-004 · Cinta de aislar negra (Ferretería)', 'bien', 'UND', 9.75, 'FER-004'),
  ('2000007770058', '[PRUEBA] CON-001 · Cemento gris bolsa 42.5 kg (Materiales de construcción)', 'bien', 'UND', 92.00, 'CON-001'),
  ('2000007770065', '[PRUEBA] CON-002 · Varilla de hierro 3/8 pulgada x 6 m (Materiales de construcción)', 'bien', 'UND', 54.00, 'CON-002'),
  ('2000007770072', '[PRUEBA] CON-003 · Block de concreto 15x20x40 (Materiales de construcción)', 'bien', 'UND', 7.50, 'CON-003'),
  ('2000007770089', '[PRUEBA] CON-004 · Lámina galvanizada calibre 26 (Materiales de construcción)', 'bien', 'UND', 78.00, 'CON-004'),
  ('2000007770096', '[PRUEBA] LIB-001 · Cuaderno universitario 100 hojas (Librería)', 'bien', 'UND', 14.00, 'LIB-001'),
  ('2000007770102', '[PRUEBA] LIB-002 · Caja de lapiceros azules (12) (Librería)', 'bien', 'UND', 22.00, 'LIB-002'),
  ('2000007770119', '[PRUEBA] LIB-003 · Resma de papel carta 500 hojas (Librería)', 'bien', 'UND', 48.00, 'LIB-003'),
  ('2000007770126', '[PRUEBA] LIM-001 · Desinfectante multiusos galón (Limpieza)', 'bien', 'UND', 36.00, 'LIM-001'),
  ('2000007770133', '[PRUEBA] LIM-002 · Cloro 1 litro (Limpieza)', 'bien', 'UND', 11.50, 'LIM-002'),
  ('2000007770140', '[PRUEBA] LIM-003 · Escoba plástica (Limpieza)', 'bien', 'UND', 25.00, 'LIM-003'),
  ('2000007770157', '[PRUEBA] CSM-001 · Agua pura 600 ml (Productos de consumo)', 'bien', 'UND', 4.00, 'CSM-001'),
  ('2000007770164', '[PRUEBA] CSM-002 · Galletas de soda paquete (Productos de consumo)', 'bien', 'UND', 6.50, 'CSM-002'),
  ('2000007770171', '[PRUEBA] CSM-003 · Arroz blanco por libra (Productos de consumo)', 'bien', 'LB', 5.25, 'CSM-003'),
  ('2000007770188', '[PRUEBA] SRV-001 · Instalación de accesorios (por hora) (Servicios)', 'servicio', 'UND', 120.00, 'SRV-001'),
  ('2000007770195', '[PRUEBA] SRV-002 · Flete local (Servicios)', 'servicio', 'UND', 85.00, 'SRV-002'),
  ('2000007770201', '[PRUEBA] SRV-003 · Asesoría técnica (por hora) (Servicios)', 'servicio', 'UND', 150.00, 'SRV-003')
) as v(codigo, descripcion, tipo, unidad, precio, interno)
on conflict (empresa_id, codigo) do update
   set descripcion = excluded.descripcion, tipo = excluded.tipo, unidad_medida = excluded.unidad_medida, precio_unitario = excluded.precio_unitario, activo = true, actualizado_en = now()
 where public.conceptos.descripcion like '[PRUEBA] %';
