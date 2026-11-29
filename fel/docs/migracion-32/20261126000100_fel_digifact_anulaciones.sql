-- NEXA FEL · PROPUESTA de migración 32 (NO aplicada, NO está en supabase/migrations): almacén persistente de las ANULACIONES de Digifact TEST.
-- ADITIVA: crea 1 tabla, 1 disparador y 2 funciones; no modifica ninguna tabla, función, política ni dato existente. Requiere la migración 29 (digifact_operaciones) y la 28.
-- Una anulación = un intento de anular el DTE certificado en TEST de UN documento. Garantías EN LA BASE (no solo en el código):
--  · una sola anulación que bloquea por documento (anulando / desconocida / anulada): doble clic o dos procesos = la misma operación;
--  · el documento pasa a «anulacion_solicitada» en el MISMO paso que se escribe «anulando» (escritura previa), y solo por la ruta de estados existente (fel__fiscal_cambiar);
--  · «anulada» ⇒ documento ANULADO; «rechazada» / «no_enviada» ⇒ vuelve a CERTIFICADO (con el motivo del rechazo en su historial); «desconocida» ⇒ sigue bloqueado hasta conciliar;
--  · la identidad de la anulación no cambia, nada se borra, y una anulación cerrada (anulada / rechazada / no_enviada) ya no se modifica;
--  · aislamiento por empresa: claves foráneas compuestas con empresa_id. Sin privilegios para anon, authenticated ni service_role.
-- PRIVILEGIOS (modelo vigente R2/R3; ver el bloque final): nexa_sys EJECUTA las dos funciones fel_sys_* (la empresa llega ya verificada por nexa-sys desde el JWT de la persona y el actor sale del `sub` de ese JWT: la delegación lo inyecta);
-- nexa_app solo LEE la tabla (como digifact_operaciones: el servicio la lee con SQL acotado por empresa) y no ejecuta ninguna función de esta migración. Los privilegios solo se conceden si el rol existe: ORDEN DE LA CADENA = después de M-E (M-E no conoce esta tabla).
-- No guarda credenciales ni tokens. Reversión: reversion-32.sql (se niega si ya hay anulaciones). Prueba: prueba-32.sql (estructura, privilegios por rol y recorrido como nexa_sys).
do $$ begin
  if to_regclass('public.digifact_operaciones') is null then raise exception 'PRECONDICIÓN 32: falta la migración 29 (digifact_operaciones)' using errcode = 'P0001'; end if;
  if to_regclass('public.digifact_anulaciones') is not null or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('fel_digifact_anul_guarda', 'fel_sys_digifact_anulacion_iniciar', 'fel_sys_digifact_anulacion_cerrar')) then
    raise exception 'PRECONDICIÓN 32: ya existen objetos de la migración 32; no se vuelve a aplicar' using errcode = 'P0001'; end if;
end $$;

