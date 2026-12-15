-- Auditoría de casos de Nexa Hotel (solo lectura; solo conteos y códigos, sin datos personales)
select jsonb_pretty(jsonb_build_object(
  'zona_servidor', current_setting('TimeZone'), 'fecha_servidor', current_date, 'fecha_guatemala', (now() at time zone 'America/Guatemala')::date,
  'reservas_por_estado', (select jsonb_object_agg(estado, n) from (select estado, count(*) n from hot.reservas group by estado) x),
  'llegadas_vencidas_sin_resolver', (select count(*) from hot.reservas where estado in ('tentativa','confirmada') and primera_noche < (now() at time zone 'America/Guatemala')::date),
  'tentativas_vencidas', (select count(*) from hot.reservas where estado = 'tentativa' and primera_noche < (now() at time zone 'America/Guatemala')::date),
  'en_casa_salida_vencida', (select count(*) from hot.reservas where estado = 'en_casa' and ultima_noche < (now() at time zone 'America/Guatemala')::date - 0 and ultima_noche + 1 < (now() at time zone 'America/Guatemala')::date),
  'cerradas_o_canceladas_con_anticipo', (select count(*) from hot.reservas r where r.estado in ('cancelada','no_show') and exists (select 1 from hot.movimientos m where m.reserva_id = r.id and m.tipo = 'anticipo' and not m.anulado)),
  'canceladas_anticipo_sin_devolucion_ni_factura', (select coalesce(string_agg(r.codigo || ' ' || r.estado, ', '), '') from hot.reservas r where r.estado in ('cancelada','no_show') and exists (select 1 from hot.movimientos m where m.reserva_id = r.id and m.tipo = 'anticipo' and not m.anulado) and not exists (select 1 from hot.movimientos m where m.reserva_id = r.id and m.tipo = 'devolucion' and not m.anulado) and not exists (select 1 from hot.fel_documentos d where d.reserva_id = r.id and d.estado_fiscal = 'certificado')),
  'devolucion_pendiente_por_caja_cerrada', (select count(*) from hot.reservas where motivo ilike '%devolución de anticipo pendiente%'),
  'canceladas_con_factura_certificada', (select coalesce(string_agg(distinct r.codigo || ' ' || r.estado, ', '), '') from hot.reservas r join hot.fel_documentos d on d.reserva_id = r.id and d.estado_fiscal = 'certificado' where r.estado in ('cancelada','no_show')),
  'habitacion_ocupada_sin_huesped', (select coalesce(string_agg(h.codigo, ', '), '') from hot.habitaciones h where h.activo and h.estado = 'ocupada' and not exists (select 1 from hot.reservas r where r.habitacion_id = h.id and r.estado = 'en_casa')),
  'huesped_en_casa_hab_no_ocupada', (select coalesce(string_agg(r.codigo || ' ' || h.codigo || ' ' || h.estado, ', '), '') from hot.reservas r join hot.habitaciones h on h.id = r.habitacion_id where r.estado = 'en_casa' and h.estado <> 'ocupada'),
  'salidas_con_saldo', (select count(*) from hot.reservas r, lateral hot.cuenta(r.id) c where r.estado = 'salida' and c.saldo > 0.009),
  'salidas_con_saldo_a_favor', (select count(*) from hot.reservas r, lateral hot.cuenta(r.id) c where r.estado = 'salida' and c.saldo < -0.009),
  'salidas_sin_factura_completa', (select count(*) from hot.reservas r, lateral hot.cuenta(r.id) c where r.estado = 'salida' and c.cargos - coalesce((select sum(d.total) from hot.fel_documentos d where d.reserva_id = r.id and d.estado_fiscal = 'certificado'), 0) > 0.009),
  'salidas_antes_de_tiempo', (select count(*) from hot.reservas where estado = 'salida' and checkout_en is not null and (checkout_en at time zone 'America/Guatemala')::date < ultima_noche),
  'checkins_tardios', (select count(*) from hot.reservas where checkin_en is not null and (checkin_en at time zone 'America/Guatemala')::date > primera_noche),
  'consumos_fecha_distinta_a_guatemala', (select count(*) from hot.consumos where fecha <> (creado_en at time zone 'America/Guatemala')::date),
  'eventos_noche_gt', (select count(*) from hot.eventos where extract(hour from en at time zone 'America/Guatemala') >= 18),
  'cajas_abiertas', (select count(*) from hot.cajas where cerrada_en is null),
  'movs_por_verificar', (select count(*) from hot.movimientos where verificado = false and not anulado),
  'fel_operaciones_por_estado', (select jsonb_object_agg(estado, n) from (select estado, count(*) n from hot.fel_operaciones group by estado) x)
)) as auditoria;
