-- M-X · Correo de facturas: destinatarios de PRUEBA por empresa, proveedor de correo POR EMPRESA y estado de entrega (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización).
-- Sustituye las listas cerradas del ENTORNO (FEL_CORREO_DESTINATARIOS, FEL_DIGIFACT_CORREO_DESTINATARIOS), que obligaban a redesplegar, por una lista administrable por empresa. El entorno queda como semilla/tope de compatibilidad.
-- Sin dependencias de Supabase Auth (como M-V1): se carga igual en PGlite. Orden en la cadena completa: DESPUÉS de M-D y ANTES de M-I (M-I genera `fel_ses_correo_*` y M-N genera `api.correo_*` a partir de las `fel_op_correo_*`);
-- el correo (docs/migracion-correo) va antes que M-X: si `envios_correo` no existe, la parte de estado de entrega se omite sin error.
-- Aditiva, idempotente en lo posible (create if not exists / create or replace), RLS por empresa, funciones SECURITY DEFINER con search_path vacío y privilegios explícitos:
--   · `fel_op_correo_*` (PERSONA: p_actor/p_empresa; permiso verificado dentro): solo service_role aquí; M-I les genera `fel_ses_correo_*` (identidad de sesión) y M-N `api.correo_*` (aal2 para las que cambian algo: ver nota al final).
--   · `fel_sys_correo_*` (SISTEMA: la empresa llega ya verificada): solo nexa_sys; los envoltorios de transición `fel_ses_sys_correo_*` solo nexa_app (se crean si existe M-G).
-- Permisos NUEVOS (los existentes no cambian): `correos.destinatarios_prueba` y `correos.configurar` → propietario y administrador de empresa. Plataforma accede por el acceso excepcional existente (M-C); no se crea función `fel_pla_` en este paso.

insert into public.permisos_catalogo (codigo, descripcion) values
  ('correos.destinatarios_prueba', 'Ver, agregar y quitar los destinatarios de prueba del correo de facturas de la empresa'),
  ('correos.configurar',          'Elegir el proveedor del correo de facturas de la empresa (Digifact, Resend o ninguno), la dirección de respuesta y el envío automático')
on conflict (codigo) do nothing;
insert into public.rol_permisos (rol, permiso)
select r.rol, p.codigo from (values ('propietario'), ('administrador')) r(rol), (values ('correos.destinatarios_prueba'), ('correos.configurar')) p(codigo)
on conflict do nothing;

-- ============================================================ destinatarios de prueba (por empresa)
create table if not exists public.correo_destinatarios_prueba (
  id            uuid primary key default gen_random_uuid(),
  empresa_id    uuid not null references public.empresas (id),
  destinatario  text not null check (destinatario = lower(destinatario) and length(destinatario) between 5 and 254 and (
                  destinatario ~ '^[^[:space:][:cntrl:]@<>,;''"()\[\]\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$' or destinatario ~ '^@[a-z0-9.-]{1,190}\.[a-z]{2,24}$') and destinatario !~ '\.\.'),   -- correo exacto o «@dominio»
  activo        boolean not null default true,
  agregado_por  uuid not null,
  agregado_en   timestamptz not null default now(),
  baja_por      uuid,
  baja_en       timestamptz,
  check ((activo and baja_en is null and baja_por is null) or (not activo and baja_en is not null and baja_por is not null))
);
-- un destinatario activo por empresa; la baja es LÓGICA (queda el rastro) y se puede volver a agregar
create unique index if not exists correo_dest_prueba_uno_activo on public.correo_destinatarios_prueba (empresa_id, destinatario) where activo;
create index if not exists correo_dest_prueba_empresa_idx on public.correo_destinatarios_prueba (empresa_id, agregado_en desc);
create or replace function public.fel_correo_dest_guardia() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'FEL_APPEND_ONLY: los destinatarios de prueba no se borran: se dan de baja'; end if;
  if (new.id, new.empresa_id, new.destinatario, new.agregado_por, new.agregado_en) is distinct from (old.id, old.empresa_id, old.destinatario, old.agregado_por, old.agregado_en) or (old.activo = false and new.activo = true) then
    raise exception 'FEL_APPEND_ONLY: de un destinatario de prueba solo cambia la baja';
  end if;
  return new;
