-- Diagnóstico (solo lectura) del aviso «Pendiente de envío» que reaparece en planes de Inventarios.
-- Solo identificadores de plan, banderas y horas (sin nombres ni textos).
select json_build_object(
  'ahora', now(),
  'filas_con_hora_futura', (select json_agg(x) from (select col, count(*) n, max(updated_at) maxima from pa_docs where updated_at > now() + interval '5 minutes' group by col) x),
  'max_updated_at', (select max(updated_at) from pa_docs),
  'planes', (select json_agg(x order by x.id desc) from (
     select d.id, d.updated_at, d.data->>'status' as estado, d.data->'sent' as enviado,
       case when d.data ? 'sentAt' then to_timestamp((d.data->>'sentAt')::bigint/1000) end as enviado_en,
       (select json_agg(to_timestamp((n.data->>'ts')::bigint/1000) order by (n.data->>'ts')::bigint) from pa_docs n
         where n.col = 'notifs' and n.data->>'pid' = d.id and n.data->>'text' like 'Informe de Inventarios disponible:%') as marcas_enviado,
       (select min(to_timestamp((n.data->>'ts')::bigint/1000)) from pa_docs n
         where n.col = 'notifs' and n.data->>'pid' = d.id and n.data->>'text' like 'Plan % completado%') as completado_en
     from pa_docs d
     where d.col = 'plans' and d.data->>'type' = 'Inventarios' and d.data->>'status' = 'Completado'
       and d.updated_at > now() - interval '30 days') x)
) as diagnostico;
