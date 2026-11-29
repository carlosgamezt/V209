-- M-CORE (v2, REDISEÑO) · FEL como MÓDULO REMOTO de NEXA CORE (código de módulo `fel`) — PROPUESTA (fuera de supabase/migrations; NO se aplica sin autorización).
-- Estado: probada SOLO en PGlite y en PostgreSQL local temporal (tests/core_*_test.ts, prueba-core.sql, tools/cadena-migraciones.sh). Nada aplicado en ningún proyecto de Supabase.
-- Reversión: M-CORE_reversion.sql (corta todo el acceso derivado de CORE, restaura `fel__sesion_viva` exacta y retira solo lo creado aquí; conserva empresas, personas, membresías, bolsón y auditoría).
--
-- POR QUÉ SE REDISEÑÓ (v1 guardaba las sesiones `core_*` en demo_sesiones/demo_credenciales, que M-W retira): con Supabase Auth (FEL_AUTH=supabase) la ÚNICA identidad es la persona del JWT. Una persona que entra por pase de CORE tiene,
-- por tanto, una sesión REAL de Supabase Auth abierta SIN contraseña (credencial efímera de un solo uso, ver `fel_core_credencial_abrir`), de modo que la base la trata EXACTAMENTE como a cualquier otra: auth.uid(), sesión viva
-- (auth.sessions), empresa por membresía, permisos efectivos, RLS y MFA (aal) sin ninguna rama nueva ni política modificada. Lo único que se añade es un ARRENDAMIENTO (lease) de la concesión de CORE impuesto por la base en cada petición:
-- `fel__sesion_viva()` exige además, para las cuentas vinculadas a CORE, una fila `fel_core_sesiones` activa y vigente. Si nadie la renueva (CORE revocó, CORE o el trabajador no responden, se quitó FEL_CORE) la sesión muere sola (falla cerrado).
-- Decisión completa y alternativas descartadas: docs/multiempresa/INTEGRACION-CORE.md §0.
--
-- Qué añade (prefijos `core_`, `fel_core_`, `fel_sys_core_`, `api.core_`):
--   · core_empresas      empresa de CORE (referencia externa) ↔ empresa de FEL, con su cuenta de bolsón SIMULADA.
--   · core_vinculos      persona de CORE ↔ cuenta de FEL (una por empresa y persona). La cuenta de FEL es SOLO de CORE: correo sintético `core-<12 hex>@fel.invalid`, nunca con contraseña permanente. Sin vínculo no hay acceso.
--   · core_solicitudes   personas que llegaron con un pase válido y aún no están vinculadas: el administrador las aprueba, rechaza o revoca (api.core_vinculos_listar / api.core_vinculo_decidir).
--   · fel_core_sesiones  sesión de FEL ligada a UNA concesión de CORE: persona FEL, concesión, sesión de Supabase Auth, arrendamiento (`vence_en`), techo de confianza en el servidor (`sistema_hasta`), cierre y motivo.
--   · fel_core_*         funciones del PROCESO DE CARA AL USUARIO (nexa_app): vínculo, solicitud, abrir/confirmar la sesión, renovar el arrendamiento, revocar.
--   · fel_sys_core_*     funciones del SISTEMA (trabajador en nexa-sys; nexa_sys): aprovisionar, vincular, renovar/revocar con confianza de sistema, limpiar, apagar. nexa_sys sigue ejecutando SOLO fel_sys_*.
--   · api.core_*         administración de vínculos por la Data API (identidad del JWT; permiso `core.vincular`; aprobar y reactivar exigen aal2).
-- Invariantes: (1) los permisos de CORE se traducen FUERA de la base (lista cerrada, src/core_modulo.ts) y la BASE los vuelve a limitar a una LISTA PERMITIDA propia (`fel__core_permisos_permitidos`; nunca gobierno de FEL);
-- (2) la cuenta de FEL de una persona de CORE no tiene contraseña en reposo: la única que existe vive ≤ 20 s, la genera la base, solo la conoce el servidor y se borra al confirmar (o por la limpieza);
-- (3) la membresía de FEL de una persona de CORE está ACTIVA solo mientras tenga ≥ 1 sesión ligada viva; (4) la emisión real queda deshabilitada (emision_real_habilitada = false; bolsón «simulado»);
-- (5) el servidor de cara al usuario NO puede vincular personas ni crear usuarios de Auth: eso lo hace el trabajador con su credencial; (6) el servidor puede prolongar una sesión solo hasta `sistema_hasta`: pasado ese techo debe
-- confirmarla el trabajador con CORE (un servidor comprometido que invente concesiones queda acotado a ese techo).
begin;

do $$ begin
  if to_regprocedure('public.fel__sesion_viva()') is null then raise exception 'M-CORE requiere M-L (fel__sesion_viva)'; end if;
  if to_regprocedure('public.fel__ctx()') is null or to_regprocedure('public.fel__sesion_empresa(text)') is null then raise exception 'M-CORE requiere M-M (identidad de Supabase Auth)'; end if;
  if to_regprocedure('api.mi_persona()') is null then raise exception 'M-CORE requiere M-N y M-W0 (esquema api y api.mi_persona)'; end if;
  if to_regclass('public.core_empresas') is not null or to_regclass('public.zz_respaldo_m_core') is not null then raise exception 'M-CORE ya está aplicada'; end if;
  if to_regclass('public.demo_sesiones') is not null then raise notice 'M-CORE: M-W (retiro de la sesión propia) aún NO está aplicada. M-CORE no usa demo_sesiones ni demo_credenciales, pero el orden de la cadena es M-W → M-CORE (tools/cadena-migraciones.sh).'; end if;
end $$;

-- ============================================================ respaldo de lo que se reemplaza (para la reversión EXACTA)
create table public.zz_respaldo_m_core (orden serial primary key, firma text not null, definicion text not null);
alter table public.zz_respaldo_m_core enable row level security;
revoke all on public.zz_respaldo_m_core from public, anon, authenticated, service_role;
insert into public.zz_respaldo_m_core (firma, definicion)
select p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fel__sesion_viva' and p.prokind = 'f';

-- ============================================================ permiso nuevo: administrar las personas de CORE que pueden entrar (propietario y administrador de FEL)
insert into public.permisos_catalogo (codigo, descripcion) values ('core.vincular', 'Aprobar, rechazar y revocar a las personas de NEXA CORE que pueden entrar a la empresa en NEXA FEL') on conflict (codigo) do nothing;
insert into public.rol_permisos (rol, permiso) values ('propietario', 'core.vincular'), ('administrador', 'core.vincular') on conflict do nothing;

