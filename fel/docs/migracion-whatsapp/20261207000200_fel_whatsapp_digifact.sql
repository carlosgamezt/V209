-- NEXA FEL · WhatsApp (paso 53): enviar también las facturas certificadas con DIGIFACT TEST (7-dic-2026, primera prueba real de Carlos).
-- El paso 52 solo conocía la certificación simulada (operaciones_fiscales + artefactos_documento). Las de Digifact viven en digifact_operaciones + digifact_artefactos (migración 29).
-- ADITIVA: columna digifact_operacion_id (nula, FK compuesta por empresa), operacion_id pasa a admitir nulo con la regla «exactamente una de las dos», la guardia la incluye entre lo inmutable,
-- registrar acepta cualquiera de las dos certificaciones y fel_sys_whatsapp_pdf entrega el PDF de la certificación vigente (Digifact primero). Solo nexa_sys. Reversión: reversion-whatsapp-digifact.sql.
alter table public.envios_whatsapp add column if not exists digifact_operacion_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'envios_whatsapp_digifact_op_fkey') then
    alter table public.envios_whatsapp add constraint envios_whatsapp_digifact_op_fkey foreign key (digifact_operacion_id, empresa_id) references public.digifact_operaciones (id, empresa_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'envios_whatsapp_una_certificacion') then
    alter table public.envios_whatsapp add constraint envios_whatsapp_una_certificacion check (num_nonnulls(operacion_id, digifact_operacion_id) = 1);
  end if;
end $$;
alter table public.envios_whatsapp alter column operacion_id drop not null;
create or replace function public.fel_envios_whatsapp_guardia() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'FEL_APPEND_ONLY: envios_whatsapp no admite borrados'; end if;
  if (new.id, new.empresa_id, new.documento_id, new.operacion_id, new.digifact_operacion_id, new.telefono, new.origen, new.proveedor, new.clave_idempotencia, new.solicitado_por, new.creado_en)
     is distinct from (old.id, old.empresa_id, old.documento_id, old.operacion_id, old.digifact_operacion_id, old.telefono, old.origen, old.proveedor, old.clave_idempotencia, old.solicitado_por, old.creado_en) then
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
create or replace function public.fel_sys_whatsapp_registrar(p_empresa uuid, p_doc uuid, p_op uuid, p_telefono text, p_origen text, p_proveedor text, p_clave text, p_actor uuid default null, p_reintentar uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_sim uuid; v_dg uuid;
begin
  if p_reintentar is not null then
    update public.envios_whatsapp set estado = 'solicitado', error_codigo = null, resuelto_en = null where id = p_reintentar and empresa_id = p_empresa and estado = 'fallido' and clave_idempotencia = p_clave returning id into v_id;
    if v_id is null then raise exception 'FEL_ESTADO: el envío ya no se puede reintentar'; end if;
    return jsonb_build_object('id', v_id);
  end if;
  if not exists (select 1 from public.documentos where id = p_doc and empresa_id = p_empresa and estado_fiscal = 'certificado') then raise exception 'FEL_ESTADO: la factura no está certificada'; end if;
  -- p_op es la certificación de la que sale el PDF: simulada (operaciones_fiscales) o de Digifact TEST (digifact_operaciones certificada)
  if exists (select 1 from public.operaciones_fiscales where id = p_op and empresa_id = p_empresa and documento_id = p_doc) then v_sim := p_op;
  elsif exists (select 1 from public.digifact_operaciones where id = p_op and empresa_id = p_empresa and documento_id = p_doc and estado = 'certificada') then v_dg := p_op;
  else raise exception 'FEL_ESTADO: la certificación no corresponde a la factura'; end if;
  insert into public.envios_whatsapp (empresa_id, documento_id, operacion_id, digifact_operacion_id, telefono, origen, proveedor, clave_idempotencia, solicitado_por)
    values (p_empresa, p_doc, v_sim, v_dg, p_telefono, p_origen, p_proveedor, p_clave, case when p_origen = 'automatico' then null else p_actor end)
    on conflict do nothing returning id into v_id;
  if v_id is not null then return jsonb_build_object('id', v_id); end if;
  return coalesce((select jsonb_build_object('repetida', public.fel_sys_whatsapp_previa(p_empresa, p_clave)) where public.fel_sys_whatsapp_previa(p_empresa, p_clave) is not null), jsonb_build_object('ocupado', true));
end $$;
-- PDF de la certificación VIGENTE del documento: el de Digifact TEST si existe; si no, el de la certificación simulada. Contenido en base64 (viaja como JSON por la delegación).
create or replace function public.fel_sys_whatsapp_pdf(p_empresa uuid, p_doc uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('fuente', 'digifact', 'operacion_id', a.operacion_id, 'sha256', a.sha256, 'contenido_b64', encode(a.contenido, 'base64'))
       from public.digifact_artefactos a join public.digifact_operaciones o on o.id = a.operacion_id and o.empresa_id = a.empresa_id
      where a.empresa_id = p_empresa and a.documento_id = p_doc and a.tipo = 'pdf' and o.estado = 'certificada' order by a.creado_en desc limit 1),
    (select jsonb_build_object('fuente', 'simulado', 'operacion_id', a.operacion_id, 'sha256', a.sha256, 'contenido_b64', encode(a.contenido, 'base64'))
       from public.artefactos_documento a join public.operaciones_fiscales o on o.id = a.operacion_id and o.empresa_id = a.empresa_id
      where a.empresa_id = p_empresa and a.documento_id = p_doc and a.tipo = 'pdf' and o.tipo = 'certificacion' and o.estado = 'confirmada_exitosa' order by o.iniciada_en desc limit 1))
$$;
revoke all on function public.fel_sys_whatsapp_pdf(uuid, uuid) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then grant execute on function public.fel_sys_whatsapp_pdf(uuid, uuid) to nexa_sys; end if;
end $$;
