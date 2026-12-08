-- Paso 55 · WhatsApp por TIPO de documento y aviso de ANULACIÓN (Carlos, 8-dic: «una plantilla por tipo»). Aditiva; solo nexa_sys. Reversión: reversion-whatsapp-tipos.sql.
-- · fel_sys_doc_whatsapp devuelve también tipo_dte (factura, recibo, nota de crédito…): el servidor elige la plantilla aprobada de ese tipo.
-- · origen «anulacion»: al anular una factura que ya salió por WhatsApp se avisa al mismo teléfono (una vez por teléfono). Solo se registra si el documento está ANULADO.
alter table public.envios_whatsapp drop constraint if exists envios_whatsapp_origen_check;
alter table public.envios_whatsapp add constraint envios_whatsapp_origen_check check (origen in ('manual', 'reenvio', 'automatico', 'anulacion'));
drop index if exists public.envios_whatsapp_uno_por_telefono;
create unique index if not exists envios_whatsapp_uno_por_telefono on public.envios_whatsapp (empresa_id, documento_id, telefono)
  where origen not in ('reenvio', 'anulacion') and estado in ('solicitado', 'aceptado', 'enviado', 'entregado', 'leido');
create unique index if not exists envios_whatsapp_una_anulacion on public.envios_whatsapp (empresa_id, documento_id, telefono)
  where origen = 'anulacion' and estado in ('solicitado', 'aceptado', 'enviado', 'entregado', 'leido');
create or replace function public.fel_sys_doc_whatsapp(p_empresa uuid, p_doc uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select (select to_jsonb(t) from (select d.id, d.estado_fiscal, d.tipo_dte, d.serie, d.numero_fiscal, coalesce(d.total, d.base_imponible)::text as total, d.moneda,
           c.nombre as cliente_nombre, c.telefono as cliente_telefono, e.nombre_comercial, e.razon_social, e.telefono as empresa_telefono
    from public.documentos d join public.empresas e on e.id = d.empresa_id left join public.clientes c on c.id = d.cliente_id and c.empresa_id = d.empresa_id
    where d.id = p_doc and d.empresa_id = p_empresa) t)
$$;
create or replace function public.fel_sys_whatsapp_registrar(p_empresa uuid, p_doc uuid, p_op uuid, p_telefono text, p_origen text, p_proveedor text, p_clave text, p_actor uuid default null, p_reintentar uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_sim uuid; v_dg uuid;
begin
  if p_reintentar is not null then
    update public.envios_whatsapp set estado = 'solicitado', error_codigo = null, resuelto_en = null where id = p_reintentar and empresa_id = p_empresa and estado = 'fallido' and clave_idempotencia = p_clave returning id into v_id;
    if v_id is null then raise exception 'FEL_ESTADO: el envío ya no se puede reintentar'; end if;
    return jsonb_build_object('id', v_id);
  end if;
  if not exists (select 1 from public.documentos where id = p_doc and empresa_id = p_empresa and estado_fiscal = case when p_origen = 'anulacion' then 'anulado' else 'certificado' end) then raise exception 'FEL_ESTADO: la factura no está en el estado que exige el envío'; end if;
  -- p_op es la certificación de la que sale el PDF: simulada (operaciones_fiscales) o de Digifact TEST (digifact_operaciones certificada)
  if exists (select 1 from public.operaciones_fiscales where id = p_op and empresa_id = p_empresa and documento_id = p_doc) then v_sim := p_op;
  elsif exists (select 1 from public.digifact_operaciones where id = p_op and empresa_id = p_empresa and documento_id = p_doc and estado = 'certificada') then v_dg := p_op;
  else raise exception 'FEL_ESTADO: la certificación no corresponde a la factura'; end if;
  insert into public.envios_whatsapp (empresa_id, documento_id, operacion_id, digifact_operacion_id, telefono, origen, proveedor, clave_idempotencia, solicitado_por)
    values (p_empresa, p_doc, v_sim, v_dg, p_telefono, p_origen, p_proveedor, p_clave, case when p_origen in ('automatico', 'anulacion') then null else p_actor end)
    on conflict do nothing returning id into v_id;
  if v_id is not null then return jsonb_build_object('id', v_id); end if;
  return coalesce((select jsonb_build_object('repetida', public.fel_sys_whatsapp_previa(p_empresa, p_clave)) where public.fel_sys_whatsapp_previa(p_empresa, p_clave) is not null), jsonb_build_object('ocupado', true));
end $$;