end $$;
revoke all on function public.fel_correo_dest_guardia() from public, anon, authenticated, service_role;
drop trigger if exists correo_dest_guardia on public.correo_destinatarios_prueba;
create trigger correo_dest_guardia before update or delete on public.correo_destinatarios_prueba for each row execute function public.fel_correo_dest_guardia();
alter table public.correo_destinatarios_prueba enable row level security;
revoke all on public.correo_destinatarios_prueba from public, anon, authenticated;
grant select on public.correo_destinatarios_prueba to authenticated;
drop policy if exists correo_dest_prueba_leer on public.correo_destinatarios_prueba;
create policy correo_dest_prueba_leer on public.correo_destinatarios_prueba for select to authenticated using (public.fel_tiene_permiso(empresa_id, 'correos.destinatarios_prueba'));   -- solo su empresa y solo con el permiso; nadie escribe por tabla

-- ============================================================ configuración del correo POR EMPRESA (sin fila = rigen las variables de entorno antiguas; interruptor por defecto: ninguno)
create table if not exists public.correo_config_empresa (
  empresa_id          uuid primary key references public.empresas (id),
  proveedor           text not null default 'ninguno' check (proveedor in ('ninguno', 'digifact', 'resend', 'ambos')),
  reply_to            text check (reply_to is null or (reply_to = lower(reply_to) and length(reply_to) <= 254 and reply_to ~ '^[^[:space:][:cntrl:]@<>,;''"()\[\]\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$')),
  automatico          boolean not null default false,        -- envío automático tras certificar: apagado por defecto
  ambos_confirmado_por uuid,                                  -- «ambos» (Digifact Y Resend para la misma factura) exige confirmación expresa y queda registrada
  ambos_confirmado_en  timestamptz,
  actualizado_por     uuid not null,
  actualizado_en      timestamptz not null default now(),
  check ((proveedor = 'ambos') = (ambos_confirmado_por is not null))
);
alter table public.correo_config_empresa enable row level security;
revoke all on public.correo_config_empresa from public, anon, authenticated;
grant select on public.correo_config_empresa to authenticated;
drop policy if exists correo_config_leer on public.correo_config_empresa;
create policy correo_config_leer on public.correo_config_empresa for select to authenticated using (public.fel_tiene_permiso(empresa_id, 'correos.configurar') or public.fel_tiene_permiso(empresa_id, 'correos.destinatarios_prueba'));

-- ============================================================ estado de entrega (solo si existe el historial de envíos)
do $$ begin
  if to_regclass('public.envios_correo') is null then raise notice 'M-X: envios_correo no existe: se omite el estado de entrega'; return; end if;
  alter table public.envios_correo add column if not exists entrega_en timestamptz;   -- cuándo lo confirmó el proveedor (webhook); Digifact NUNCA lo confirma
  alter table public.envios_correo drop constraint if exists envios_correo_estado_check;
  alter table public.envios_correo add constraint envios_correo_estado_check check (estado in ('solicitado', 'aceptado', 'entregado', 'rechazado', 'fallido', 'rebotado'));
  execute $f$create or replace function public.fel_envios_correo_guardia() returns trigger language plpgsql set search_path = '' as $g$
    begin
      if tg_op = 'DELETE' then raise exception 'FEL_APPEND_ONLY: envios_correo no admite borrados'; end if;
      if (new.id, new.empresa_id, new.documento_id, new.operacion_id, new.destinatario, new.origen, new.proveedor, new.clave_idempotencia, new.solicitado_por, new.creado_en)
         is distinct from (old.id, old.empresa_id, old.documento_id, old.operacion_id, old.destinatario, old.origen, old.proveedor, old.clave_idempotencia, old.solicitado_por, old.creado_en) then
        raise exception 'FEL_APPEND_ONLY: de un envío solo cambian el estado y el resultado';
      end if;
      if new.estado = old.estado then return new; end if;
      if not ((old.estado = 'solicitado' and new.estado in ('aceptado', 'rechazado', 'fallido'))
           or (old.estado = 'fallido'    and new.estado = 'solicitado')
           or (old.estado = 'aceptado'   and new.estado in ('entregado', 'rebotado'))) then
        raise exception 'FEL_ESTADO_INVALIDO: un envío % no puede pasar a %', old.estado, new.estado;
      end if;
      return new;
    end $g$ $f$;
