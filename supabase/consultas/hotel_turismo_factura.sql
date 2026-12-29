-- v731 · ¿Digifact TEST aceptó el impuesto de turismo? Solo conteos y el motivo del certificador; sin datos personales.
select json_build_object(
  'con_turismo', (select json_agg(x) from (select o.estado, count(*) as n, max(o.creado_en)::text as ultima from hot.fel_operaciones o join hot.fel_documentos d on d.id = o.documento_id
      where o.creado_en > '2026-12-29 13:40+00' and d.lineas::text like '%"turismo"%' group by 1) x),
  'sin_turismo_ultima', (select max(o.creado_en)::text from hot.fel_operaciones o join hot.fel_documentos d on d.id = o.documento_id where o.creado_en > '2026-12-29 13:40+00' and d.lineas::text not like '%"turismo"%'),
  'rechazos', (select json_agg(json_build_object('codigo', detalle->>'codigo', 'mensaje', detalle->>'mensaje', 'solo_iva', detalle->>'soloIva')) from hot.fel_bitacora where evento = 'hotel.turismo_rechazado'),
  'turismo_por_hotel', (select json_agg(turismo) from hot.politicas)
) as resultado;
