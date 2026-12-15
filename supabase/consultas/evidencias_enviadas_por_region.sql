-- Solo lectura: cuántas evidencias están en estado Enviada, por región (sin nombres ni textos).
select json_build_object(
  'por_region', (select json_agg(x order by x.region) from (
     select d.data->>'region' as region, count(distinct d.id) as planes, count(*) as evidencias
     from pa_docs d, jsonb_array_elements(d.data->'acts') a
     where d.col = 'plans' and a->>'st' = 'Enviada'
     group by d.data->>'region') x)
) as resultado;
