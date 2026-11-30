-- M-Z4 · LÍMITES DE CONSUMO Y ALERTAS del correo de AUTENTICACIÓN (códigos de verificación reforzada) (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización). Requiere M-Z2. REVERSIBLE (reversion-M-Z4.sql).
-- Para qué: que pedir códigos por correo no agote el correo de Supabase Auth (SMTP integrado: 2/hora; SMTP propio como Brevo: 30/hora configurables por Supabase y 300/día en el plan gratuito de Brevo) ni se use para inundar buzones. La BASE cuenta cada solicitud ANTES de que el servidor la pida a Auth
--   (cuenta aunque Auth falle: conservador) y la rechaza al llegar al tope. Es independiente del correo de FACTURACIÓN (que solo gestiona Digifact).
-- Límites (parámetros internos; conservadores por omisión, por DEBAJO de los topes de Supabase y de Brevo): por persona 3/hora y 10/día; en TODO el proyecto 100/día; espera creciente entre solicitudes de la misma persona (30 s, 60 s, 120 s… tope 15 min);
--   mismo mensaje al cliente exista o no la cuenta (el servidor no distingue). Alerta al 80 % del tope diario del proyecto (evento de auditoría una vez al día + estado visible a la administración + conteo en el `tick` de nexa-sys); bloqueo seguro al 100 %.
-- NO hay ampliaciones automáticas: ningún cambio de plan, de SMTP ni de límites de Supabase/Brevo ocurre solo; subir un tope es una decisión del propietario (UPDATE de parámetro o cambio en el proveedor, con su aprobación).
-- Datos: user_id, empresa_id, tipo e instante. NUNCA el correo, el código ni el token. Tabla con RLS y sin privilegios directos: todo por funciones DEFINER (necesitan escribir una tabla que nadie más puede tocar).
do $$ begin
  if to_regprocedure('public.fel__exigir_nivel(text)') is null then raise exception 'M-Z4 requiere M-Z2'; end if;
end $$;
insert into public.plataforma_parametros (clave, valor, descripcion) values
  ('auth_correos_hora_persona', 3,   'Códigos de verificación por correo que una persona puede pedir por hora (de 1 a 30)'),
  ('auth_correos_dia_persona',  10,  'Códigos de verificación por correo que una persona puede pedir en 24 horas (de 1 a 100)'),
  ('auth_correos_dia_total',    100, 'Correos de autenticación del PROYECTO en 24 horas: al llegar a este tope se bloquean (de 1 a 5000; debe quedar por debajo del tope del proveedor SMTP)'),
  ('auth_correos_alerta_pct',   80,  'Porcentaje del tope diario del proyecto desde el cual se alerta (de 1 a 99)'),
  ('auth_correos_espera_base_s', 30, 'Segundos de espera tras la 1.ª solicitud de la hora; se duplica con cada una (tope 15 minutos) (de 0 a 600)')
on conflict (clave) do nothing;
create table public.auth_correos_enviados (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  empresa_id uuid references public.empresas (id),
  tipo       text not null check (tipo in ('codigo_reforzada')),
  creado_en  timestamptz not null default now()
);
create index auth_correos_user_idx on public.auth_correos_enviados (user_id, creado_en desc);
create index auth_correos_fecha_idx on public.auth_correos_enviados (creado_en);
alter table public.auth_correos_enviados enable row level security;
revoke all on public.auth_correos_enviados from public, anon, authenticated;   -- sin políticas ni privilegios: nadie lee ni escribe directo; las funciones DEFINER de abajo son la única puerta

-- parámetro entero acotado (los de esta migración)
create or replace function public.fel__auth_param(p_clave text, p_defecto int, p_min int, p_max int) returns int language sql stable security definer set search_path = '' as $$
  select least(greatest(coalesce(public.fel__parametro(p_clave), p_defecto), p_min), p_max)::int $$;
revoke all on function public.fel__auth_param(text, int, int, int) from public, anon, authenticated;

