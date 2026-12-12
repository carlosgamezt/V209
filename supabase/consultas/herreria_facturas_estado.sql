-- Solo lectura. Herrería y NEXA FEL producción: conteos sin datos personales (el repositorio es público).
select json_build_object(
  'fel_documentos_por_estado', (select json_object_agg(k, n) from (select estado_preparacion || '/' || estado_fiscal as k, count(*) as n from fel.documentos group by 1) s),
  'fel_certificados', (select count(*) from fel.documentos where estado_fiscal = 'certificado'),
  'fel_primera_real_en_lista', (select count(*) > 0 from fel.documentos where serie = 'CDF0A574'),
  'fel_empresas_con_documentos', (select count(distinct empresa_id) from fel.documentos),
  'fel_ops_digifact_por_estado', (select json_object_agg(estado, n) from (select estado, count(*) as n from fel.digifact_operaciones group by 1) s),
  'her_pedidos', (select count(*) from her.pedidos),
  'her_pedidos_facturados', (select count(*) from her.pedidos where fel_serie is not null),
  'her_ventas', (select count(*) from her.ventas),
  'her_ventas_fel', (select count(*) from her.ventas where fel_serie is not null),
  'her_miembros', (select count(*) from her.miembros where activo)
) as resumen;
