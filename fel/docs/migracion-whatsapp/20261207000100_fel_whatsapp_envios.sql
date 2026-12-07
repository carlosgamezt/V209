-- NEXA FEL · envío de facturas por WhatsApp (Cloud API de Meta). Mismo diseño que el correo propio (docs/migracion-correo): el servidor envía, la base guarda el historial.
-- ESTADO: PROPUESTA. Vive FUERA de supabase/migrations a propósito: ninguna etapa de publicación la aplica. Las pruebas la aplican sobre una copia de las migraciones (PGlite).
-- Aplicarla en un Supabase real (nexa-fel-test o producción) exige autorización expresa. Aditiva e idempotente: no modifica tablas ni funciones existentes. Reversión: reversion-whatsapp.sql.
-- Qué guarda: quién pidió el envío, a qué teléfono (lo necesita el historial y el reenvío), cuándo y el estado que informó Meta (enviado, entregado, leído, fallido).
-- Qué NO guarda: ni el texto del mensaje, ni el PDF (se lee de artefactos_documento al enviar y no se copia), ni el token de Meta.

-- ============================================================ permisos nuevos
insert into public.permisos_catalogo (codigo, descripcion) values
  ('whatsapp.ver',      'Ver el historial de envíos de facturas por WhatsApp'),
  ('whatsapp.enviar',   'Enviar por WhatsApp una factura certificada'),
  ('whatsapp.reenviar', 'Reenviar por WhatsApp una factura certificada que ya se envió')
on conflict (codigo) do nothing;
insert into public.rol_permisos (rol, permiso)
select r.rol, p.codigo from (values ('propietario'), ('administrador')) r(rol), public.permisos_catalogo p
 where p.codigo in ('whatsapp.ver', 'whatsapp.enviar', 'whatsapp.reenviar')
on conflict do nothing;
insert into public.rol_permisos (rol, permiso) values ('emisor', 'whatsapp.ver'), ('emisor', 'whatsapp.enviar'), ('lector', 'whatsapp.ver') on conflict do nothing;

-- ============================================================ historial de envíos
create table if not exists public.envios_whatsapp (
  id                   uuid primary key default gen_random_uuid(),
  empresa_id           uuid not null,
  documento_id         uuid not null,
  operacion_id         uuid not null,   -- la certificación de la que sale el PDF adjunto
  telefono             text not null check (telefono ~ '^[1-9][0-9]{7,14}$'),   -- E.164 sin «+» (502XXXXXXXX)
  origen               text not null check (origen in ('manual', 'reenvio', 'automatico')),
  -- solicitado: registrado ANTES de hablar con Meta · aceptado: Meta devolvió el identificador del mensaje · enviado/entregado/leido: lo confirma Meta por el webhook
  -- rechazado: Meta rechazó la solicitud (número no válido, plantilla no aprobada…) · fallido: corte, tiempo agotado o error de Meta (resultado incierto: se reintenta con la MISMA clave)
  -- no_entregado: Meta informó que no pudo entregarlo (p. ej. el número no tiene WhatsApp)
  estado               text not null default 'solicitado' check (estado in ('solicitado', 'aceptado', 'enviado', 'entregado', 'leido', 'rechazado', 'fallido', 'no_entregado')),
  proveedor            text not null check (proveedor in ('meta', 'simulado')),
  proveedor_mensaje_id text check (proveedor_mensaje_id is null or length(proveedor_mensaje_id) between 1 and 200),
  error_codigo         text check (error_codigo is null or length(error_codigo) between 1 and 60),
  clave_idempotencia   text not null check (length(clave_idempotencia) between 8 and 200),
  solicitado_por       uuid,            -- nulo en el envío automático
  creado_en            timestamptz not null default now(),
  resuelto_en          timestamptz,
  estado_en            timestamptz,     -- cuándo informó Meta el último estado (webhook)
  foreign key (documento_id, empresa_id) references public.documentos (id, empresa_id),
  foreign key (operacion_id, empresa_id) references public.operaciones_fiscales (id, empresa_id),
  unique (empresa_id, clave_idempotencia),
  check ((estado = 'solicitado') = (resuelto_en is null))
);
-- Un documento no se envía dos veces al mismo teléfono sin pasar por el REENVÍO: lo garantiza la base.
create unique index if not exists envios_whatsapp_uno_por_telefono on public.envios_whatsapp (empresa_id, documento_id, telefono)
  where origen <> 'reenvio' and estado in ('solicitado', 'aceptado', 'enviado', 'entregado', 'leido');
create index if not exists envios_whatsapp_documento_idx on public.envios_whatsapp (empresa_id, documento_id, creado_en desc);
create index if not exists envios_whatsapp_mensaje_idx on public.envios_whatsapp (proveedor_mensaje_id) where proveedor_mensaje_id is not null;

-- Solo cambian el estado y el resultado; nada se borra; el estado solo avanza.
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
revoke all on function public.fel_envios_whatsapp_guardia() from public, anon, authenticated, service_role;
drop trigger if exists envios_whatsapp_guardia on public.envios_whatsapp;
create trigger envios_whatsapp_guardia before update or delete on public.envios_whatsapp for each row execute function public.fel_envios_whatsapp_guardia();

-- ============================================================ RLS: la app solo LEE lo de su empresa; escribe el servidor
alter table public.envios_whatsapp enable row level security;
grant select on public.envios_whatsapp to authenticated;
drop policy if exists envios_whatsapp_leer on public.envios_whatsapp;
create policy envios_whatsapp_leer on public.envios_whatsapp for select to authenticated using (public.fel_tiene_permiso(empresa_id, 'whatsapp.ver'));
revoke delete, truncate on public.envios_whatsapp from service_role;

-- ============================================================ lectura del documento para el mensaje (teléfono del cliente incluido); solo el servidor
create or replace function public.fel_sys_doc_whatsapp(p_empresa uuid, p_doc uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select (select to_jsonb(t) from (select d.id, d.estado_fiscal, d.serie, d.numero_fiscal, coalesce(d.total, d.base_imponible)::text as total, d.moneda,
           c.nombre as cliente_nombre, c.telefono as cliente_telefono, e.nombre_comercial, e.razon_social, e.telefono as empresa_telefono
    from public.documentos d join public.empresas e on e.id = d.empresa_id left join public.clientes c on c.id = d.cliente_id and c.empresa_id = d.empresa_id
    where d.id = p_doc and d.empresa_id = p_empresa) t)
$$;
-- Estado informado por Meta (webhook firmado). Solo avanza; repetido o fuera de orden = sin cambios. Idempotente.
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
revoke all on function public.fel_sys_doc_whatsapp(uuid, uuid), public.fel_sys_whatsapp_estado(text, text, timestamptz, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then
    grant execute on function public.fel_sys_doc_whatsapp(uuid, uuid), public.fel_sys_whatsapp_estado(text, text, timestamptz, text) to nexa_sys;
    grant select, insert, update on public.envios_whatsapp to nexa_sys;
  end if;
end $$;