end $$;

-- ============================================================ SISTEMA (solo nexa_sys): la empresa llega ya verificada
-- Ambiente y configuración de la empresa en una sola lectura. PRODUCCION solo si la empresa tiene un canal de producción HABILITADO (hoy la base lo impide); todo lo demás es TEST.
create or replace function public.fel_sys_correo_contexto(p_empresa uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ambiente', case when exists (select 1 from public.empresa_canales c where c.empresa_id = p_empresa and c.habilitado and c.ambiente = 'produccion') then 'PRODUCCION' else 'TEST' end,
    'proveedor', coalesce(k.proveedor, 'ninguno'), 'fijado', k.empresa_id is not null, 'reply_to', k.reply_to, 'automatico', coalesce(k.automatico, false))
  from (select 1) x left join public.correo_config_empresa k on k.empresa_id = p_empresa
$$;
-- ¿Está el correo (en minúsculas) entre los destinatarios de prueba ACTIVOS de la empresa? Correo exacto o @dominio. La lista no sale de la base: solo el sí/no.
create or replace function public.fel_sys_correo_dest_permite(p_empresa uuid, p_correo text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.correo_destinatarios_prueba d where d.empresa_id = p_empresa and d.activo
                   and (d.destinatario = lower(btrim(p_correo)) or (left(d.destinatario, 1) = '@' and d.destinatario = substr(lower(btrim(p_correo)), position('@' in lower(btrim(p_correo))))))
                   and position('@' in lower(btrim(p_correo))) > 1)
$$;
-- Webhook del proveedor (ya verificado su firma por el servidor): aceptado → entregado | rebotado. Idempotente (repetir no cambia nada); un evento tardío no retrocede un estado final. Sin empresa: el identificador del proveedor es único.
create or replace function public.fel_sys_correo_entrega(p_proveedor_mensaje_id text, p_evento text, p_ocurrido timestamptz default now()) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_e record; v_nuevo text;
begin
  if p_evento not in ('entregado', 'rebotado') then raise exception 'FEL_REGLA: evento de entrega no válido'; end if;
  if to_regclass('public.envios_correo') is null then return jsonb_build_object('aplicado', false, 'motivo', 'sin_historial'); end if;
  select * into v_e from public.envios_correo where proveedor_mensaje_id = p_proveedor_mensaje_id and proveedor <> 'simulado' for update;
  if not found then return jsonb_build_object('aplicado', false, 'motivo', 'desconocido'); end if;
  if v_e.estado = p_evento then return jsonb_build_object('aplicado', false, 'motivo', 'repetido', 'estado', v_e.estado); end if;
  if v_e.estado <> 'aceptado' then return jsonb_build_object('aplicado', false, 'motivo', 'estado_final', 'estado', v_e.estado); end if;
  v_nuevo := p_evento;
  update public.envios_correo set estado = v_nuevo, entrega_en = coalesce(p_ocurrido, now()), error_codigo = case when v_nuevo = 'rebotado' then 'rebotado' else error_codigo end where id = v_e.id;
  perform public.fel_auditar(v_e.empresa_id, null, 'correo.' || v_nuevo, 'documento', v_e.documento_id::text, jsonb_build_object('envio', v_e.id, 'proveedor', v_e.proveedor), 'fel-webhook-correo');
  return jsonb_build_object('aplicado', true, 'estado', v_nuevo);
