-- M-V1 (ampliada) · prueba local: `fel_sys_doc_correo` devuelve el CERTIFICADOR (proveedor y ambiente de la operación de certificación confirmada) para el rótulo «Certificado por …» del correo.
-- Sin operación confirmada, con una operación fallida o de otra empresa: nulos (nunca se inventa un certificador). Todo se deshace.
\set ON_ERROR_STOP on
begin;
insert into public.empresas (id, nombre_comercial, razon_social, nit, regimen_id, estado)
select e.id, e.n, e.n || ' S.A.', e.nit, r.id, 'habilitada' from (values ('10000000-0000-0000-0000-0000000000a1'::uuid, 'Empresa A', '1111111-1'), ('10000000-0000-0000-0000-0000000000b1'::uuid, 'Empresa B', '2222222-2')) e(id, n, nit), public.regimenes_fiscales r where r.codigo = 'general';
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; b uuid := '10000000-0000-0000-0000-0000000000b1'; d1 uuid; d2 uuid; d3 uuid; r jsonb;
begin
  set local session_replication_role = replica;
  insert into public.documentos (empresa_id, numero_borrador, estado_preparacion, estado_fiscal, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en) values (a, 1, 'revisado', 'certificado', 'S', '1', 'X', now()) returning id into d1;
  insert into public.documentos (empresa_id, numero_borrador, estado_preparacion, estado_fiscal) values (a, 2, 'revisado', 'ninguno') returning id into d2;
  insert into public.documentos (empresa_id, numero_borrador, estado_preparacion, estado_fiscal, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en) values (a, 3, 'revisado', 'certificado', 'S', '3', 'Z', now()) returning id into d3;
  insert into public.operaciones_fiscales (empresa_id, documento_id, tipo, clave_idempotencia, hash_contenido, estado, resuelta_en, resolucion, proveedor, ambiente) values (a, d1, 'certificacion', 'clave-cert-prueba-0001', repeat('a', 64), 'confirmada_exitosa', now(), 'proveedor', 'digifact', 'pruebas');
  insert into public.operaciones_fiscales (empresa_id, documento_id, tipo, clave_idempotencia, hash_contenido, estado, resuelta_en, resolucion, proveedor, ambiente) values (a, d2, 'certificacion', 'clave-cert-prueba-0002', repeat('b', 64), 'confirmada_fallida', now(), 'proveedor', 'digifact', 'pruebas');
  insert into public.operaciones_fiscales (empresa_id, documento_id, tipo, clave_idempotencia, hash_contenido, estado, resuelta_en, resolucion, proveedor, ambiente) values (a, d3, 'certificacion', 'clave-cert-prueba-0003', repeat('c', 64), 'confirmada_exitosa', now(), 'proveedor', 'mock', 'simulado');
  set local session_replication_role = origin;
  r := public.fel_sys_doc_correo(a, d1); assert r ->> 'certificador' = 'digifact' and r ->> 'certificador_ambiente' = 'pruebas', 'certificado en Digifact TEST: ' || r::text;
  assert r ->> 'estado_fiscal' = 'certificado' and r ->> 'serie' = 'S' and r ->> 'razon_social' = 'Empresa A S.A.', 'los campos de siempre siguen ahí';
  r := public.fel_sys_doc_correo(a, d2); assert r -> 'certificador' = 'null'::jsonb and r -> 'certificador_ambiente' = 'null'::jsonb, 'una operación fallida no certifica: sin certificador: ' || r::text;
  r := public.fel_sys_doc_correo(a, d3); assert r ->> 'certificador' = 'mock' and r ->> 'certificador_ambiente' = 'simulado', 'certificador simulado: ' || r::text;
  assert public.fel_sys_doc_correo(b, d1) is null, 'con la empresa B el documento de A no existe (ni su certificador)';
end $$;
select 'PRUEBAS DE CERTIFICADOR EN EL CORREO OK';
rollback;
