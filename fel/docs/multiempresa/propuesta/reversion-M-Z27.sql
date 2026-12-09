-- Reversión de M-Z27: api.documentos_listar vuelve a la versión de M-Z12 (sin «revisar») y se retira el ayudante. La marca «conciliada» de las operaciones se conserva (es historia).
create or replace function api.documentos_listar(p_filtros jsonb default '{}'::jsonb) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_e uuid := public.fel__empresa_actual(); v_cat text := coalesce(nullif(p_filtros ->> 'categoria', ''), 'todos'); v_q text := nullif(btrim(coalesce(p_filtros ->> 'q', '')), ''); v_tipo text := nullif(p_filtros ->> 'tipo', ''); v_estado text := nullif(p_filtros ->> 'estado', '');
  v_desde date := nullif(p_filtros ->> 'desde', '')::date; v_hasta date := nullif(p_filtros ->> 'hasta', '')::date; v_nit text := nullif(p_filtros ->> 'nit', '');
  v_tam int := least(greatest(coalesce((p_filtros ->> 'tam')::int, 25), 1), 100); v_pagina int := greatest(coalesce((p_filtros ->> 'pagina')::int, 1), 1);
  v_ests uuid[] := case when p_filtros ? 'establecimientos' then array(select jsonb_array_elements_text(p_filtros -> 'establecimientos'))::uuid[] end;
  v_lk text; v_br int; v_nitlk text; n_todos int; n_em int; n_bo int; n_an int; n_pe int; v_total int; v_paginas int; v_items jsonb;
