-- Hotel FEL: últimos eventos de facturación y cobros de las últimas 24 h (sin datos personales: solo tipos, montos, estados y horas).
select 'bitacora' as fuente, b.evento as dato, b.creado_en, (select string_agg(k, ',') from jsonb_object_keys(b.detalle) k) as claves, b.detalle ->> 'estado' as estado, case when b.detalle ? 'error' or b.detalle ? 'motivo' then 'con error' else '' end as error
from hot.fel_bitacora b where b.creado_en > now() - interval '24 hours'
union all
select 'documento', d.estado_fiscal, d.creado_en, 'reserva ' || d.reserva_id::text, d.serie, ''
from hot.fel_documentos d where d.creado_en > now() - interval '24 hours'
union all
select 'cobro', m.tipo || ' ' || m.metodo || ' Q' || m.monto::text, m.creado_en, 'reserva ' || m.reserva_id::text || ' grupo ' || coalesce(left(m.cobro_grupo::text, 8), '-'), case when m.anulado then 'anulado' else 'vigente' end, ''
from hot.movimientos m where m.creado_en > now() - interval '24 hours'
order by 3 desc limit 60;
