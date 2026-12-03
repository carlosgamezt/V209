-- Hotel FEL (v563): en las filas «sondeo», total_ms es la ida y vuelta función→base (select 1). Tiempos por tramo de las certificaciones de las últimas 24 h (solo milisegundos y nombres de región; sin datos personales).
select b.creado_en, b.detalle ->> 'contextoMs' as contexto_ms, b.detalle ->> 'prepararMs' as preparar_ms, b.detalle ->> 'prevueloMs' as chequeo_ms, b.detalle ->> 'digifactMs' as digifact_ms, b.detalle ->> 'totalMs' as total_ms, coalesce(b.detalle ->> 'region', '') || coalesce(' pedida ' || (b.detalle ->> 'regionPedida'), '') as region_funcion, coalesce(b.detalle ->> 'clienteAntesMs', '') || coalesce(' ant_fn ' || (b.detalle ->> 'ultimoFnMs') || ' ant_total ' || (b.detalle ->> 'ultimoTotalMs'), '') as telefono_antes_ms
from hot.fel_bitacora b where b.evento = 'hotel.tiempos' and b.creado_en > now() - interval '24 hours'
union all
select b.creado_en, b.detalle ->> 'contextoMs', null, null, b.detalle ->> 'digifactMs', b.detalle ->> 'dbMs', 'sondeo ' || coalesce(b.detalle ->> 'region', ''), null from hot.fel_bitacora b where b.evento = 'hotel.sondeo' and b.creado_en > now() - interval '24 hours'
union all
select b.creado_en, null, null, null, null, null, b.evento, null from hot.fel_bitacora b where b.creado_en > now() - interval '2 hours' and b.evento like 'digifact_test.%'
union all
select m.creado_en, null, null, null, null, null, 'cobro', null from hot.movimientos m where m.creado_en > now() - interval '2 hours'
order by 1 desc limit 40;