-- ============================================================ tablas
create table public.core_empresas (
  core_empresa_id    uuid primary key,                                              -- identificador de la empresa en NEXA CORE (referencia externa)
  empresa_id         uuid not null unique references public.empresas (id),
  bolson_cuenta_id   uuid references public.bolson_cuentas (id),
  estado             text not null default 'activa' check (estado in ('activa','suspendida')),
  aprovisionamiento_id uuid,                                                        -- último aprovisionamiento de CORE aplicado
  creada_en          timestamptz not null default now(),
  actualizada_en     timestamptz not null default now()
);
create table public.core_vinculos (
  core_empresa_id    uuid not null references public.core_empresas (core_empresa_id),
  core_user_id       uuid not null,
  fel_user_id        uuid not null unique references auth.users (id),               -- cuenta de FEL exclusiva de esta persona de CORE (la crea el trabajador por la API de administración de Auth)
  estado             text not null default 'activo' check (estado in ('activo','revocado')),
  origen             text not null default 'aprovisionamiento' check (origen in ('aprovisionamiento','aprobacion','primer_admin')),
  decidido_por       uuid references auth.users (id),                               -- persona de FEL que aprobó/revocó (nulo = sistema)
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now(),
  primary key (core_empresa_id, core_user_id)
);
create table public.core_solicitudes (
  core_empresa_id    uuid not null references public.core_empresas (core_empresa_id),
  core_user_id       uuid not null,
  nombre             text not null check (length(nombre) between 3 and 80),
  correo             text check (correo is null or length(correo) <= 120),
  puede_administrar  boolean not null default false,                                -- la concesión traía configuracion.gestionar (solo para la regla opcional del primer administrador)
  estado             text not null default 'pendiente' check (estado in ('pendiente','aprobada','rechazada','completada')),
  intentos           integer not null default 1,
  solicitada_en      timestamptz not null default now(),
  ultima_en          timestamptz not null default now(),
  decidida_por       uuid references auth.users (id),
  decidida_en        timestamptz,
  primary key (core_empresa_id, core_user_id)
);
create table public.fel_core_sesiones (
  ref                uuid primary key default gen_random_uuid(),
  core_empresa_id    uuid not null,
  core_user_id       uuid not null,
  fel_user_id        uuid not null references auth.users (id),
  concesion          uuid not null unique,                                          -- una concesión de CORE abre UNA sola sesión (el pase es de un solo uso)
  permisos           text[] not null,                                               -- permisos de FEL ya traducidos y limitados por la base (la autoridad efectiva es la membresía)
  estado             text not null default 'abriendo' check (estado in ('abriendo','activa','cerrada')),
  auth_session_id    uuid unique,                                                   -- sesión de Supabase Auth ligada (la fija `fel_core_credencial_confirmar`)
  clave_hasta        timestamptz,                                                   -- la contraseña efímera de Auth solo vale hasta aquí (nulo = ninguna contraseña puesta)
  creada_en          timestamptz not null default now(),
  verificada_en      timestamptz not null default now(),                            -- última verificación con CORE (cualquier verificador)
  sistema_en         timestamptz,                                                   -- última verificación con CORE por el SISTEMA (nexa-sys); nulo = todavía ninguna
  vence_en           timestamptz not null,                                          -- ARRENDAMIENTO: pasada esta hora la sesión no sirve en ninguna petición (la impone fel__sesion_viva)
  sistema_hasta      timestamptz not null,                                          -- techo hasta el que el servidor de cara al usuario puede prolongar; luego debe confirmar el sistema
  cerrada_en         timestamptz,
  motivo             text,
  foreign key (core_empresa_id, core_user_id) references public.core_vinculos (core_empresa_id, core_user_id)
);
create index fel_core_sesiones_vinculo_idx on public.fel_core_sesiones (core_empresa_id, core_user_id) where estado <> 'cerrada';
create index fel_core_sesiones_fel_user_idx on public.fel_core_sesiones (fel_user_id) where estado <> 'cerrada';
create index fel_core_sesiones_sistema_idx on public.fel_core_sesiones (sistema_en) where estado = 'activa';

alter table public.core_empresas enable row level security; alter table public.core_vinculos enable row level security;
alter table public.core_solicitudes enable row level security; alter table public.fel_core_sesiones enable row level security;
revoke all on public.core_empresas, public.core_vinculos, public.core_solicitudes, public.fel_core_sesiones from public, anon, authenticated, service_role;   -- sin políticas ni privilegios: solo las funciones DEFINER de abajo las tocan

-- ============================================================ utilidades internas (sin privilegios para nadie)
create or replace function public.fel__core_auditar(p_empresa uuid, p_accion text, p_entidad text, p_id text, p_datos jsonb default '{}'::jsonb, p_actor uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin perform public.fel_auditar(p_empresa, p_actor, p_accion, p_entidad, p_id, coalesce(p_datos, '{}'::jsonb), 'core'); end $$;

-- LISTA PERMITIDA (cerrada) de permisos de FEL que pueden concederse por CORE: es la unión de los destinos de la tabla de mapeo de src/core_modulo.ts (una prueba compara ambas). Un permiso del catálogo que no esté aquí
-- (usuarios.*, conciliacion.aprobar, fiscal.conciliar, agentes.administrar, auditoria.ver, consumo.ver, facturacion.ver y cualquiera futuro) NO se concede por CORE aunque el servidor lo pidiera.
create or replace function public.fel__core_permisos_permitidos() returns text[] language sql immutable set search_path = '' as $$
  select array['artefactos.descargar','borradores.archivar','borradores.crear','borradores.editar','borradores.revisar','borradores.ver','canales.configurar','canales.ver','clientes.escribir','clientes.ver','conceptos.escribir','conceptos.ver',
               'core.vincular','empresa.editar','empresa.ver','establecimientos.gestionar','establecimientos.ver','fiscal.anular','fiscal.certificar','fiscal.ver','historial.ver']
$$;
create or replace function public.fel__core_filtrar_permisos(p_permisos text[]) returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct c.codigo order by c.codigo), '{}') from public.permisos_catalogo c where c.codigo = any (coalesce(p_permisos, '{}')) and c.codigo = any (public.fel__core_permisos_permitidos())
$$;

