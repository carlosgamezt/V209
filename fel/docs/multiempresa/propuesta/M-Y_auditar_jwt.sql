-- M-Y · W6 (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización). ADITIVA. Requiere M-L, M-M, M-N y M-W0. Se puede aplicar antes o después de M-W.
-- Cierra el hueco que arrastraba W5/W6: con Supabase Auth (`FEL_AUTH=supabase`) NO hay token de sesión propio, así que `fel_auditar` dentro de una petición salía como `fel_ses_auditar(token)` y FALLABA CERRADO (403).
-- Solución: la auditoría de una petición con JWT la firma LA IDENTIDAD DEL JWT VERIFICADO (la que ya decide la base con `fel__ctx()`): actor = `auth.uid()` (el `sub`), empresa = la de la membresía de la sesión.
-- Ni el navegador ni el servidor pueden elegir actor, empresa ni entidad fuera de una lista cerrada: las funciones NO tienen esos parámetros.
--   1) `api.auditar(accion, entidad, entidad_id, datos, origen)` — auditoría de la persona de la petición. Misma lista cerrada que `fel_ses_auditar` (M-J): documento|receptor|digifact_test|correo.*, jamás las de seguridad, administración o sesión.
--   2) REGISTRO DE ACCESOS (reemplaza `fel_aud_acceso`, que M-W retira porque resolvía a la persona por `demo_credenciales`): eventos de inicio/MFA/cierre de sesión, cambio y recuperación de contraseña e invitaciones.
--        · `api.registrar_acceso(evento, datos)` — con JWT (la persona ya existe): la firma es la del JWT. Lista cerrada de eventos. `datos` se FILTRA por una lista de campos permitidos (huella, ip, motivo, factor, aal, rol, estado), con
--          valores cortos y sin '@': ni un secreto ni un correo completo puede entrar al registro aunque el servidor lo envíe por error.
--        · `public.fel_acc_anonimo(evento, datos)` — sin identidad (contraseña mala, límite, recuperación, enlace inválido): solo `nexa_app`; sin actor ni empresa; lista cerrada; tope de inundación en la base (600/min).
--   La `huella` de un correo la calcula el servidor (SHA-256 truncado); el correo completo NUNCA se guarda.
-- Reversión: reversion-M-Y.sql (las filas ya escritas en `auditoria` se conservan: la auditoría solo se agrega).
do $$ begin
  if to_regprocedure('public.fel__ctx()') is null or to_regprocedure('api.mi_persona()') is null then raise exception 'M-Y requiere M-L, M-M, M-N y M-W0 (identidad de Supabase Auth y esquema api)'; end if;
end $$;

-- identidad para el registro de accesos: NO exige empresa (el inicio de sesión de la plataforma o de alguien con varias empresas también se registra). La sesión debe estar VIVA.
create or replace function public.fel__acceso_contexto(out o_user uuid, out o_empresa uuid) language plpgsql stable security definer set search_path = '' as $$
declare v_sel uuid; n int;
begin
  o_user := auth.uid();
  if o_user is null then raise exception 'FEL_NO_AUTORIZADO: sin identidad'; end if;
  if not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  if exists (select 1 from public.plataforma_admins where user_id = o_user) then return; end if;   -- plataforma: sin empresa
  v_sel := nullif(auth.jwt() -> 'app_metadata' ->> 'empresa_id', '')::uuid;
  if v_sel is not null then
    select m.empresa_id into o_empresa from public.miembros m where m.user_id = o_user and m.empresa_id = v_sel and m.activo;
  else
    select count(*), min(m.empresa_id::text)::uuid into n, o_empresa from public.miembros m where m.user_id = o_user and m.activo;
    if n <> 1 then o_empresa := null; end if;
  end if;
end $$;

