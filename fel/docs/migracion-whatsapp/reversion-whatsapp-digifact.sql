-- Reversión del paso 53 (WhatsApp con Digifact TEST). Se NIEGA si ya hay envíos de facturas de Digifact. Devuelve exactamente las definiciones del paso 52.
begin;
do $$ begin
  if exists (select 1 from public.envios_whatsapp where digifact_operacion_id is not null) then raise exception 'FEL_REVERSION: hay envíos de facturas de Digifact; respáldalos antes de revertir'; end if;
end $$;
drop function if exists public.fel_sys_whatsapp_pdf(uuid, uuid);
create or replace function public.fel_sys_whatsapp_registrar(p_empresa uuid, p_doc uuid, p_op uuid, p_telefono text, p_origen text, p_proveedor text, p_clave text, p_actor uuid default null, p_reintentar uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_reintentar is not null then
    update public.envios_whatsapp set estado = 'solicitado', error_codigo = null, resuelto_en = null where id = p_reintentar and empresa_id = p_empresa and estado = 'fallido' and clave_idempotencia = p_clave returning id into v_id;
    if v_id is null then raise exception 'FEL_ESTADO: el envío ya no se puede reintentar'; end if;
    return jsonb_build_object('id', v_id);
  end if;
  if not exists (select 1 from public.documentos where id = p_doc and empresa_id = p_empresa and estado_fiscal = 'certificado') then raise exception 'FEL_ESTADO: la factura no está certificada'; end if;
  insert into public.envios_whatsapp (empresa_id, documento_id, operacion_id, telefono, origen, proveedor, clave_idempotencia, solicitado_por)
    values (p_empresa, p_doc, p_op, p_telefono, p_origen, p_proveedor, p_clave, case when p_origen = 'automatico' then null else p_actor end)
    on conflict do nothing returning id into v_id;
  if v_id is not null then return jsonb_build_object('id', v_id); end if;
  return coalesce((select jsonb_build_object('repetida', public.fel_sys_whatsapp_previa(p_empresa, p_clave)) where public.fel_sys_whatsapp_previa(p_empresa, p_clave) is not null), jsonb_build_object('ocupado', true));
end $$;
create or replace function public.fel_envios_whatsapp_guardia() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'FEL_APPEND_ONLY: envios_whatsapp no admite borrados'; end if;
  if (new.id, new.empresa_id, new.documento_id, new.operacion_id, new.telefono, new.origen, new.proveedor, new.clave_idempotencia, new.solicitado_por, new.creado_en)
     is distinct from (old.id, old.empresa_id, old.documento_id, old.operacion_id, old.telefono, old.origen, old.proveedor, old.clave_idempotencia, old.solicitado_por, old.creado_en) then
    raise exception 'FEL_APPEND_ONLY: de un envío solo cambian el estado y el resultado';
  end if;
  if new.estado is distinct from old.estado and not (
          (old.estado = 'solicitado' and new.estado in ('aceptado', 'rechazado', 'fallido'))
       or (old.estado = 'fallido'    and new.estado = 'solicitado')
       or (old.estado = 'aceptado'   and new.estado in ('enviado', 'entregado', 'leido', 'no_entregado'))
       or (old.estado = 'enviado'    and new.estado in ('entregado', 'leido', 'no_entregado'))
       or (old.estado = 'entregado'  and new.estado = 'leido')) then
    raise exception 'FEL_ESTADO_INVALIDO: un envío % no puede pasar a %', old.estado, new.estado;
  end if;
  return new;
end $$;
alter table public.envios_whatsapp drop constraint if exists envios_whatsapp_una_certificacion;
alter table public.envios_whatsapp drop constraint if exists envios_whatsapp_digifact_op_fkey;
alter table public.envios_whatsapp drop column if exists digifact_operacion_id;
alter table public.envios_whatsapp alter column operacion_id set not null;
commit;
