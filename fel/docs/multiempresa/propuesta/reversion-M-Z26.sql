-- Reversión de M-Z26: las funciones vuelven a su versión anterior y se retiran las tres columnas de hora (las horas guardadas se pierden; estado y estado_en se conservan).
create or replace function public.fel_sys_whatsapp_estado(p_mensaje_id text, p_evento text, p_ocurrido timestamptz default now(), p_error text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_e public.envios_whatsapp; v_orden constant text[] := array['aceptado', 'enviado', 'entregado', 'leido']; v_nuevo text;
begin
  if p_evento not in ('sent', 'delivered', 'read', 'failed') then return jsonb_build_object('aplicado', false, 'motivo', 'evento_desconocido'); end if;
  select * into v_e from public.envios_whatsapp where proveedor_mensaje_id = p_mensaje_id and proveedor <> 'simulado' for update;
  if not found then return jsonb_build_object('aplicado', false, 'motivo', 'desconocido'); end if;
  v_nuevo := case p_evento when 'sent' then 'enviado' when 'delivered' then 'entregado' when 'read' then 'leido' else 'no_entregado' end;
  if v_nuevo = 'no_entregado' then
    if v_e.estado not in ('aceptado', 'enviado') then return jsonb_build_object('aplicado', false, 'motivo', 'repetido'); end if;
  elsif v_e.estado not in ('aceptado', 'enviado', 'entregado') or array_position(v_orden, v_nuevo) <= array_position(v_orden, v_e.estado) then
    return jsonb_build_object('aplicado', false, 'motivo', 'repetido');
  end if;
  update public.envios_whatsapp set estado = v_nuevo, estado_en = coalesce(p_ocurrido, now()),
    error_codigo = case when v_nuevo = 'no_entregado' then left(coalesce(nullif(regexp_replace(lower(coalesce(p_error, '')), '[^a-z0-9_]+', '_', 'g'), ''), 'no_entregado'), 60) else error_codigo end
   where id = v_e.id;
  return jsonb_build_object('aplicado', true, 'estado', v_nuevo);
end $$;
create or replace function public.fel_sys_whatsapp_historial(p_empresa uuid, p_doc uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.creado_en desc, t.id), '[]'::jsonb) from (select id, telefono, origen, estado, proveedor, error_codigo, creado_en, resuelto_en, estado_en from public.envios_whatsapp
    where empresa_id = p_empresa and documento_id = p_doc order by creado_en desc, id limit 20) t
$$;
alter table public.envios_whatsapp drop column if exists enviado_en, drop column if exists entregado_en, drop column if exists leido_en;