begin
  if v_cat not in ('todos', 'emitidos', 'borradores', 'anulados', 'pendientes') then v_cat := 'todos'; end if;
  if v_q is not null then v_lk := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'; v_br := nullif((regexp_match(v_q, '^BR-?0*(\d{1,9})$', 'i'))[1], '')::int; end if;
  if v_nit is not null then v_nitlk := replace(replace(replace(v_nit, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  -- conteos por categoría en UNA pasada (con todos los filtros salvo la categoría)
  select count(*)::int, count(*) filter (where d.estado_fiscal = 'certificado')::int, count(*) filter (where d.estado_fiscal = 'ninguno')::int, count(*) filter (where d.estado_fiscal = 'anulado')::int,
         count(*) filter (where d.estado_fiscal in ('pendiente_certificacion', 'por_verificar', 'anulacion_solicitada', 'rechazado') or exists (select 1 from public.alertas_fiscales a where a.documento_id = d.id and a.resuelta_en is null))::int
    into n_todos, n_em, n_bo, n_an, n_pe
    from public.documentos d left join public.clientes c on c.id = d.cliente_id and c.empresa_id = d.empresa_id
   where d.empresa_id = v_e and (v_ests is null or d.establecimiento_id = any (v_ests)) and (v_tipo is null or d.tipo_dte = v_tipo)
     and (v_estado is null or case when v_estado in ('borrador', 'revisado') then d.estado_preparacion = v_estado and d.estado_fiscal = 'ninguno' else d.estado_fiscal = v_estado end)
     and (v_desde is null or d.fecha_emision_prevista >= v_desde) and (v_hasta is null or d.fecha_emision_prevista <= v_hasta) and (v_nitlk is null or c.numero_identificacion like v_nitlk)
     and (v_q is null or lower(c.nombre) like v_lk or lower(coalesce(d.serie, '')) like v_lk or lower(coalesce(d.numero_fiscal, '')) like v_lk or lower(coalesce(d.autorizacion_sat, '')) like v_lk or (v_br is not null and d.numero_borrador = v_br));
  v_total := case v_cat when 'emitidos' then n_em when 'borradores' then n_bo when 'anulados' then n_an when 'pendientes' then n_pe else n_todos end;
  v_paginas := greatest(1, ceil(v_total::numeric / v_tam)::int); v_pagina := least(v_pagina, v_paginas);
  select coalesce(jsonb_agg(to_jsonb(t) order by t.numero_borrador desc), '[]'::jsonb) into v_items from (
    select d.id, d.numero_borrador, d.tipo_dte, d.documento_origen_id, d.referencia_origen ->> 'serie' as origen_serie, d.referencia_origen ->> 'numero' as origen_numero, d.estado_preparacion, d.estado_fiscal, d.fecha_emision_prevista::text as fecha_emision_prevista,
           d.base_imponible::text as base_imponible, d.total::text as total, d.serie, d.numero_fiscal, d.autorizacion_sat, d.version, d.actualizado_en, c.nombre as cliente_nombre, c.numero_identificacion as cliente_nit, es.nombre as establecimiento_nombre,
           (select count(*)::int from public.alertas_fiscales a where a.documento_id = d.id and a.resuelta_en is null) as alertas, uo.proveedor as canal_id, pe.nombre as canal_nombre, uo.ambiente as canal_ambiente, uo.estado as operacion_estado
      from public.documentos d left join public.clientes c on c.id = d.cliente_id and c.empresa_id = d.empresa_id
      left join lateral (select o.proveedor, o.ambiente, o.estado from public.operaciones_fiscales o where o.documento_id = d.id and o.tipo = 'certificacion' order by o.iniciada_en desc, o.id desc limit 1) uo on true
      left join public.proveedores_emision pe on pe.id = uo.proveedor left join public.establecimientos es on es.id = d.establecimiento_id and es.empresa_id = d.empresa_id
     where d.empresa_id = v_e and (v_ests is null or d.establecimiento_id = any (v_ests)) and (v_tipo is null or d.tipo_dte = v_tipo)
       and (v_estado is null or case when v_estado in ('borrador', 'revisado') then d.estado_preparacion = v_estado and d.estado_fiscal = 'ninguno' else d.estado_fiscal = v_estado end)
       and (v_desde is null or d.fecha_emision_prevista >= v_desde) and (v_hasta is null or d.fecha_emision_prevista <= v_hasta) and (v_nitlk is null or c.numero_identificacion like v_nitlk)
       and (v_q is null or lower(c.nombre) like v_lk or lower(coalesce(d.serie, '')) like v_lk or lower(coalesce(d.numero_fiscal, '')) like v_lk or lower(coalesce(d.autorizacion_sat, '')) like v_lk or (v_br is not null and d.numero_borrador = v_br))
       and case v_cat when 'emitidos' then d.estado_fiscal = 'certificado' when 'borradores' then d.estado_fiscal = 'ninguno' when 'anulados' then d.estado_fiscal = 'anulado'
                    when 'pendientes' then (d.estado_fiscal in ('pendiente_certificacion', 'por_verificar', 'anulacion_solicitada', 'rechazado') or exists (select 1 from public.alertas_fiscales a where a.documento_id = d.id and a.resuelta_en is null)) else true end
     order by d.numero_borrador desc limit v_tam offset (v_pagina - 1) * v_tam) t;
  -- M-Z12: canal REAL de las certificaciones de Digifact (guardadas en digifact_operaciones, a la que las personas no tienen acceso): UNA llamada por página al ayudante, que solo devuelve filas de la empresa de la sesión.
  select coalesce(jsonb_agg(case when o.i ->> 'canal_nombre' is null and c.documento_id is not null then o.i || jsonb_build_object('canal_id', 'digifact', 'canal_nombre', 'Digifact', 'canal_ambiente', c.ambiente, 'operacion_estado', 'certificada') else o.i end order by o.n), '[]'::jsonb) into v_items
    from jsonb_array_elements(v_items) with ordinality as o(i, n)
    left join public.fel__canal_digifact(array(select (e ->> 'id')::uuid from jsonb_array_elements(v_items) e)) c on c.documento_id = (o.i ->> 'id')::uuid;
  return jsonb_build_object('items', v_items, 'total', v_total, 'pagina', v_pagina, 'paginas', v_paginas, 'tam', v_tam, 'conteos', jsonb_build_object('emitidos', n_em, 'borradores', n_bo, 'anulados', n_an, 'pendientes', n_pe));
end $$;
drop function if exists public.fel__revisar_digifact(uuid[]);
