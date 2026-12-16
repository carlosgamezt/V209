-- R10 (16-dic-2026, Carlos): el Historial mostraba «CF / Consumidor final» aunque la factura salió a un NIT.
-- res.pagos.nit/nombre guardan lo escrito al cobrar; el NIT real se elige luego en la hoja de factura y queda en
-- res.fel_documentos.receptor. Ahora el Historial toma NIT y nombre de la factura vigente (certificada) si la hay;
-- si no, los del cobro. Solo cambia la lectura: sin tablas, sin RLS, sin datos. Misma firma, mismos permisos.
-- Reversión: volver a aplicar la sección 5 (historial) de restaurante_r08_historial_anulacion_cierre.sql.
create or replace function res.historial(p_empresa uuid, p_desde timestamptz, p_hasta timestamptz) returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if not (res.puede(p_empresa, 'reportes.ver') or res.puede(p_empresa, 'caja.cobrar')) then raise exception 'MESA_SIN_PERMISO: requiere ver reportes' using errcode = '42501'; end if;
  if p_hasta <= p_desde or p_hasta - p_desde > interval '400 days' then raise exception 'MESA_DATOS: el periodo va de 1 día a 400 días' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'recibo', p.recibo, 'fecha', p.creado_en, 'cuenta', c.etiqueta, 'mesero', c.mesero_nombre, 'cajero', p.creado_por_nombre,
      'nit', coalesce(r.receptor->>'id', p.nit), 'nombre', coalesce(nullif(r.receptor->>'nombre', ''), p.nombre), 'metodo', p.metodo, 'consumo', p.consumo, 'propina', p.propina, 'total', p.total, 'serie', p.fel_serie, 'numero', p.fel_numero,
      'anulado', p.anulado_en is not null, 'anulado_motivo', p.anulado_motivo, 'anulado_en', p.anulado_en,
      'fel', (select jsonb_build_object('estado', d.estado_fiscal, 'serie', d.serie, 'numero', d.numero) from res.fel_documentos d where d.pago_id = p.id and d.estado_fiscal <> 'ninguno' order by (d.estado_fiscal = 'anulado'), d.creado_en desc limit 1),
      'anuladas', coalesce((select jsonb_agg(d.serie || '-' || d.numero order by d.creado_en) from res.fel_documentos d where d.pago_id = p.id and d.estado_fiscal = 'anulado'), '[]'::jsonb),
      'wa', (select count(*) from res.fel_envios e join res.fel_documentos d on d.id = e.documento_id where d.pago_id = p.id and e.estado = 'aceptado')) order by p.creado_en desc)
    from (select * from res.pagos where empresa_id = p_empresa and creado_en >= p_desde and creado_en < p_hasta order by creado_en desc limit 5000) p left join res.cuentas c on c.id = p.cuenta_id
    left join lateral (select d.receptor from res.fel_documentos d where d.pago_id = p.id and d.estado_fiscal = 'certificado' and d.receptor ? 'id' order by d.creado_en desc limit 1) r on true), '[]'::jsonb);
end $$;

revoke all on function res.historial(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function res.historial(uuid, timestamptz, timestamptz) to authenticated;
