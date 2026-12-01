-- Retira SOLO el catálogo de prueba de la Empresa A (marca: descripción «[PRUEBA] …» y código EAN-13 de prefijo 200). Los conceptos usados por algún documento se DESACTIVAN (la clave foránea los protege); el resto se borra.
delete from public.conceptos c where c.empresa_id = '10000000-0000-0000-0000-00000000000a' and c.descripcion like '[PRUEBA] %' and c.codigo ~ '^200[0-9]{10}$'
   and not exists (select 1 from public.documento_lineas l where l.concepto_id = c.id and l.empresa_id = c.empresa_id);
update public.conceptos set activo = false, actualizado_en = now() where empresa_id = '10000000-0000-0000-0000-00000000000a' and descripcion like '[PRUEBA] %' and codigo ~ '^200[0-9]{10}$';
