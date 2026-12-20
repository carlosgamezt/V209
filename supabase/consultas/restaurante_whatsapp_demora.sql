-- NEXA Restaurantes: para las últimas facturas de prueba, segundos entre el cobro, la factura y cada envío por WhatsApp (sin teléfonos ni datos de clientes). Solo lectura.
select jsonb_build_object('envios', (select coalesce(jsonb_agg(x order by x ->> 'envio' desc), '[]'::jsonb) from (
  select jsonb_build_object('envio', v.creado_en, 'estado', v.estado,
    'seg_cobro_a_factura', extract(epoch from d.creado_en - p.creado_en)::int,
    'seg_factura_a_certificada', extract(epoch from d.actualizado_en - d.creado_en)::int,
    'seg_factura_a_envio', extract(epoch from v.creado_en - d.creado_en)::int,
    'seg_certificada_a_envio', extract(epoch from v.creado_en - d.actualizado_en)::int) as x
  from res.fel_envios v join res.fel_documentos d on d.id = v.documento_id join res.pagos p on p.id = d.pago_id
  order by v.creado_en desc limit 10) q)) as restaurante_whatsapp_demora;
