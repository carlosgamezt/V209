-- Integridad de planes (I1): que anotó la regla en los ultimos 30 dias, agrupado por rol y motivo.
select rol, modo, m as motivo, count(*) as veces, count(distinct usuario) as usuarios, count(distinct plan_id) as planes, max(creado) as ultima
from public.pa_integridad, unnest(motivos) m
where creado > now() - interval '30 days'
group by rol, modo, m
order by veces desc
limit 200;