-- 1) auditoría de la persona de la petición (empresa)
create or replace function api.auditar(p_accion text, p_entidad text, p_entidad_id text, p_datos jsonb default '{}'::jsonb, p_origen text default 'fel-api') returns bigint
language plpgsql security definer set search_path = '' as $$
declare u uuid; e uuid;
begin
  select c.o_user, c.o_empresa into u, e from public.fel__ctx() c;   -- sesión viva, perfil activo y empresa por membresía: todo de Supabase Auth, nada del cliente
  if p_accion is null or p_accion !~ '^(documento|receptor|digifact_test|correo)\.[a-z0-9_]{3,60}$' then raise exception 'FEL_REGLA: acción de auditoría no permitida desde la aplicación'; end if;
  if p_entidad is null or p_entidad not in ('documento', 'receptor', 'digifact', 'correo') then raise exception 'FEL_REGLA: entidad de auditoría no permitida'; end if;
  if coalesce(p_origen, 'fel-api') not in ('fel-api', 'fel-correo') then raise exception 'FEL_REGLA: origen de auditoría no permitido'; end if;
  if length(coalesce(p_datos, '{}'::jsonb)::text) > 4000 then raise exception 'FEL_REGLA: datos de auditoría demasiado grandes'; end if;
  if jsonb_typeof(coalesce(p_datos, '{}'::jsonb)) <> 'object' then raise exception 'FEL_REGLA: los datos de auditoría deben ser un objeto'; end if;
  if exists (select 1 from jsonb_object_keys(coalesce(p_datos, '{}'::jsonb)) k where lower(k) ~ '^(clave|contrasena|password|passwd|token|secret|secreto|semilla|jwt|refresh_token|access_token|apikey|api_key|otp)$') then raise exception 'FEL_REGLA: los datos de auditoría no pueden llevar secretos'; end if;
  return public.fel_auditar(e, u, p_accion, p_entidad, left(p_entidad_id, 120), coalesce(p_datos, '{}'::jsonb), coalesce(p_origen, 'fel-api'));
end $$;

-- 2) registro de accesos
create or replace function public.fel__datos_acceso(p_datos jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(t.k, left(t.v, 64)), '{}'::jsonb)
    from (select e.key as k, e.value #>> '{}' as v from jsonb_each(case when jsonb_typeof(p_datos) = 'object' then p_datos else '{}'::jsonb end) e
           where e.key in ('huella', 'ip', 'motivo', 'factor', 'aal', 'rol', 'estado') and jsonb_typeof(e.value) in ('string', 'number', 'boolean') and (e.value #>> '{}') !~ '@') t
$$;
create or replace function api.registrar_acceso(p_evento text, p_datos jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  if p_evento is null or p_evento not in ('login_ok', 'mfa_ok', 'mfa_fallido', 'logout', 'mfa_inscripcion_iniciada', 'mfa_inscrito', 'mfa_baja', 'clave_cambiada', 'clave_cambio_fallido', 'clave_restablecida', 'invitacion_aceptada') then raise exception 'FEL_REGLA: evento de acceso no permitido'; end if;
  select * into c from public.fel__acceso_contexto();
  return public.fel_auditar(c.o_empresa, c.o_user, 'acceso.' || p_evento, 'sesion', c.o_user::text, public.fel__datos_acceso(p_datos), 'acceso');
end $$;
create index if not exists auditoria_acceso_anonimo_idx on public.auditoria (ocurrido_en desc) where origen = 'acceso' and actor_user_id is null;
create or replace function public.fel_acc_anonimo(p_evento text, p_datos jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  if p_evento is null or p_evento not in ('login_fallido', 'login_bloqueado', 'recuperacion_solicitada', 'recuperacion_invalida', 'recuperacion_bloqueada', 'invitacion_invalida', 'invitacion_bloqueada') then raise exception 'FEL_REGLA: evento de acceso no permitido'; end if;
  -- tope de inundación: un atacante sin cuenta no puede llenar el registro (el servidor ya limita por IP y por correo; esto es la última defensa)
  if (select count(*) from public.auditoria a where a.origen = 'acceso' and a.actor_user_id is null and a.ocurrido_en > now() - interval '1 minute') >= 600 then return null; end if;
  return public.fel_auditar(null, null, 'acceso.' || p_evento, 'sesion', coalesce(left(p_datos ->> 'huella', 64), ''), public.fel__datos_acceso(p_datos), 'acceso');
end $$;

-- privilegios: la persona (JWT) llama a las funciones `api.*`; el evento anónimo solo lo escribe la conexión de la aplicación
revoke all on function public.fel__acceso_contexto(), public.fel__datos_acceso(jsonb), public.fel_acc_anonimo(text, jsonb) from public, anon, authenticated;
revoke all on function api.auditar(text, text, text, jsonb, text), api.registrar_acceso(text, jsonb) from public, anon;
grant execute on function api.auditar(text, text, text, jsonb, text), api.registrar_acceso(text, jsonb) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then grant execute on function public.fel_acc_anonimo(text, jsonb) to nexa_app; end if;
end $$;