-- reservar una solicitud de código: la llama el servidor ANTES de pedirlo a Supabase Auth, con el JWT de la persona (sesión viva). Devuelve {ok, motivo, reintentar_en_s, usados_total, tope_total, alerta}.
create or replace function api.auth_correo_reservar(p_tipo text default 'codigo_reforzada') returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; v_hp int; v_dp int; v_dt int; v_pct int; v_base int; n_h int; n_d int; n_t int; v_ult timestamptz; v_ant timestamptz; v_espera int; v_hasta timestamptz; v_alerta boolean;
begin
  v_u := auth.uid(); if v_u is null or not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  if not public.fel_es_plataforma(v_u) then select c.o_empresa into v_e from public.fel__ctx() c; end if;   -- la plataforma no tiene empresa de sesión
  if p_tipo is distinct from 'codigo_reforzada' then raise exception 'FEL_REGLA: tipo de correo de autenticación no válido'; end if;
  perform pg_advisory_xact_lock(hashtext('auth_correos_enviados'));   -- dos solicitudes simultáneas no se pasan del tope
  v_hp := public.fel__auth_param('auth_correos_hora_persona', 3, 1, 30); v_dp := public.fel__auth_param('auth_correos_dia_persona', 10, 1, 100); v_dt := public.fel__auth_param('auth_correos_dia_total', 100, 1, 5000);
  v_pct := public.fel__auth_param('auth_correos_alerta_pct', 80, 1, 99); v_base := public.fel__auth_param('auth_correos_espera_base_s', 30, 0, 600);
  delete from public.auth_correos_enviados where creado_en < now() - interval '8 days';
  select count(*) filter (where creado_en > now() - interval '1 hour'), count(*), max(creado_en), min(creado_en) filter (where creado_en > now() - interval '1 hour') into n_h, n_d, v_ult, v_ant
    from public.auth_correos_enviados where user_id = v_u and creado_en > now() - interval '24 hours';
  select count(*) into n_t from public.auth_correos_enviados where creado_en > now() - interval '24 hours';
  -- 1) espera creciente entre solicitudes de la MISMA persona (protección contra solicitudes repetitivas)
  if n_h > 0 and v_base > 0 then
    v_espera := least(v_base * (2 ^ (n_h - 1))::int, 900); v_hasta := v_ult + make_interval(secs => v_espera);
    if now() < v_hasta then return jsonb_build_object('ok', false, 'motivo', 'espera', 'reintentar_en_s', ceil(extract(epoch from (v_hasta - now())))::int); end if;
  end if;
  -- 2) topes por persona
  if n_h >= v_hp then return jsonb_build_object('ok', false, 'motivo', 'limite_persona_hora', 'reintentar_en_s', greatest(ceil(extract(epoch from (v_ant + interval '1 hour' - now())))::int, 1)); end if;
  if n_d >= v_dp then return jsonb_build_object('ok', false, 'motivo', 'limite_persona_dia', 'reintentar_en_s', 3600); end if;
  -- 3) tope diario del PROYECTO: bloqueo seguro (no se amplía nada solo)
  if n_t >= v_dt then
    if not exists (select 1 from public.auditoria a where a.accion = 'acceso.auth_correo_bloqueado' and a.ocurrido_en > now() - interval '24 hours') then
      perform public.fel_auditar(v_e, v_u, 'acceso.auth_correo_bloqueado', 'sesion', 'auth_correos', jsonb_build_object('motivo', 'tope_diario', 'estado', n_t::text), 'acceso'); end if;
    return jsonb_build_object('ok', false, 'motivo', 'limite_total', 'reintentar_en_s', 3600);
  end if;
  insert into public.auth_correos_enviados (user_id, empresa_id, tipo) values (v_u, v_e, p_tipo); n_t := n_t + 1;
  v_alerta := n_t * 100 >= v_dt * v_pct;
  if v_alerta and not exists (select 1 from public.auditoria a where a.accion = 'acceso.auth_correo_alerta' and a.ocurrido_en > now() - interval '24 hours') then
    perform public.fel_auditar(v_e, v_u, 'acceso.auth_correo_alerta', 'sesion', 'auth_correos', jsonb_build_object('motivo', 'umbral', 'estado', n_t::text), 'acceso'); end if;
  return jsonb_build_object('ok', true, 'usados_total', n_t, 'tope_total', v_dt, 'alerta', v_alerta);
end $$;

-- estado para la administración de la empresa: SIN cifras de otras empresas (solo el estado del proyecto y lo de la propia); la plataforma ve además los números del proyecto
create or replace function api.auth_correo_estado() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; v_dt int; v_pct int; n_t int; n_e int; v_estado text; v_plat boolean;
begin
  v_u := auth.uid(); if v_u is null or not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  v_plat := public.fel_es_plataforma(v_u); if not v_plat then select c.o_empresa into v_e from public.fel__ctx() c; end if;
  if not v_plat and not public.fel_tiene_permiso(v_e, 'usuarios.gestionar') then raise exception 'FEL_NO_AUTORIZADO: sin permiso para ver el consumo del correo de autenticación'; end if;
  v_dt := public.fel__auth_param('auth_correos_dia_total', 100, 1, 5000); v_pct := public.fel__auth_param('auth_correos_alerta_pct', 80, 1, 99);
  select count(*) into n_t from public.auth_correos_enviados where creado_en > now() - interval '24 hours';
  select count(*) into n_e from public.auth_correos_enviados where creado_en > now() - interval '24 hours' and empresa_id is not distinct from v_e;
  v_estado := case when n_t >= v_dt then 'bloqueado' when n_t * 100 >= v_dt * v_pct then 'alerta' else 'ok' end;
  return jsonb_build_object('estado', v_estado, 'porcentaje', least((n_t * 100) / v_dt, 100), 'usados_empresa', n_e) || case when v_plat then jsonb_build_object('usados_total', n_t, 'tope_total', v_dt) else '{}'::jsonb end;
end $$;

-- para el `tick` de nexa-sys (solo conteos): usados, tope y estado del proyecto
create or replace function public.fel_sys_auth_correos_estado() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_dt int := public.fel__auth_param('auth_correos_dia_total', 100, 1, 5000); v_pct int := public.fel__auth_param('auth_correos_alerta_pct', 80, 1, 99); n_t int;
begin
  select count(*) into n_t from public.auth_correos_enviados where creado_en > now() - interval '24 hours';
  return jsonb_build_object('usados', n_t, 'tope', v_dt, 'porcentaje', least((n_t * 100) / v_dt, 100), 'estado', case when n_t >= v_dt then 'bloqueado' when n_t * 100 >= v_dt * v_pct then 'alerta' else 'ok' end);
end $$;
revoke all on function api.auth_correo_reservar(text), api.auth_correo_estado(), public.fel_sys_auth_correos_estado() from public, anon, authenticated;
grant execute on function api.auth_correo_reservar(text), api.auth_correo_estado() to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'nexa_sys') then grant execute on function public.fel_sys_auth_correos_estado() to nexa_sys; end if; end $$;