-- Sincroniza la membresía de FEL de una persona con los permisos YA traducidos: el rol más cercano entre «emisor» y «lector» (nunca «propietario» ni «administrador») y la diferencia exacta en permisos_extra / permisos_revocados.
-- Resultado: los permisos efectivos de FEL son EXACTAMENTE los traducidos (y permitidos). Conjunto vacío = sin acceso (se rechaza).
create or replace function public.fel__core_miembro_sincronizar(p_empresa uuid, p_user uuid, p_permisos text[], p_activo boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare v_p text[]; v_rol text; v_rp text[];
begin
  v_p := public.fel__core_filtrar_permisos(p_permisos);
  if coalesce(array_length(v_p, 1), 0) = 0 then raise exception 'FEL_NO_AUTORIZADO: sin permisos de FEL'; end if;
  select r.rol into v_rol from (values ('emisor', 1), ('lector', 2)) r(rol, orden)   -- nunca «propietario» ni «administrador»: la persona de CORE no recibe un rol administrativo (los permisos exactos van en permisos_extra/permisos_revocados)
   order by (select count(*) from (select rp.permiso from public.rol_permisos rp where rp.rol = r.rol except select unnest(v_p)) a)
          + (select count(*) from (select unnest(v_p) except select rp.permiso from public.rol_permisos rp where rp.rol = r.rol) b), r.orden limit 1;
  select coalesce(array_agg(rp.permiso order by rp.permiso), '{}') into v_rp from public.rol_permisos rp where rp.rol = v_rol;
  insert into public.miembros (empresa_id, user_id, rol, permisos_extra, permisos_revocados, activo)
  values (p_empresa, p_user, v_rol,
          coalesce((select array_agg(x order by x) from (select unnest(v_p) x except select unnest(v_rp)) t), '{}'),
          coalesce((select array_agg(x order by x) from (select unnest(v_rp) x except select unnest(v_p)) t), '{}'), p_activo)
  on conflict (empresa_id, user_id) do update set rol = excluded.rol, permisos_extra = excluded.permisos_extra, permisos_revocados = excluded.permisos_revocados, activo = excluded.activo;
  return v_rol;
end $$;

-- Cierra UNA sesión ligada (revocación, vencimiento, salida o apagado): la marca cerrada, borra la sesión de Auth (si el esquema interno no lo permitiera, la fila cerrada ya basta: fel__sesion_viva la rechaza),
-- borra la contraseña efímera y, si la persona se queda sin sesiones ligadas, DESACTIVA su membresía (el acceso se corta también en la base).
create or replace function public.fel__core_cerrar(p_ref uuid, p_motivo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_s public.fel_core_sesiones; v_emp uuid; v_quedan integer; v_del integer := 0;
begin
  select * into v_s from public.fel_core_sesiones where ref = p_ref for update;
  if not found or v_s.estado = 'cerrada' then return jsonb_build_object('cerrada', false); end if;
  update public.fel_core_sesiones set estado = 'cerrada', cerrada_en = now(), motivo = left(coalesce(p_motivo, ''), 60), clave_hasta = null where ref = p_ref;
  begin if v_s.auth_session_id is not null then delete from auth.sessions where id = v_s.auth_session_id; get diagnostics v_del = row_count; end if; exception when others then v_del := -1; end;
  begin update auth.users set encrypted_password = '' where id = v_s.fel_user_id and coalesce(encrypted_password, '') <> ''; exception when others then null; end;   -- bloques separados: un fallo en uno no deshace el otro
  select empresa_id into v_emp from public.core_empresas where core_empresa_id = v_s.core_empresa_id;
  select count(*) into v_quedan from public.fel_core_sesiones where fel_user_id = v_s.fel_user_id and estado <> 'cerrada';
  if v_quedan = 0 then update public.miembros set activo = false where empresa_id = v_emp and user_id = v_s.fel_user_id and activo; end if;
  perform public.fel__core_auditar(v_emp, 'core.sesion_cerrada', 'fel_core_sesion', left(p_ref::text, 8), jsonb_build_object('motivo', left(coalesce(p_motivo, ''), 60), 'membresia_activa', v_quedan > 0, 'sesion_auth_borrada', v_del));
  return jsonb_build_object('cerrada', true, 'membresia_activa', v_quedan > 0);
end $$;

-- Renueva el arrendamiento de una sesión activa tras una verificación CORRECTA con CORE. `p_sistema`: la hace el trabajador (confianza de sistema: renueva también el techo) o el servidor de cara al usuario (solo hasta el techo).
-- Si los permisos que CORE entrega ya no son los de la sesión, o la empresa/vínculo ya no valen, o el arrendamiento ya había vencido, la cierra y devuelve ok = false (nunca se amplían permisos en silencio).
create or replace function public.fel__core_renovar(p_ref uuid, p_permisos text[], p_lease_s integer, p_techo_s integer, p_sistema boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_s public.fel_core_sesiones; v_lease integer := least(greatest(coalesce(p_lease_s, 180), 30), 600); v_techo integer := least(greatest(coalesce(p_techo_s, 300), 60), 900); v_nuevos text[]; v_vence timestamptz;
begin
  select * into v_s from public.fel_core_sesiones where ref = p_ref for update;
  if not found or v_s.estado <> 'activa' then return jsonb_build_object('ok', false, 'motivo', 'sesion_no_activa'); end if;
  if v_s.vence_en <= now() then perform public.fel__core_cerrar(p_ref, 'arrendamiento_vencido'); return jsonb_build_object('ok', false, 'motivo', 'arrendamiento_vencido'); end if;
  if not exists (select 1 from public.core_vinculos v where v.core_empresa_id = v_s.core_empresa_id and v.core_user_id = v_s.core_user_id and v.estado = 'activo')
     or not exists (select 1 from public.core_empresas e where e.core_empresa_id = v_s.core_empresa_id and e.estado = 'activa') then
    perform public.fel__core_cerrar(p_ref, 'vinculo_o_empresa_no_vigente'); return jsonb_build_object('ok', false, 'motivo', 'vinculo_o_empresa_no_vigente'); end if;
  v_nuevos := public.fel__core_filtrar_permisos(p_permisos);
  if coalesce(array_length(v_nuevos, 1), 0) = 0 or v_nuevos is distinct from v_s.permisos then perform public.fel__core_cerrar(p_ref, 'permisos_cambiaron'); return jsonb_build_object('ok', false, 'motivo', 'permisos_cambiaron'); end if;
  if p_sistema then
    v_vence := now() + make_interval(secs => v_lease);
    update public.fel_core_sesiones set verificada_en = now(), sistema_en = now(), sistema_hasta = now() + make_interval(secs => v_techo), vence_en = v_vence where ref = p_ref;
  else
    if v_s.sistema_hasta <= now() then perform public.fel__core_cerrar(p_ref, 'sin_confirmacion_de_sistema'); return jsonb_build_object('ok', false, 'motivo', 'sin_confirmacion_de_sistema'); end if;
    v_vence := least(now() + make_interval(secs => v_lease), v_s.sistema_hasta);
    update public.fel_core_sesiones set verificada_en = now(), vence_en = v_vence where ref = p_ref;
  end if;
  return jsonb_build_object('ok', true, 'vence_ms', (extract(epoch from v_vence) * 1000)::bigint);
end $$;

-- ============================================================ LA ÚNICA PIEZA QUE TOCA LA IDENTIDAD DE SUPABASE AUTH: el arrendamiento de las sesiones de cuentas vinculadas a CORE
-- Misma firma, atributos y privilegios que en M-L. Para una cuenta NO vinculada a CORE el resultado es idéntico al de siempre (sesión en auth.sessions del mismo usuario).
-- Para una cuenta vinculada exige además la fila activa y vigente de ESTA sesión de Auth, con el vínculo activo y la empresa activa: así revocar el vínculo, suspender la empresa o dejar caer el arrendamiento
-- cortan el acceso en la SIGUIENTE petición (RLS, api.*, mi_persona y fel__ctx dependen de esta función).
create or replace function public.fel__sesion_viva() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.sessions s where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid and s.user_id = auth.uid())
     and (not exists (select 1 from public.core_vinculos v where v.fel_user_id = auth.uid())
          or exists (select 1 from public.fel_core_sesiones c
                      where c.auth_session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and c.fel_user_id = auth.uid() and c.estado = 'activa' and c.vence_en > now()
                        and exists (select 1 from public.core_vinculos v2 where v2.core_empresa_id = c.core_empresa_id and v2.core_user_id = c.core_user_id and v2.estado = 'activo')
                        and exists (select 1 from public.core_empresas e where e.core_empresa_id = c.core_empresa_id and e.estado = 'activa')))
$$;

-- ============================================================ FUNCIONES DEL PROCESO DE CARA AL USUARIO (nexa_app / service_role): NO crean personas ni vínculos
-- Estado de la persona de CORE en una empresa. El servidor decide con esto qué responder (vinculada, pendiente, revocada, empresa no activada…).
create or replace function public.fel_core_vinculo(p_core_empresa uuid, p_core_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_e public.core_empresas; v_v public.core_vinculos; v_s text;
begin
  select * into v_e from public.core_empresas where core_empresa_id = p_core_empresa;
  if not found then return jsonb_build_object('empresa', false); end if;
  select * into v_v from public.core_vinculos where core_empresa_id = p_core_empresa and core_user_id = p_core_user;
  select estado into v_s from public.core_solicitudes where core_empresa_id = p_core_empresa and core_user_id = p_core_user;
  return jsonb_build_object('empresa', true, 'estado', v_e.estado, 'empresa_id', v_e.empresa_id,
    'vinculo', case when v_v.fel_user_id is not null then jsonb_build_object('estado', v_v.estado) end, 'solicitud', v_s);
end $$;

-- Registra (o refresca) la solicitud de una persona con un pase VÁLIDO de CORE que aún no está vinculada. Solo informa al administrador; no crea cuenta, no da acceso. Una solicitud rechazada se queda rechazada.
create or replace function public.fel_core_solicitud_registrar(p_core_empresa uuid, p_core_user uuid, p_nombre text, p_correo text, p_puede_administrar boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare v_e public.core_empresas; v_nombre text := left(btrim(coalesce(p_nombre, '')), 80); v_estado text;
begin
  select * into v_e from public.core_empresas where core_empresa_id = p_core_empresa for update;
  if not found or v_e.estado <> 'activa' then raise exception 'FEL_NO_AUTORIZADO: empresa no disponible'; end if;
  if exists (select 1 from public.core_vinculos where core_empresa_id = p_core_empresa and core_user_id = p_core_user) then return 'vinculada'; end if;
  if length(v_nombre) < 3 then v_nombre := 'Persona de CORE'; end if;
  if (select count(*) from public.core_solicitudes where core_empresa_id = p_core_empresa and estado = 'pendiente') >= 100 and not exists (select 1 from public.core_solicitudes where core_empresa_id = p_core_empresa and core_user_id = p_core_user) then
    raise exception 'FEL_REGLA: demasiadas solicitudes pendientes en esta empresa'; end if;
  insert into public.core_solicitudes (core_empresa_id, core_user_id, nombre, correo, puede_administrar)
  values (p_core_empresa, p_core_user, v_nombre, nullif(left(btrim(coalesce(p_correo, '')), 120), ''), coalesce(p_puede_administrar, false))
  on conflict (core_empresa_id, core_user_id) do update set intentos = public.core_solicitudes.intentos + 1, ultima_en = now(), nombre = excluded.nombre, correo = excluded.correo, puede_administrar = excluded.puede_administrar
  returning estado into v_estado;
  if v_estado = 'pendiente' then perform public.fel__core_auditar(v_e.empresa_id, 'core.solicitud_registrada', 'core_solicitud', left(p_core_user::text, 8), '{}'::jsonb); end if;
  return v_estado;
end $$;

-- Auditoría de un pase RECHAZADO (sin identidad: solo el motivo, de una lista cerrada, sin datos de la persona). Tope global de 600 por minuto para que nadie inunde la auditoría con pases falsos.
create or replace function public.fel_core_rechazo_registrar(p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_m text := case when p_motivo in ('pase_invalido', 'pase_reutilizado', 'pase_vencido', 'verificador_incorrecto', 'sesion_terminada', 'sin_acceso', 'permisos_cambiaron', 'rechazado', 'respuesta_invalida', 'sin_permisos_de_fel', 'empresa_no_aprovisionada', 'empresa_suspendida', 'sin_vinculo', 'vinculo_revocado', 'no_se_pudo_abrir') then p_motivo else 'otro' end;
begin
  if (select count(*) from public.auditoria where accion = 'core.pase_rechazado' and ocurrido_en > now() - interval '1 minute') >= 600 then return; end if;
  perform public.fel__core_auditar(null, 'core.pase_rechazado', 'core', 'pase', jsonb_build_object('motivo', v_m));
end $$;

-- ABRE una sesión de Supabase Auth para la persona vinculada SIN contraseña permanente: valida (empresa activa, vínculo activo, permisos permitidos, cuenta exclusiva de CORE, concesión nueva), deja la membresía lista y
-- pone una contraseña EFÍMERA generada aquí (solo se devuelve a quien llama, vale ≤ 20 s y se borra al confirmar). El servidor inicia sesión con ella en Supabase Auth (llave pública) y llama a `fel_core_credencial_confirmar`.
-- Mientras la sesión no esté confirmada, fel__sesion_viva la rechaza: no hay ventana utilizable.
create or replace function public.fel_core_credencial_abrir(p_core_empresa uuid, p_core_user uuid, p_concesion uuid, p_permisos text[], p_techo_s integer default 300) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_e public.core_empresas; v_v public.core_vinculos; v_p text[]; v_rol text; v_ref uuid; v_clave text; v_correo text; v_techo integer := least(greatest(coalesce(p_techo_s, 300), 60), 900);
begin
  select * into v_e from public.core_empresas where core_empresa_id = p_core_empresa for update;
  if not found or v_e.estado <> 'activa' then raise exception 'FEL_NO_AUTORIZADO: empresa no disponible'; end if;
  select * into v_v from public.core_vinculos where core_empresa_id = p_core_empresa and core_user_id = p_core_user;
  if not found or v_v.estado <> 'activo' then raise exception 'FEL_NO_AUTORIZADO: persona sin vínculo vigente'; end if;
  v_p := public.fel__core_filtrar_permisos(p_permisos);
  if coalesce(array_length(v_p, 1), 0) = 0 then raise exception 'FEL_NO_AUTORIZADO: sin permisos de FEL'; end if;
  select u.email into v_correo from auth.users u where u.id = v_v.fel_user_id and u.email_confirmed_at is not null;
  if v_correo is distinct from 'core-' || substr(replace(v_v.fel_user_id::text, '-', ''), 1, 12) || '@fel.invalid' then raise exception 'FEL_NO_AUTORIZADO: la cuenta vinculada no es una cuenta de CORE'; end if;   -- jamás se pone una contraseña a una cuenta que no sea la sintética de CORE
  if exists (select 1 from public.plataforma_admins pa where pa.user_id = v_v.fel_user_id) or exists (select 1 from public.miembros m where m.user_id = v_v.fel_user_id and m.empresa_id <> v_e.empresa_id) then raise exception 'FEL_NO_AUTORIZADO: la cuenta vinculada no es exclusiva de esta empresa'; end if;
  if (select count(*) from public.fel_core_sesiones where fel_user_id = v_v.fel_user_id and creada_en > now() - interval '1 minute') >= 10 then raise exception 'FEL_REGLA: demasiados intentos de entrada; espera un momento'; end if;
  if exists (select 1 from public.fel_core_sesiones where concesion = p_concesion) then raise exception 'FEL_NO_AUTORIZADO: la concesión ya abrió una sesión'; end if;   -- el pase es de un solo uso
  update public.fel_core_sesiones set estado = 'cerrada', cerrada_en = now(), motivo = 'apertura_reemplazada', clave_hasta = null where fel_user_id = v_v.fel_user_id and estado = 'abriendo';
  v_rol := public.fel__core_miembro_sincronizar(v_e.empresa_id, v_v.fel_user_id, v_p, true);
  v_clave := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.fel_core_sesiones (core_empresa_id, core_user_id, fel_user_id, concesion, permisos, estado, clave_hasta, vence_en, sistema_hasta)
  values (p_core_empresa, p_core_user, v_v.fel_user_id, p_concesion, v_p, 'abriendo', now() + interval '20 seconds', now() + interval '30 seconds', now() + make_interval(secs => v_techo)) returning ref into v_ref;
  update auth.users set encrypted_password = extensions.crypt(v_clave, extensions.gen_salt('bf')) where id = v_v.fel_user_id;
  return jsonb_build_object('ref', v_ref, 'correo', v_correo, 'clave', v_clave, 'rol', v_rol);
end $$;

-- Confirma la sesión: comprueba que la sesión de Auth existe y es de ESA cuenta, la liga, borra la contraseña efímera y empieza el arrendamiento. Cualquier fallo CIERRA el intento y lo informa SIN lanzar excepción
-- (una excepción deshace la propia transacción y dejaría la contraseña puesta): devuelve ok = false y el motivo.
create or replace function public.fel_core_credencial_confirmar(p_ref uuid, p_auth_session uuid, p_lease_s integer default 180) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_s public.fel_core_sesiones; v_emp uuid; v_lease integer := least(greatest(coalesce(p_lease_s, 180), 30), 600); v_nombre text; v_rol text;
begin
  select * into v_s from public.fel_core_sesiones where ref = p_ref for update;
  if not found or v_s.estado <> 'abriendo' then return jsonb_build_object('ok', false, 'motivo', 'apertura_no_valida'); end if;
  if v_s.vence_en <= now() then perform public.fel__core_cerrar(p_ref, 'apertura_vencida'); return jsonb_build_object('ok', false, 'motivo', 'apertura_no_valida'); end if;
  if p_auth_session is null or not exists (select 1 from auth.sessions a where a.id = p_auth_session and a.user_id = v_s.fel_user_id) then
    perform public.fel__core_cerrar(p_ref, 'sesion_de_auth_invalida'); return jsonb_build_object('ok', false, 'motivo', 'sesion_de_auth_no_corresponde'); end if;
  if exists (select 1 from public.fel_core_sesiones x where x.auth_session_id = p_auth_session) then perform public.fel__core_cerrar(p_ref, 'sesion_de_auth_repetida'); return jsonb_build_object('ok', false, 'motivo', 'sesion_de_auth_repetida'); end if;
  update auth.users set encrypted_password = '' where id = v_s.fel_user_id;
  update public.fel_core_sesiones set estado = 'activa', auth_session_id = p_auth_session, clave_hasta = null, verificada_en = now(), vence_en = least(now() + make_interval(secs => v_lease), sistema_hasta) where ref = p_ref;
  select empresa_id into v_emp from public.core_empresas where core_empresa_id = v_s.core_empresa_id;
  select coalesce(nullif(pf.nombre, ''), 'Persona de CORE'), m.rol into v_nombre, v_rol from public.perfiles pf left join public.miembros m on m.user_id = pf.user_id and m.empresa_id = v_emp where pf.user_id = v_s.fel_user_id;
  perform public.fel__core_auditar(v_emp, 'core.sesion_abierta', 'fel_core_sesion', left(p_ref::text, 8), jsonb_build_object('rol', v_rol), v_s.fel_user_id);
  return jsonb_build_object('ok', true, 'nombre', v_nombre, 'rol', v_rol, 'empresa_id', v_emp);
end $$;

-- El inicio de sesión en Auth falló: borra la contraseña efímera y cierra el intento. Idempotente.
create or replace function public.fel_core_credencial_anular(p_ref uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin perform public.fel__core_cerrar(p_ref, 'inicio_de_sesion_fallido'); end $$;

-- ¿Esta sesión de Auth es una sesión de CORE activa? (el servidor la consulta una vez por sesión y la recuerda). Nulo = no lo es.
create or replace function public.fel_core_sesion_de_auth(p_auth_session uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select (select jsonb_build_object('ref', s.ref, 'core_empresa', s.core_empresa_id, 'core_user', s.core_user_id, 'concesion', s.concesion, 'permisos', to_jsonb(s.permisos),
                                    'verificada_en_ms', (extract(epoch from s.verificada_en) * 1000)::bigint, 'ahora_ms', (extract(epoch from clock_timestamp()) * 1000)::bigint)
            from public.fel_core_sesiones s where s.auth_session_id = p_auth_session and s.estado = 'activa')
$$;

create or replace function public.fel_core_lease_renovar(p_auth_session uuid, p_permisos text[], p_lease_s integer default 180) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ref uuid;
begin
  select ref into v_ref from public.fel_core_sesiones where auth_session_id = p_auth_session and estado = 'activa';
  if v_ref is null then return jsonb_build_object('ok', false, 'motivo', 'sesion_no_activa'); end if;
  return public.fel__core_renovar(v_ref, p_permisos, p_lease_s, null, false);
end $$;

create or replace function public.fel_core_revocar(p_auth_session uuid, p_motivo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ref uuid;
begin
  select ref into v_ref from public.fel_core_sesiones where auth_session_id = p_auth_session and estado = 'activa';
  if v_ref is null then return jsonb_build_object('cerrada', false); end if;
  return public.fel__core_cerrar(v_ref, p_motivo);
end $$;

-- APAGADO COMPLETO (procedimiento del operador; service_role): cierra TODAS las sesiones ligadas a CORE ya abiertas, borra cualquier contraseña efímera, desactiva las membresías de las personas vinculadas y deja una sola
-- línea de auditoría. Idempotente. Se ejecuta tras quitar FEL_CORE (o sin quitarlo, para un corte inmediato). Sin esto, quitar FEL_CORE ya hace que las sesiones mueran solas al vencer su arrendamiento (≤ FEL_CORE_LEASE_S).
create or replace function public.fel_core_apagar() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0; v_pw integer := 0; v_m integer := 0; v_au integer := 0;
begin
  for r in select ref from public.fel_core_sesiones where estado <> 'cerrada' order by creada_en loop perform public.fel__core_cerrar(r.ref, 'apagado'); n := n + 1; end loop;
  begin delete from auth.sessions where user_id in (select fel_user_id from public.core_vinculos); get diagnostics v_au = row_count; exception when others then v_au := -1; end;   -- las cuentas de CORE son SOLO de CORE: ninguna sesión suya de Auth debe sobrevivir al apagado
  begin update auth.users u set encrypted_password = '' where coalesce(u.encrypted_password, '') <> '' and exists (select 1 from public.core_vinculos v where v.fel_user_id = u.id); get diagnostics v_pw = row_count; exception when others then v_pw := -1; end;
  update public.miembros m set activo = false where m.activo and exists (select 1 from public.core_vinculos v join public.core_empresas c on c.core_empresa_id = v.core_empresa_id where v.fel_user_id = m.user_id and c.empresa_id = m.empresa_id); get diagnostics v_m = row_count;
  perform public.fel__core_auditar(null, 'core.apagado', 'core', 'apagar', jsonb_build_object('sesiones_cerradas', n, 'sesiones_auth_borradas', v_au, 'contrasenas_borradas', v_pw, 'membresias_desactivadas', v_m));
  return jsonb_build_object('sesiones_cerradas', n, 'sesiones_auth_borradas', v_au, 'contrasenas_borradas', v_pw, 'membresias_desactivadas', v_m);
end $$;

-- ============================================================ FUNCIONES DEL SISTEMA (trabajador en nexa-sys; solo fel_sys_*)
-- Vincula (idempotente) a la persona de CORE con su cuenta de FEL. La cuenta de Auth (correo sintético core-<12 hex>@fel.invalid) la creó ANTES el trabajador por la API de administración; aquí se comprueba que es exactamente esa cuenta,
-- que no es de la plataforma ni miembro de otra empresa y que no tiene contraseña. Jamás se vincula a una persona de FEL ya existente (ni se le da una forma de entrar).
create or replace function public.fel_sys_core_vincular(p_core_empresa uuid, p_core_user uuid, p_fel_user uuid, p_nombre text, p_origen text default 'aprovisionamiento', p_solo_primero boolean default false, p_permisos text[] default null, p_decidido_por uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_e public.core_empresas; v_nombre text := left(btrim(coalesce(p_nombre, '')), 80); v_correo text;
begin
  if p_origen not in ('aprovisionamiento', 'aprobacion', 'primer_admin') then raise exception 'FEL_REGLA: origen de vínculo no válido'; end if;
  select * into v_e from public.core_empresas where core_empresa_id = p_core_empresa for update;
  if not found then raise exception 'FEL_NO_ENCONTRADO: empresa no aprovisionada'; end if;
  if v_e.estado <> 'activa' then raise exception 'FEL_NO_AUTORIZADO: empresa suspendida'; end if;
  if length(v_nombre) < 3 then v_nombre := 'Persona de CORE'; end if;
  if exists (select 1 from public.core_vinculos where core_empresa_id = p_core_empresa and core_user_id = p_core_user) then
    update public.core_solicitudes set estado = 'completada' where core_empresa_id = p_core_empresa and core_user_id = p_core_user and estado in ('pendiente', 'aprobada');
    return jsonb_build_object('creado', false); end if;
  if p_solo_primero and exists (select 1 from public.core_vinculos where core_empresa_id = p_core_empresa) then raise exception 'FEL_NO_AUTORIZADO: la empresa ya tiene personas vinculadas'; end if;   -- regla del primer administrador, atómica (la fila de la empresa está bloqueada)
  select u.email into v_correo from auth.users u where u.id = p_fel_user;
  if v_correo is distinct from 'core-' || substr(replace(p_fel_user::text, '-', ''), 1, 12) || '@fel.invalid' then raise exception 'FEL_NO_AUTORIZADO: la cuenta de FEL no es una cuenta sintética de CORE'; end if;
  if exists (select 1 from public.plataforma_admins pa where pa.user_id = p_fel_user) or exists (select 1 from public.miembros m where m.user_id = p_fel_user and m.empresa_id <> v_e.empresa_id) or exists (select 1 from public.core_vinculos where fel_user_id = p_fel_user) then raise exception 'FEL_NO_AUTORIZADO: la cuenta de FEL no es exclusiva de esta persona'; end if;
  insert into public.perfiles (user_id, nombre) values (p_fel_user, v_nombre) on conflict (user_id) do nothing;
  insert into public.core_vinculos (core_empresa_id, core_user_id, fel_user_id, origen, decidido_por) values (p_core_empresa, p_core_user, p_fel_user, p_origen, p_decidido_por);
  if p_permisos is not null then perform public.fel__core_miembro_sincronizar(v_e.empresa_id, p_fel_user, p_permisos, false); end if;   -- rol inicial ya definido, pero INACTIVO: solo se activa con una sesión ligada a una concesión vigente
  update public.core_solicitudes set estado = 'completada' where core_empresa_id = p_core_empresa and core_user_id = p_core_user and estado in ('pendiente', 'aprobada');
  perform public.fel__core_auditar(v_e.empresa_id, 'core.persona_vinculada', 'core_vinculo', left(p_core_user::text, 8), jsonb_build_object('origen', p_origen, 'rol_inicial', p_permisos is not null), p_decidido_por);
  return jsonb_build_object('creado', true);
end $$;

-- Solicitudes listas para vincular: las APROBADAS por un administrador y, solo si el trabajador lo habilita expresamente (FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN=1), la primera persona con permiso de administración de una empresa sin vínculos.
create or replace function public.fel_sys_core_solicitudes_tomar(p_autovincular boolean default false, p_limite integer default 20) returns jsonb
language sql stable security definer set search_path = '' as $$
  with aprobadas as (
    select s.core_empresa_id, s.core_user_id, s.nombre, 'aprobacion'::text as origen, s.decidida_por, s.solicitada_en
      from public.core_solicitudes s join public.core_empresas e on e.core_empresa_id = s.core_empresa_id and e.estado = 'activa' where s.estado = 'aprobada'),
  primeras as (
    select distinct on (s.core_empresa_id) s.core_empresa_id, s.core_user_id, s.nombre, 'primer_admin'::text as origen, null::uuid as decidida_por, s.solicitada_en
      from public.core_solicitudes s join public.core_empresas e on e.core_empresa_id = s.core_empresa_id and e.estado = 'activa'
     where coalesce(p_autovincular, false) and s.estado = 'pendiente' and s.puede_administrar and not exists (select 1 from public.core_vinculos v where v.core_empresa_id = s.core_empresa_id)
     order by s.core_empresa_id, s.solicitada_en, s.core_user_id),
  todas as (select * from aprobadas union all select * from primeras order by solicitada_en limit least(greatest(coalesce(p_limite, 20), 1), 100))
  select coalesce(jsonb_agg(jsonb_build_object('core_empresa', t.core_empresa_id, 'core_user', t.core_user_id, 'nombre', t.nombre, 'origen', t.origen, 'decidida_por', t.decidida_por) order by t.solicitada_en), '[]'::jsonb) from todas t
$$;

-- Aprovisiona (idempotente) la empresa de CORE: empresa de FEL con el MISMO identificador, cuenta de bolsón SIMULADA, canal simulado y, opcionalmente, el administrador inicial (cuenta de Auth ya creada por el trabajador).
create or replace function public.fel_sys_core_aprovisionar(p_core_empresa uuid, p_aprov uuid, p_empresa jsonb, p_admin jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ce public.core_empresas; v_emp uuid; v_reg uuid; v_cuenta uuid; v_creada boolean := false; v_nit text := upper(btrim(coalesce(p_empresa ->> 'nit', ''))); v_admin jsonb := null;
begin
  select * into v_ce from public.core_empresas where core_empresa_id = p_core_empresa for update;
  if found then v_emp := v_ce.empresa_id;
  else
    if p_core_empresa is null then raise exception 'FEL_REGLA: falta el identificador de la empresa de CORE'; end if;
    if v_nit !~ '^[0-9A-Z-]{2,20}$' then raise exception 'FEL_REGLA: NIT ausente o con formato no admitido'; end if;
    if exists (select 1 from public.empresas where nit = v_nit) then raise exception 'FEL_CONFLICTO: ya existe en FEL otra empresa con ese NIT'; end if;
    select id into v_reg from public.regimenes_fiscales where codigo = 'general' and estado <> 'obsoleto' order by version desc limit 1;
    if v_reg is null then raise exception 'FEL_NO_ENCONTRADO: régimen general no disponible'; end if;
    insert into public.empresas (id, nombre_comercial, razon_social, nit, regimen_id, estado, emision_real_habilitada)
    values (p_core_empresa, left(btrim(coalesce(nullif(p_empresa ->> 'nombre_comercial', ''), p_empresa ->> 'razon_social', 'Empresa de CORE')), 200),
            left(btrim(coalesce(nullif(p_empresa ->> 'razon_social', ''), p_empresa ->> 'nombre_comercial', 'Empresa de CORE')), 200), v_nit, v_reg, 'habilitada', false)
    returning id into v_emp;
    insert into public.core_empresas (core_empresa_id, empresa_id, aprovisionamiento_id) values (p_core_empresa, v_emp, p_aprov);
    v_creada := true;
  end if;
  -- cuenta de bolsón SIMULADA propia de la empresa (referencia = identificador de CORE; jamás credenciales). Mismas tablas y reglas iniciales que fel_admin_bolson_cuenta_crear.
  select id into v_cuenta from public.bolson_cuentas where proveedor_id = 'digifact' and ambiente = 'simulado' and referencia_externa = 'core:' || p_core_empresa::text;
  if v_cuenta is null then
    insert into public.bolson_cuentas (proveedor_id, ambiente, referencia_externa, unidad) values ('digifact', 'simulado', 'core:' || p_core_empresa::text, 'documento') returning id into v_cuenta;
    insert into public.bolson_saldos (cuenta_id) values (v_cuenta) on conflict do nothing;
    perform public.fel__bolson_sembrar_reglas(null, v_cuenta);
    perform public.fel__core_auditar(v_emp, 'core.bolson_creado', 'bolson_cuenta', v_cuenta::text, jsonb_build_object('proveedor', 'digifact', 'ambiente', 'simulado'));
  end if;
  insert into public.empresa_canales (empresa_id, proveedor_id, ambiente, habilitado) values (v_emp, 'mock', 'simulado', true) on conflict do nothing;
  update public.core_empresas set bolson_cuenta_id = v_cuenta, estado = 'activa', aprovisionamiento_id = p_aprov, actualizada_en = now() where core_empresa_id = p_core_empresa;
  update public.empresas set estado = 'habilitada' where id = v_emp and estado = 'suspendida' and not v_creada and coalesce(v_ce.estado, 'activa') = 'suspendida';   -- «reanudar»: la empresa vuelve a estar disponible
  if p_admin is not null and (p_admin ->> 'core_user') is not null and (p_admin ->> 'fel_user') is not null then
    v_admin := public.fel_sys_core_vincular(p_core_empresa, (p_admin ->> 'core_user')::uuid, (p_admin ->> 'fel_user')::uuid, p_admin ->> 'nombre', 'aprovisionamiento', false, case when jsonb_typeof(p_admin -> 'permisos') = 'array' then array(select jsonb_array_elements_text(p_admin -> 'permisos')) end);
  end if;
  perform public.fel__core_auditar(v_emp, case when v_creada then 'core.empresa_aprovisionada' else 'core.aprovisionamiento_repetido' end, 'core_empresa', p_core_empresa::text, jsonb_build_object('aprovisionamiento', p_aprov, 'emision_real_habilitada', false));
  return jsonb_build_object('empresa_id', v_emp, 'bolson_cuenta_id', v_cuenta, 'creada', v_creada, 'admin', v_admin);
end $$;

-- Suspende o reanuda la empresa en FEL (desactivar/suspender del módulo en CORE): cierra todas sus sesiones ligadas y desactiva sus membresías. Idempotente.
create or replace function public.fel_sys_core_empresa_estado(p_core_empresa uuid, p_estado text, p_aprov uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ce public.core_empresas; n integer := 0; r record;
begin
  if p_estado not in ('activa', 'suspendida') then raise exception 'FEL_REGLA: estado no válido'; end if;
  select * into v_ce from public.core_empresas where core_empresa_id = p_core_empresa for update;
  if not found then return jsonb_build_object('existe', false); end if;
  if p_estado = 'suspendida' then
    for r in select ref from public.fel_core_sesiones where core_empresa_id = p_core_empresa and estado <> 'cerrada' loop perform public.fel__core_cerrar(r.ref, 'empresa_suspendida'); n := n + 1; end loop;
    update public.miembros set activo = false where empresa_id = v_ce.empresa_id and user_id in (select fel_user_id from public.core_vinculos where core_empresa_id = p_core_empresa) and activo;
    update public.empresas set estado = 'suspendida' where id = v_ce.empresa_id and estado = 'habilitada';
  else
    update public.empresas set estado = 'habilitada' where id = v_ce.empresa_id and estado = 'suspendida';
  end if;
  update public.core_empresas set estado = p_estado, aprovisionamiento_id = coalesce(p_aprov, aprovisionamiento_id), actualizada_en = now() where core_empresa_id = p_core_empresa;
  perform public.fel__core_auditar(v_ce.empresa_id, 'core.empresa_' || p_estado, 'core_empresa', p_core_empresa::text, jsonb_build_object('sesiones_cerradas', n));
  return jsonb_build_object('existe', true, 'sesiones_cerradas', n);
end $$;

-- Sesiones activas que toca verificar con CORE por el SISTEMA (las más antiguas primero; sin consultas redundantes: solo las no confirmadas por el sistema hace más de p_antiguedad_s segundos).
create or replace function public.fel_sys_core_sesiones_pendientes(p_antiguedad_s integer, p_limite integer default 50) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('ref', t.ref, 'concesion', t.concesion, 'permisos', to_jsonb(t.permisos)) order by coalesce(t.sistema_en, t.creada_en)), '[]'::jsonb)
    from (select ref, concesion, permisos, sistema_en, creada_en from public.fel_core_sesiones
           where estado = 'activa' and coalesce(sistema_en, creada_en) <= now() - make_interval(secs => greatest(coalesce(p_antiguedad_s, 0), 0))
           order by coalesce(sistema_en, creada_en) limit least(greatest(coalesce(p_limite, 50), 1), 200)) t
$$;
create or replace function public.fel_sys_core_lease_renovar(p_ref uuid, p_permisos text[], p_lease_s integer default 180, p_techo_s integer default 300) returns jsonb
language sql security definer set search_path = '' as $$ select public.fel__core_renovar(p_ref, p_permisos, p_lease_s, p_techo_s, true) $$;
create or replace function public.fel_sys_core_revocar(p_ref uuid, p_motivo text) returns jsonb
language sql security definer set search_path = '' as $$ select public.fel__core_cerrar(p_ref, p_motivo) $$;

-- Limpieza (cada ciclo del trabajador): cierra sesiones cuya sesión de Auth ya no existe (cierre de sesión) o cuyo arrendamiento venció, intentos de apertura abandonados, contraseñas efímeras vencidas (ninguna cuenta vinculada
-- conserva contraseña) y membresías sin sesión viva; borra el historial de sesiones cerradas de más de 30 días.
create or replace function public.fel_sys_core_limpiar() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; n_ses integer := 0; n_ab integer := 0; n_pw integer := 0; n_m integer := 0; n_h integer := 0;
begin
  for r in select s.ref from public.fel_core_sesiones s where s.estado = 'activa' and (s.vence_en <= now() or not exists (select 1 from auth.sessions a where a.id = s.auth_session_id)) loop perform public.fel__core_cerrar(r.ref, 'sesion_terminada_o_vencida'); n_ses := n_ses + 1; end loop;
  for r in select s.ref from public.fel_core_sesiones s where s.estado = 'abriendo' and s.vence_en <= now() loop perform public.fel__core_cerrar(r.ref, 'apertura_abandonada'); n_ab := n_ab + 1; end loop;
  begin
    update auth.users u set encrypted_password = '' where coalesce(u.encrypted_password, '') <> '' and exists (select 1 from public.core_vinculos v where v.fel_user_id = u.id)
       and not exists (select 1 from public.fel_core_sesiones s where s.fel_user_id = u.id and s.estado = 'abriendo' and s.clave_hasta > now());
    get diagnostics n_pw = row_count;
  exception when others then n_pw := -1; end;
  update public.miembros m set activo = false
   where m.activo and exists (select 1 from public.core_vinculos v join public.core_empresas c on c.core_empresa_id = v.core_empresa_id where v.fel_user_id = m.user_id and c.empresa_id = m.empresa_id)
     and not exists (select 1 from public.fel_core_sesiones s where s.fel_user_id = m.user_id and s.estado <> 'cerrada');
  get diagnostics n_m = row_count;
  delete from public.fel_core_sesiones where estado = 'cerrada' and cerrada_en < now() - interval '30 days'; get diagnostics n_h = row_count;
  return jsonb_build_object('sesiones', n_ses, 'aperturas', n_ab, 'contrasenas', n_pw, 'membresias', n_m, 'historial', n_h);
end $$;

create or replace function public.fel_sys_core_auditar(p_core_empresa uuid, p_accion text, p_datos jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_emp uuid;
begin
  select empresa_id into v_emp from public.core_empresas where core_empresa_id = p_core_empresa;
  perform public.fel__core_auditar(v_emp, left(p_accion, 60), 'core_empresa', p_core_empresa::text, p_datos);
end $$;
-- Corte inmediato desde el sistema (mismo efecto que el procedimiento del operador): cuando el trabajador arranca con FEL_CORE_APAGAR=1.
create or replace function public.fel_sys_core_apagar() returns jsonb
language sql security definer set search_path = '' as $$ select public.fel_core_apagar() $$;

-- ============================================================ API (Data API): administración de las personas de CORE de LA empresa de la sesión. Identidad = JWT (fel__sesion_empresa(null)); permiso `core.vincular`.
create or replace function api.core_vinculos_listar() returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_emp uuid; v_mfa boolean; v_h text; v_ce public.core_empresas;
begin
  select o_user, o_empresa, o_mfa, o_hash into v_user, v_emp, v_mfa, v_h from public.fel__sesion_empresa(null);
  perform public.fel__exigir_permiso(v_user, v_emp, 'core.vincular');
  select * into v_ce from public.core_empresas where empresa_id = v_emp;
  if not found then return jsonb_build_object('conectada', false, 'vinculos', '[]'::jsonb, 'solicitudes', '[]'::jsonb); end if;
  return jsonb_build_object('conectada', true, 'estado', v_ce.estado,
    'vinculos', (select coalesce(jsonb_agg(jsonb_build_object('core_user', v.core_user_id, 'nombre', coalesce(p.nombre, ''), 'estado', v.estado, 'origen', v.origen, 'creado_en', v.creado_en,
                   'sesiones_activas', (select count(*) from public.fel_core_sesiones s where s.fel_user_id = v.fel_user_id and s.estado = 'activa' and s.vence_en > now())) order by v.creado_en), '[]'::jsonb)
                   from public.core_vinculos v left join public.perfiles p on p.user_id = v.fel_user_id where v.core_empresa_id = v_ce.core_empresa_id),
    'solicitudes', (select coalesce(jsonb_agg(jsonb_build_object('core_user', s.core_user_id, 'nombre', s.nombre, 'correo', s.correo, 'estado', s.estado, 'intentos', s.intentos, 'solicitada_en', s.solicitada_en, 'ultima_en', s.ultima_en) order by s.ultima_en desc), '[]'::jsonb)
                     from public.core_solicitudes s where s.core_empresa_id = v_ce.core_empresa_id and s.estado in ('pendiente', 'aprobada', 'rechazada')));
end $$;

create or replace function api.core_vinculo_decidir(p_core_user uuid, p_decision text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_emp uuid; v_mfa boolean; v_h text; v_ce public.core_empresas; v_v public.core_vinculos; r record; n integer := 0;
begin
  select o_user, o_empresa, o_mfa, o_hash into v_user, v_emp, v_mfa, v_h from public.fel__sesion_empresa(null);
  perform public.fel__exigir_permiso(v_user, v_emp, 'core.vincular');
  if p_decision not in ('aprobar', 'rechazar', 'revocar', 'reactivar') then raise exception 'FEL_REGLA: decisión no válida'; end if;
  if p_decision in ('aprobar', 'reactivar') then perform public.fel__exigir_aal2(); end if;   -- dar acceso exige verificación en dos pasos; quitarlo, no
  select * into v_ce from public.core_empresas where empresa_id = v_emp for update;
  if not found then raise exception 'FEL_REGLA: la empresa no está conectada a NEXA CORE'; end if;
  if v_ce.estado <> 'activa' then raise exception 'FEL_REGLA: la empresa está suspendida en CORE'; end if;
  if p_decision = 'aprobar' then
    update public.core_solicitudes set estado = 'aprobada', decidida_por = v_user, decidida_en = now() where core_empresa_id = v_ce.core_empresa_id and core_user_id = p_core_user and estado in ('pendiente', 'rechazada');
    if not found then raise exception 'FEL_NO_ENCONTRADO: no hay una solicitud pendiente de esa persona'; end if;
  elsif p_decision = 'rechazar' then
    update public.core_solicitudes set estado = 'rechazada', decidida_por = v_user, decidida_en = now() where core_empresa_id = v_ce.core_empresa_id and core_user_id = p_core_user and estado = 'pendiente';
    if not found then raise exception 'FEL_NO_ENCONTRADO: no hay una solicitud pendiente de esa persona'; end if;
  else
    select * into v_v from public.core_vinculos where core_empresa_id = v_ce.core_empresa_id and core_user_id = p_core_user for update;
    if not found then raise exception 'FEL_NO_ENCONTRADO: esa persona no está vinculada'; end if;
    if p_decision = 'revocar' then
      if v_v.fel_user_id = v_user then raise exception 'FEL_REGLA: no puedes revocar tu propio vínculo'; end if;
      if v_v.estado = 'revocado' then return jsonb_build_object('estado', 'revocado', 'sesiones_cerradas', 0); end if;
      update public.core_vinculos set estado = 'revocado', decidido_por = v_user, actualizado_en = now() where core_empresa_id = v_ce.core_empresa_id and core_user_id = p_core_user;
      for r in select ref from public.fel_core_sesiones where fel_user_id = v_v.fel_user_id and estado <> 'cerrada' loop perform public.fel__core_cerrar(r.ref, 'vinculo_revocado'); n := n + 1; end loop;
      update public.miembros set activo = false where empresa_id = v_emp and user_id = v_v.fel_user_id and activo;
    else
      if v_v.estado = 'activo' then return jsonb_build_object('estado', 'activo'); end if;
      update public.core_vinculos set estado = 'activo', decidido_por = v_user, actualizado_en = now() where core_empresa_id = v_ce.core_empresa_id and core_user_id = p_core_user;
    end if;
  end if;
  perform public.fel_auditar(v_emp, v_user, 'core.vinculo_' || case p_decision when 'aprobar' then 'aprobado' when 'rechazar' then 'rechazado' when 'revocar' then 'revocado' else 'reactivado' end, 'core_vinculo', left(p_core_user::text, 8), '{}'::jsonb, 'fel-api');
  return jsonb_build_object('estado', case p_decision when 'aprobar' then 'aprobada' when 'rechazar' then 'rechazada' when 'revocar' then 'revocado' else 'activo' end, 'sesiones_cerradas', n);
end $$;

-- ============================================================ privilegios: nadie (public/anon/authenticated); las del proceso de usuario → service_role y nexa_app; las del sistema → service_role y nexa_sys (solo fel_sys_*); las de api → authenticated
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
            and (p.proname like 'fel\_core\_%' or p.proname like 'fel\_sys\_core\_%' or p.proname like 'fel\_\_core\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname like 'fel\_\_core\_%' then continue; end if;   -- internas: nadie
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname like 'fel\_core\_%' and f.proname <> 'fel_core_apagar' and exists (select 1 from pg_roles where rolname = 'nexa_app') then execute format('grant execute on function %s to nexa_app', f.sig); end if;
    if f.proname like 'fel\_sys\_core\_%' and exists (select 1 from pg_roles where rolname = 'nexa_sys') then execute format('grant execute on function %s to nexa_sys', f.sig); end if;
  end loop;
end $$;
revoke all on function api.core_vinculos_listar(), api.core_vinculo_decidir(uuid, text) from public, anon;
grant execute on function api.core_vinculos_listar(), api.core_vinculo_decidir(uuid, text) to authenticated;

comment on table public.core_empresas is 'M-CORE: empresa de NEXA CORE (referencia externa) ↔ empresa de FEL. Sin credenciales.';
comment on table public.core_vinculos is 'M-CORE: persona de CORE ↔ cuenta de FEL exclusiva (correo sintético, sin contraseña permanente). Sin vínculo no hay acceso.';
comment on table public.core_solicitudes is 'M-CORE: personas con pase válido de CORE pendientes de vincular (las decide un administrador de FEL).';
comment on table public.fel_core_sesiones is 'M-CORE: sesión de FEL ligada a una concesión de CORE (sesión de Supabase Auth + arrendamiento que impone fel__sesion_viva).';
commit;
