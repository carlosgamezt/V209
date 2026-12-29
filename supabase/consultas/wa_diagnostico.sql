-- Diagnóstico de WhatsApp (29-dic-2026, pedido de Carlos: la segunda plantilla tarda más de 1 minuto; la primera tardaba ~10 s).
-- Solo lectura. Sin teléfonos completos ni contenido. Tiempos en hora de Guatemala.
--  1) envíos de facturas de Hotel de las últimas 36 h con lo que Meta avisó (enviado, entregado, leído, categoría de cobro)
--  2) pruebas del monitor, 3) historial de plantillas (estado / categoría / calidad), 4) tiempos de la certificación de Hotel.
select jsonb_build_object(
 'monitor_conectado_desde', (select min(recibido_en) from wamon.estados),
 'estados_total', (select count(*) from wamon.estados),
 'hotel_envios', (select coalesce(jsonb_agg(x order by x.pedido desc), '[]'::jsonb) from (
    select to_char(v.creado_en at time zone 'America/Guatemala', 'DD/MM HH24:MI:SS') as pedido, v.estado, v.codigo, right(v.telefono, 4) as tel,
      r.codigo as reserva,
      (select to_char(s.ocurrido at time zone 'America/Guatemala', 'HH24:MI:SS') from wamon.estados s where s.mensaje_id = v.mensaje_id and s.evento = 'sent') as enviado,
      (select round(extract(epoch from s.ocurrido - v.creado_en)) from wamon.estados s where s.mensaje_id = v.mensaje_id and s.evento = 'sent') as seg_enviado,
      (select round(extract(epoch from s.ocurrido - v.creado_en)) from wamon.estados s where s.mensaje_id = v.mensaje_id and s.evento = 'delivered') as seg_entregado,
      (select round(extract(epoch from s.ocurrido - v.creado_en)) from wamon.estados s where s.mensaje_id = v.mensaje_id and s.evento = 'read') as seg_leido,
      (select s.categoria from wamon.estados s where s.mensaje_id = v.mensaje_id and s.evento = 'sent') as cobro,
      (select s.error from wamon.estados s where s.mensaje_id = v.mensaje_id and s.evento = 'failed') as fallo
    from hot.fel_envios v left join hot.reservas r on r.id = v.reserva_id
    where v.creado_en > now() - interval '36 hours' limit 60) x),
 'pruebas_monitor', (select coalesce(jsonb_agg(jsonb_build_object('hora', to_char(e.creado_en at time zone 'America/Guatemala', 'DD/MM HH24:MI:SS'), 'plantilla', e.plantilla, 'pdf', e.con_pdf,
      'ms_pdf', e.ms_pdf, 'ms_mensaje', e.ms_mensaje, 'respuesta', e.estado_envio,
      'seg_enviado', (select round(extract(epoch from s.ocurrido - e.creado_en)) from wamon.estados s where s.mensaje_id = e.mensaje_id and s.evento = 'sent'),
      'seg_entregado', (select round(extract(epoch from s.ocurrido - e.creado_en)) from wamon.estados s where s.mensaje_id = e.mensaje_id and s.evento = 'delivered'),
      'cobro', (select s.categoria from wamon.estados s where s.mensaje_id = e.mensaje_id and s.evento = 'sent')) order by e.creado_en desc), '[]'::jsonb) from wamon.envios e),
 'plantillas', (select coalesce(jsonb_agg(jsonb_build_object('hora', to_char(p.recibido_en at time zone 'America/Guatemala', 'DD/MM HH24:MI'), 'campo', p.campo, 'plantilla', p.plantilla, 'evento', p.evento, 'detalle', p.detalle - 'por') order by p.id desc), '[]'::jsonb)
    from (select * from wamon.plantillas_eventos order by id desc limit 40) p),
 'hotel_tiempos', (select coalesce(jsonb_agg(jsonb_build_object('hora', to_char(b.creado_en at time zone 'America/Guatemala', 'DD/MM HH24:MI:SS'), 'evento', b.evento, 'detalle', b.detalle) order by b.creado_en desc), '[]'::jsonb)
    from (select * from hot.fel_bitacora where creado_en > now() - interval '36 hours' and (evento like '%tiempos%' or evento like '%whatsapp%' or evento like 'wa%') order by creado_en desc limit 40) b)
) as diagnostico;
