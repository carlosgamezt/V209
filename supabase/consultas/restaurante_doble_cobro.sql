-- NEXA Restaurantes: cuentas con más de un cobro vigente y si lo cobrado supera lo consumido (montos, estados y horas; sin NIT ni nombres). Solo lectura.
select jsonb_build_object(
  'cuenta_19', (select jsonb_build_object('estado', c.estado, 'mesa', c.mesa_id, 'abierta', c.abierta_en, 'cerrada', c.cerrada_en,
       'lineas', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'estado', l.estado, 'cant', l.cantidad, 'precio', l.precio, 'pago', l.pago_id) order by l.id), '[]'::jsonb) from res.lineas l where l.cuenta_id = c.id),
       'pagos', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'consumo', p.consumo, 'propina', p.propina, 'total', p.total, 'metodo', p.metodo, 'creado', p.creado_en, 'anulado', p.anulado_en is not null, 'turno', p.turno_id) order by p.id), '[]'::jsonb) from res.pagos p where p.cuenta_id = c.id))
     from res.cuentas c where c.id = 19),
  'cuentas_con_varios_cobros', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
     select jsonb_build_object('cuenta', p.cuenta_id, 'cobros', count(*), 'consumo_cobrado', sum(p.consumo),
       'consumido', (select coalesce(sum(l.precio * l.cantidad), 0) from res.lineas l where l.cuenta_id = p.cuenta_id and l.estado in ('enviado', 'listo', 'servido')),
       'segundos', extract(epoch from max(p.creado_en) - min(p.creado_en))::int) as x
     from res.pagos p where p.anulado_en is null group by p.cuenta_id having count(*) > 1) q)
) as restaurante_doble_cobro;