end $$;
revoke all on function public.fel_sys_correo_contexto(uuid), public.fel_sys_correo_dest_permite(uuid, text), public.fel_sys_correo_entrega(text, text, timestamptz) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then
    grant execute on function public.fel_sys_correo_contexto(uuid), public.fel_sys_correo_dest_permite(uuid, text), public.fel_sys_correo_entrega(text, text, timestamptz) to nexa_sys;
  end if;
  -- envoltorios de TRANSICIÓN (identidad por token de sesión, igual que M-V): solo si existe M-G (fel__sesion_empresa); solo los ejecuta nexa_app. El webhook NO lleva sesión: no tiene envoltorio.
  if to_regprocedure('public.fel__sesion_empresa(text)') is not null then
    execute $f$create or replace function public.fel_ses_sys_correo_contexto(p_sesion text) returns jsonb language plpgsql security definer set search_path = '' as $b$
      declare e uuid; begin select o_empresa into e from public.fel__sesion_empresa(p_sesion); return public.fel_sys_correo_contexto(p_empresa := e); end $b$ $f$;
    execute $f$create or replace function public.fel_ses_sys_correo_dest_permite(p_sesion text, p_correo text) returns boolean language plpgsql security definer set search_path = '' as $b$
      declare e uuid; begin select o_empresa into e from public.fel__sesion_empresa(p_sesion); return public.fel_sys_correo_dest_permite(p_empresa := e, p_correo := p_correo); end $b$ $f$;
    revoke all on function public.fel_ses_sys_correo_contexto(text), public.fel_ses_sys_correo_dest_permite(text, text) from public, anon, authenticated;
  end if;
end $$;

