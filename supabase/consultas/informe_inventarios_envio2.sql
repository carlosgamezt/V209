-- Diagnóstico 2 (solo lectura): línea de tiempo de los planes PA-2026-141 y PA-2026-142 (solo horas y tipo de evento, sin nombres ni textos).
select json_build_object(
  'avisos', (select json_agg(x order by x.pid, x.t) from (
     select n.data->>'pid' as pid, to_timestamp((n.data->>'ts')::bigint/1000) as t,
       case when n.data->>'text' like 'Informe de Inventarios disponible:%' then 'marcado_enviado'
            when n.data->>'text' like 'Plan % completado%' then 'plan_completado'
            when n.data->>'text' like 'Actividad % aprobada%' then 'actividad_aprobada'
            when n.data->>'text' like 'Corrección solicitada%' then 'correccion'
            when n.data->>'text' like 'Nuevo plan%' then 'nuevo_plan'
            else left(regexp_replace(n.data->>'text', '[^A-Za-zÁÉÍÓÚáéíóúñ ]', '', 'g'), 30) end as tipo
     from pa_docs n where n.col = 'notifs' and n.data->>'pid' in ('PA-2026-141','PA-2026-142')) x),
  'actividades', (select json_agg(x) from (
     select d.id, a.i, a.v->>'st' as st, to_timestamp((a.v->'rv'->>'t')::bigint/1000) as revisado,
       (select json_agg(json_build_array(e.v->>0, to_timestamp((e.v->>1)::bigint/1000))) from jsonb_array_elements(coalesce(a.v->'tl','[]'::jsonb)) e(v)) as tl
     from pa_docs d, jsonb_array_elements(d.data->'acts') with ordinality a(v, i)
     where d.col = 'plans' and d.id in ('PA-2026-141','PA-2026-142')) x),
  'cambios', (select json_agg(json_build_object('id', d.id, 't', to_timestamp((e.v->>'ts')::bigint/1000), 'txt', left(e.v->>'txt', 40)))
     from pa_docs d, jsonb_array_elements(coalesce(d.data->'edits','[]'::jsonb)) e(v) where d.col = 'plans' and d.id in ('PA-2026-141','PA-2026-142')),
  'llaves', (select json_agg(json_build_object('id', d.id, 'k', (select json_agg(k) from jsonb_object_keys(d.data) k))) from pa_docs d where d.col = 'plans' and d.id in ('PA-2026-141','PA-2026-142')),
  'integridad', (select count(*) from pa_integridad where plan_id in ('PA-2026-141','PA-2026-142'))
) as diagnostico;
