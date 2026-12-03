-- Hotel FEL: tiempos por tramo de las certificaciones de las últimas 24 h (solo milisegundos y nombres de región; sin datos personales).
select b.creado_en, b.detalle ->> 'contextoMs' as contexto_ms, b.detalle ->> 'prepararMs' as preparar_ms, b.detalle ->> 'prevueloMs' as chequeo_ms, b.detalle ->> 'digifactMs' as digifact_ms, b.detalle ->> 'totalMs' as total_ms, b.detalle ->> 'region' as region_funcion, b.detalle ->> 'regionBase' as region_base
from hot.fel_bitacora b where b.evento = 'hotel.tiempos' and b.creado_en > now() - interval '24 hours'
union all
select b.creado_en, null, null, null, null, null, b.evento, null from hot.fel_bitacora b where b.creado_en > now() - interval '2 hours' and b.evento like 'digifact_test.%'
union all
select m.creado_en, null, null, null, null, null, 'cobro', null from hot.movimientos m where m.creado_en > now() - interval '2 hours'
order by 1 desc limit 40;