-- ============================================================ PERSONA (permiso verificado dentro; empresa de la sesión vía M-I/M-N)
create or replace function public.fel_op_correo_destinatarios_listar(p_actor uuid, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  return jsonb_build_object('maximo', 50, 'destinatarios', coalesce((select jsonb_agg(to_jsonb(t) order by t.agregado_en desc, t.id) from (
    select d.id, d.destinatario, d.agregado_en, coalesce((select p.nombre from public.perfiles p where p.user_id = d.agregado_por), (select u.email::text from auth.users u where u.id = d.agregado_por)) as agregado_por_nombre from public.correo_destinatarios_prueba d where d.empresa_id = p_empresa and d.activo) t), '[]'::jsonb));   -- el nombre de la persona o, si aún no tiene perfil, su correo de acceso (lo ve solo quien administra la lista)
end $$;
create or replace function public.fel_op_correo_destinatario_agregar(p_actor uuid, p_empresa uuid, p_destinatario text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_d text := lower(btrim(coalesce(p_destinatario, ''))); v_id uuid;
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  if v_d = '' or length(v_d) > 254 or not (v_d ~ '^[^[:space:][:cntrl:]@<>,;''"()\[\]\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$' or v_d ~ '^@[a-z0-9.-]{1,190}\.[a-z]{2,24}$') or v_d ~ '\.\.' then raise exception 'FEL_REGLA: escribe un correo válido o un dominio con @ (por ejemplo @empresa.com)'; end if;
  perform pg_advisory_xact_lock(hashtextextended('correo_dest_prueba:' || p_empresa::text, 0));   -- el tope de 50 no se rebasa con altas simultáneas
  if exists (select 1 from public.correo_destinatarios_prueba where empresa_id = p_empresa and activo and destinatario = v_d) then raise exception 'FEL_REGLA: ese destinatario ya está en la lista'; end if;
  if (select count(*) from public.correo_destinatarios_prueba where empresa_id = p_empresa and activo) >= 50 then raise exception 'FEL_REGLA: la lista admite hasta 50 destinatarios de prueba: quita alguno antes de agregar otro'; end if;
  insert into public.correo_destinatarios_prueba (empresa_id, destinatario, agregado_por) values (p_empresa, v_d, p_actor) returning id into v_id;
  perform public.fel_auditar(p_empresa, p_actor, 'correo.destinatario_prueba_agregado', 'correo_destinatario_prueba', v_id::text, jsonb_build_object('tipo', case when left(v_d, 1) = '@' then 'dominio' else 'correo' end, 'destinatario', case when left(v_d, 1) = '@' then v_d else left(v_d, 1) || '***' || substr(v_d, position('@' in v_d)) end));
  return jsonb_build_object('id', v_id);
end $$;
create or replace function public.fel_op_correo_destinatario_quitar(p_actor uuid, p_empresa uuid, p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_d text;
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  update public.correo_destinatarios_prueba set activo = false, baja_por = p_actor, baja_en = now() where id = p_id and empresa_id = p_empresa and activo returning destinatario into v_d;   -- la empresa filtra: no se toca la de otra
  if v_d is null then raise exception 'FEL_NO_ENCONTRADO: destinatario no encontrado'; end if;
  perform public.fel_auditar(p_empresa, p_actor, 'correo.destinatario_prueba_quitado', 'correo_destinatario_prueba', p_id::text, jsonb_build_object('tipo', case when left(v_d, 1) = '@' then 'dominio' else 'correo' end));
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.fel_op_correo_config_leer(p_actor uuid, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not ('correos.configurar' = any (public.fel_permisos_efectivos(p_empresa, p_actor)) or 'correos.destinatarios_prueba' = any (public.fel_permisos_efectivos(p_empresa, p_actor))) then raise exception 'FEL_NO_AUTORIZADO: no tienes permiso para esta operación'; end if;
  return public.fel_sys_correo_contexto(p_empresa);
end $$;
create or replace function public.fel_op_correo_config_guardar(p_actor uuid, p_empresa uuid, p_proveedor text, p_reply_to text, p_automatico boolean, p_confirma_ambos boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_r text := nullif(lower(btrim(coalesce(p_reply_to, ''))), '');
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.configurar');
  if p_proveedor is null or p_proveedor not in ('ninguno', 'digifact', 'resend', 'ambos') then raise exception 'FEL_REGLA: proveedor de correo no válido'; end if;
  if p_proveedor = 'ambos' and p_confirma_ambos is not true then raise exception 'FEL_REGLA: enviar con Digifact y con Resend la misma factura exige confirmación expresa'; end if;
  if v_r is not null and (length(v_r) > 254 or v_r !~ '^[^[:space:][:cntrl:]@<>,;''"()\[\]\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$' or v_r ~ '\.\.') then raise exception 'FEL_REGLA: la dirección de respuesta no es válida'; end if;
  insert into public.correo_config_empresa (empresa_id, proveedor, reply_to, automatico, ambos_confirmado_por, ambos_confirmado_en, actualizado_por)
  values (p_empresa, p_proveedor, v_r, coalesce(p_automatico, false), case when p_proveedor = 'ambos' then p_actor end, case when p_proveedor = 'ambos' then now() end, p_actor)
  on conflict (empresa_id) do update set proveedor = excluded.proveedor, reply_to = excluded.reply_to, automatico = excluded.automatico, ambos_confirmado_por = excluded.ambos_confirmado_por, ambos_confirmado_en = excluded.ambos_confirmado_en, actualizado_por = p_actor, actualizado_en = now();
  perform public.fel_auditar(p_empresa, p_actor, 'correo.config_guardada', 'correo_config', p_empresa::text, jsonb_build_object('proveedor', p_proveedor, 'automatico', coalesce(p_automatico, false), 'reply_to', v_r is not null));
  return public.fel_sys_correo_contexto(p_empresa);
end $$;
-- Importar VARIOS destinatarios de una vez (pegar una lista): cada elemento pasa por la MISMA validación y deja SU auditoría que un alta individual; un elemento inválido o repetido NO impide los demás.
-- Hasta 100 elementos por llamada; el tope de 50 activos por empresa sigue rigiendo (lo que no cabe se rechaza con motivo). Devuelve el resultado por elemento (solo al administrador que lo pegó) y deja una auditoría-resumen.
create or replace function public.fel_op_correo_destinatarios_importar(p_actor uuid, p_empresa uuid, p_lista text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_x text; v_res jsonb := '[]'::jsonb; v_ok integer := 0; v_mal integer := 0; v_msg text; v_n integer := 0;
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  if p_lista is null or coalesce(array_length(p_lista, 1), 0) = 0 then raise exception 'FEL_REGLA: pega al menos un correo o dominio'; end if;
  if array_length(p_lista, 1) > 100 then raise exception 'FEL_REGLA: se pueden importar hasta 100 elementos por vez'; end if;
  foreach v_x in array p_lista loop
    v_n := v_n + 1; v_msg := null;
    begin
      perform public.fel_op_correo_destinatario_agregar(p_actor, p_empresa, v_x);   -- mismo camino que el alta individual (validación, tope, duplicado, auditoría)
      v_ok := v_ok + 1;
    exception when others then
      v_mal := v_mal + 1; v_msg := regexp_replace(sqlerrm, '^FEL_[A-Z_]+:\s*', '');
    end;
    v_res := v_res || jsonb_build_array(jsonb_build_object('valor', left(regexp_replace(coalesce(v_x, ''), '[[:cntrl:]]', ' ', 'g'), 120), 'ok', v_msg is null, 'motivo', v_msg));
  end loop;
  perform public.fel_auditar(p_empresa, p_actor, 'correo.destinatarios_importados', 'correo_destinatario_prueba', p_empresa::text, jsonb_build_object('recibidos', v_n, 'agregados', v_ok, 'rechazados', v_mal));
  return jsonb_build_object('agregados', v_ok, 'rechazados', v_mal, 'resultados', v_res);
end $$;
-- Historial VISIBLE (auditoría de la lista): quién agregó o quitó qué y cuándo, incluidos los quitados (la baja es lógica: el rastro se conserva). Últimos 100 movimientos; solo con el permiso de administrar.
create or replace function public.fel_op_correo_destinatarios_historial(p_actor uuid, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  return jsonb_build_object('movimientos', coalesce((select jsonb_agg(to_jsonb(t) order by t.cuando desc, t.id) from (
    select d.id, d.destinatario, d.activo, d.agregado_en, d.baja_en, coalesce(d.baja_en, d.agregado_en) as cuando,
           coalesce((select p.nombre from public.perfiles p where p.user_id = d.agregado_por), (select u.email::text from auth.users u where u.id = d.agregado_por)) as agregado_por_nombre,
           coalesce((select p.nombre from public.perfiles p where p.user_id = d.baja_por), (select u.email::text from auth.users u where u.id = d.baja_por)) as baja_por_nombre
      from public.correo_destinatarios_prueba d where d.empresa_id = p_empresa order by coalesce(d.baja_en, d.agregado_en) desc, d.id limit 100) t), '[]'::jsonb));
end $$;
revoke all on function public.fel_op_correo_destinatarios_listar(uuid, uuid), public.fel_op_correo_destinatario_agregar(uuid, uuid, text), public.fel_op_correo_destinatario_quitar(uuid, uuid, uuid),
  public.fel_op_correo_destinatarios_importar(uuid, uuid, text[]), public.fel_op_correo_destinatarios_historial(uuid, uuid),
  public.fel_op_correo_config_leer(uuid, uuid), public.fel_op_correo_config_guardar(uuid, uuid, text, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.fel_op_correo_destinatarios_listar(uuid, uuid), public.fel_op_correo_destinatario_agregar(uuid, uuid, text), public.fel_op_correo_destinatario_quitar(uuid, uuid, uuid),
  public.fel_op_correo_destinatarios_importar(uuid, uuid, text[]), public.fel_op_correo_destinatarios_historial(uuid, uuid),
  public.fel_op_correo_config_leer(uuid, uuid), public.fel_op_correo_config_guardar(uuid, uuid, text, text, boolean, boolean) to service_role;
-- NOTA para M-N: agregar 'correo_destinatario_agregar', 'correo_destinatario_quitar', 'correo_destinatarios_importar' y 'correo_config_guardar' a su lista v_aal2 (operaciones sensibles: exigen MFA real). El historial es solo lectura.