create table public.digifact_anulaciones (
  id                    uuid primary key,
  empresa_id            uuid not null references public.empresas (id),
  documento_id          uuid not null,
  operacion_cert_id     uuid not null,
  autorizacion          text not null check (autorizacion ~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$'),
  nit_receptor          text not null check (nit_receptor ~ '^(CF|[0-9]{1,13}|[0-9]{1,11}K)$'),
  fecha_emision         text not null check (fecha_emision ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$'),
  motivo                text not null check (length(btrim(motivo)) between 3 and 200),
  estado                text not null check (estado in ('anulando','anulada','rechazada','desconocida','no_enviada')),
  creada_ms             bigint not null check (creada_ms > 0),
  actualizada_ms        bigint not null check (actualizada_ms >= creada_ms),
  actor_id              uuid not null,
  intentos_conciliacion integer not null default 0 check (intentos_conciliacion >= 0),
  resultado             jsonb check (resultado is null or jsonb_typeof(resultado) = 'object'),
  unique (id, empresa_id),
  foreign key (documento_id, empresa_id) references public.documentos (id, empresa_id),
  foreign key (operacion_cert_id, empresa_id) references public.digifact_operaciones (id, empresa_id)
);
create unique index digifact_anul_una_que_bloquea_uq on public.digifact_anulaciones (empresa_id, documento_id) where estado in ('anulando','desconocida','anulada');
create index digifact_anul_documento_idx on public.digifact_anulaciones (empresa_id, documento_id, creada_ms);

create function public.fel_digifact_anul_guarda() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'FEL_DIGIFACT: las anulaciones no se borran' using errcode = 'P0001'; end if;
  if tg_op = 'INSERT' then
    if new.estado <> 'anulando' or new.resultado is not null or new.intentos_conciliacion <> 0 then raise exception 'FEL_DIGIFACT: una anulación nueva solo puede crearse «anulando» y sin resultado' using errcode = 'P0001'; end if;
    return new;
  end if;
  if new.id is distinct from old.id or new.empresa_id is distinct from old.empresa_id or new.documento_id is distinct from old.documento_id or new.operacion_cert_id is distinct from old.operacion_cert_id
     or new.autorizacion is distinct from old.autorizacion or new.nit_receptor is distinct from old.nit_receptor or new.fecha_emision is distinct from old.fecha_emision or new.motivo is distinct from old.motivo
     or new.actor_id is distinct from old.actor_id or new.creada_ms is distinct from old.creada_ms then
    raise exception 'FEL_DIGIFACT: los datos de identidad de la anulación no se modifican' using errcode = 'P0001'; end if;
  if new.estado is distinct from old.estado then
    if not ((old.estado = 'anulando' and new.estado in ('no_enviada','desconocida','anulada','rechazada')) or (old.estado = 'desconocida' and new.estado in ('anulada','rechazada'))) then
      raise exception 'FEL_DIGIFACT: transición de anulación no permitida (% → %)', old.estado, new.estado using errcode = 'P0001'; end if;
  elsif old.estado <> 'desconocida' then raise exception 'FEL_DIGIFACT: la anulación en estado % ya no cambia', old.estado using errcode = 'P0001';
  end if;
  if new.actualizada_ms < old.actualizada_ms then raise exception 'FEL_DIGIFACT: la fecha de actualización no retrocede' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger digifact_anul_guarda before insert or update or delete on public.digifact_anulaciones for each row execute function public.fel_digifact_anul_guarda();
revoke all on function public.fel_digifact_anul_guarda() from public, anon, authenticated, service_role;
alter table public.digifact_anulaciones enable row level security;
revoke all on public.digifact_anulaciones from public, anon, authenticated, service_role;

-- ESCRITURA PREVIA: crea la anulación «anulando» y deja el documento en «anulacion_solicitada» en el mismo paso. Si ya hay una que bloquea, devuelve ESA (creada = false). No llama a nadie.
create function public.fel_sys_digifact_anulacion_iniciar(p_empresa uuid, p_id uuid, p_doc uuid, p_op_cert uuid, p_autorizacion text, p_nit text, p_fecha text, p_motivo text, p_actor uuid, p_ms bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.documentos; b public.digifact_anulaciones; o public.digifact_operaciones;
begin
  select * into d from public.documentos where id = p_doc and empresa_id = p_empresa for update;
  if not found then raise exception 'FEL_NO_ENCONTRADO: documento no encontrado'; end if;
  select * into b from public.digifact_anulaciones where empresa_id = p_empresa and documento_id = p_doc and estado in ('anulando','desconocida','anulada');
  if found then return jsonb_build_object('creada', false, 'id', b.id); end if;
  if d.estado_fiscal <> 'certificado' then raise exception 'FEL_REGLA: solo se anula un documento certificado (%)', d.estado_fiscal; end if;
  select * into o from public.digifact_operaciones where id = p_op_cert and empresa_id = p_empresa and documento_id = p_doc and estado = 'certificada';
  if not found or upper(coalesce(o.resultado ->> 'autorizacion', '')) <> upper(p_autorizacion) or upper(p_autorizacion) like 'SIM-%' then raise exception 'FEL_REGLA: el documento no tiene esa certificación de Digifact TEST'; end if;
  insert into public.digifact_anulaciones (id, empresa_id, documento_id, operacion_cert_id, autorizacion, nit_receptor, fecha_emision, motivo, estado, creada_ms, actualizada_ms, actor_id)
  values (p_id, p_empresa, p_doc, p_op_cert, upper(p_autorizacion), upper(p_nit), p_fecha, btrim(p_motivo), 'anulando', p_ms, p_ms, p_actor);
  perform public.fel__fiscal_cambiar(p_doc, p_empresa, 'anulacion_solicitada', p_actor, null, btrim(p_motivo));
  perform public.fel_auditar(p_empresa, p_actor, 'digifact_test.anulacion_registrada', 'documento', p_doc::text, jsonb_build_object('anulacion', p_id));
  return jsonb_build_object('creada', true, 'id', p_id);
end $$;
revoke all on function public.fel_sys_digifact_anulacion_iniciar(uuid, uuid, uuid, uuid, text, text, text, text, uuid, bigint) from public, anon, authenticated, service_role;

-- Compare-and-set de la anulación Y efecto en el documento, en un solo paso: anulada ⇒ ANULADO; rechazada / no_enviada ⇒ CERTIFICADO (motivo del rechazo en el historial); desconocida ⇒ sigue bloqueado. Devuelve false si el estado actual no estaba en p_desde.
create function public.fel_sys_digifact_anulacion_cerrar(p_empresa uuid, p_id uuid, p_desde text[], p_estado text, p_resultado jsonb, p_ms bigint, p_intentos integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare a public.digifact_anulaciones; d public.documentos;
begin
  select * into a from public.digifact_anulaciones where id = p_id and empresa_id = p_empresa for update;
  if not found then raise exception 'FEL_NO_ENCONTRADO: anulación no encontrada'; end if;
  if not (a.estado = any (p_desde)) then return false; end if;
  select * into d from public.documentos where id = a.documento_id and empresa_id = p_empresa for update;
  if p_estado is distinct from a.estado and d.estado_fiscal <> 'anulacion_solicitada' then raise exception 'FEL_REGLA: el documento no está en anulación solicitada (%)', d.estado_fiscal; end if;
  update public.digifact_anulaciones set estado = p_estado, resultado = coalesce(p_resultado, resultado), actualizada_ms = greatest(p_ms, actualizada_ms), intentos_conciliacion = coalesce(p_intentos, intentos_conciliacion) where id = p_id;
  if p_estado is distinct from a.estado then
    if p_estado = 'anulada' then perform public.fel__fiscal_cambiar(a.documento_id, p_empresa, 'anulado', a.actor_id, null, 'digifact_test');
    elsif p_estado in ('rechazada', 'no_enviada') then perform public.fel__fiscal_cambiar(a.documento_id, p_empresa, 'certificado', a.actor_id, null, left(coalesce(p_resultado ->> 'mensaje', p_resultado ->> 'codigo', 'digifact_test'), 200)); end if;
    perform public.fel_auditar(p_empresa, a.actor_id, 'digifact_test.anulacion_' || p_estado, 'documento', a.documento_id::text, jsonb_build_object('anulacion', p_id));
  end if;
  return true;
end $$;
revoke all on function public.fel_sys_digifact_anulacion_cerrar(uuid, uuid, text[], text, jsonb, bigint, integer) from public, anon, authenticated, service_role;

-- PRIVILEGIOS (solo si el rol existe; en una base sin los roles de la aplicación —p. ej. la de la demostración actual— no se concede nada y el propietario sigue siendo el único con acceso).
--  · nexa_sys: EXECUTE de las dos funciones (solo funciones fel_sys_*; sin privilegios de tabla: la prueba de nexa_sys sigue exigiendo la lista cerrada de tablas de servicio).
--  · nexa_app: SELECT de la tabla con la política de lectura de las demás tablas de servicio (RLS activa: sin política vería 0 filas). NINGUNA escritura y NINGUNA función: escribir una anulación solo se puede por nexa-sys.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then
    grant execute on function public.fel_sys_digifact_anulacion_iniciar(uuid, uuid, uuid, uuid, text, text, text, text, uuid, bigint), public.fel_sys_digifact_anulacion_cerrar(uuid, uuid, text[], text, jsonb, bigint, integer) to nexa_sys;
  end if;
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    grant select on public.digifact_anulaciones to nexa_app;
    create policy nexa_app_leer on public.digifact_anulaciones for select to nexa_app using (true);
  end if;
end $$;
