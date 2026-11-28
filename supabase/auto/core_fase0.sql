-- NEXA CORE · FASE 0 (infraestructura inicial). GENERADO por core/herramientas/generar_fase0.py desde las migraciones probadas C00…C11 (commit del candidato en el informe). NO EDITAR A MANO.
-- Qué hace: crea los esquemas core / api / core_sys / core_rls con sus tablas, funciones y privilegios mínimos, y registra el módulo «operaciones» SOLO en el catálogo.
-- Qué NO hace: no toca ninguna tabla, política, función ni dato de NEXA (public); no activa módulos ni crea empresas ni administradores; no expone nada por la Data API; no usa Edge Functions.
-- Seguridad de la ejecución: una transacción; lock_timeout 5 s (no bloquea el inicio de sesión de NEXA si no obtiene el bloqueo: falla y se reintenta); el disparador sobre auth.users se crea al FINAL y nunca puede impedir un registro (captura sus errores).
-- Si cualquier comprobación falla, todo se deshace. Reversión completa (solo desarrollo/ensayo): core/supabase/migraciones/reversion.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _core_f0 (clave text primary key, valor text) on commit drop;
insert into _core_f0 values ('nuevo', (not exists (select 1 from pg_namespace where nspname = 'core'))::text);
insert into _core_f0 select 'huella_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q);
do $g$ begin
  if to_regclass('public.pa_profiles') is null or to_regclass('public.pa_docs') is null then raise exception 'CORE fase 0 detenida: no existe NEXA (public.pa_profiles / public.pa_docs)'; end if;
  if to_regclass('core.parametros') is null and exists (select 1 from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls') and (exists (select 1 from pg_class c where c.relnamespace = pg_namespace.oid) or exists (select 1 from pg_proc p where p.pronamespace = pg_namespace.oid))) then
    raise exception 'CORE fase 0 detenida: ya existe un esquema core/api/core_sys/core_rls con objetos que no son de CORE'; end if;
end $g$;

-- ====== C00_roles ======
-- NEXA CORE · C00 · rol de los módulos/procesos (sin contraseña, sin herencia, sin inicio de sesión). NO se concede a «authenticator»: la Data API no puede asumirlo; solo la pasarela, por conexión directa, con SET ROLE.
-- Quien instala (p. ej. el rol postgres de Supabase, sin superusuario) queda autorizado a SET ROLE core_worker (PostgreSQL 16+: ADMIN no basta para asumirlo).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'core_worker') then create role core_worker nologin noinherit; end if;
  if not pg_has_role(current_user, 'core_worker', 'set') then execute format('grant core_worker to %I with set true, inherit false', current_user); end if;
end $$;

-- ====== C01_base_empresas_identidad ======
-- NEXA CORE · C01 · esquema, parámetros, identidad (perfiles, administradores de plataforma), empresas, membresías e invitaciones.
-- Aditiva e idempotente. Las tablas NO se exponen por la Data API: todo acceso es por funciones del esquema `api` (SECURITY DEFINER, search_path vacío) con identidad real (auth.uid() + sesión viva).
-- Patrones reutilizados de NEXA FEL (empresas, perfiles, miembros con permisos extra/revocados, invitaciones, parámetros de plataforma, sesión viva y aal2); aquí se generalizan a varias empresas Y varios módulos.
create schema if not exists core;
create schema if not exists api;
revoke all on schema core from public, anon, authenticated;
revoke all on schema api from public, anon;
grant usage on schema api to authenticated;

create table if not exists core.parametros (
  clave text primary key, valor numeric not null check (valor >= 0), descripcion text not null, actualizado_en timestamptz not null default now()
);
insert into core.parametros (clave, valor, descripcion) values
  ('plataforma_mfa_obligatoria', 1, 'Las operaciones de plataforma exigen sesión aal2 (verificación en dos pasos)'),
  ('registro_publico', 0, 'Permite que una persona cree su propia empresa (0 = solo plataforma)'),
  ('invitacion_dias', 7, 'Días de vigencia de una invitación'),
  ('suscripcion_gracia_dias', 3, 'Días de gracia tras vencer una suscripción antes de bloquear módulos'),
  ('eventos_retencion_dias', 90, 'Días que se conservan los eventos ya consumidos')
on conflict (clave) do nothing;

create table if not exists core.perfiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  nombre text, activo boolean not null default true, creado_en timestamptz not null default now()
);
create table if not exists core.plataforma_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  nivel text not null default 'maestro' check (nivel in ('maestro', 'soporte')),
  activo boolean not null default true, creado_en timestamptz not null default now()
);
create table if not exists core.empresas (
  id uuid primary key default gen_random_uuid(),
  nombre_comercial text not null check (length(btrim(nombre_comercial)) between 2 and 120),
  razon_social text, nit text check (nit is null or nit ~ '^[0-9A-Z-]{2,20}$'),
  pais char(2) not null default 'GT', moneda char(3) not null default 'GTQ', zona_horaria text not null default 'America/Guatemala',
  estado text not null default 'activa' check (estado in ('activa', 'suspendida', 'baja')),
  creado_por uuid references auth.users (id), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now()
);
create unique index if not exists empresas_nit_uq on core.empresas (nit) where nit is not null and estado <> 'baja';
create table if not exists core.membresias (
  empresa_id uuid not null references core.empresas (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  estado text not null default 'activa' check (estado in ('activa', 'suspendida')),
  invitado_por uuid references auth.users (id), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  primary key (empresa_id, user_id)
);
alter table core.membresias add column if not exists alcance jsonb not null default '{}'::jsonb;   -- atributos por módulo, p. ej. {"operaciones":{"region":"1","branch":"X"}}
alter table core.membresias add column if not exists origen text not null default 'core' check (origen in ('core', 'operaciones'));
create index if not exists membresias_user_idx on core.membresias (user_id) where estado = 'activa';
create table if not exists core.invitaciones (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references core.empresas (id) on delete cascade,
  email text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  roles jsonb not null default '[]'::jsonb,   -- [{modulo, codigo}] que se asignan al aceptar
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aceptada', 'revocada', 'vencida')),
  invitado_por uuid references auth.users (id), user_id uuid references auth.users (id),
  expira_en timestamptz not null, creado_en timestamptz not null default now(), aceptada_en timestamptz
);
create index if not exists invitaciones_email_idx on core.invitaciones (email) where estado = 'pendiente';
alter table core.parametros enable row level security;
alter table core.perfiles enable row level security;
alter table core.plataforma_admins enable row level security;
alter table core.empresas enable row level security;
alter table core.membresias enable row level security;
alter table core.invitaciones enable row level security;

-- ====== C02_catalogos_roles_permisos ======
-- NEXA CORE · C02 · catálogo de módulos, permisos por módulo, roles (plantillas globales y propios por empresa) y permisos extra/revocados por persona.
create table if not exists core.modulos (
  codigo text primary key check (codigo ~ '^[a-z][a-z0-9_]{1,19}$'), nombre text not null, descripcion text,
  estado text not null default 'activo' check (estado in ('activo', 'beta', 'retirado')),
  version_api int not null default 1, aprovisionable boolean not null default true, creado_en timestamptz not null default now()
);
alter table core.modulos add column if not exists hospedaje text not null default 'local' check (hospedaje in ('local', 'remoto'));   -- local = mismo proyecto (identidad y RLS compartidas); remoto = otro proyecto (pase de módulo)
alter table core.modulos add column if not exists esquema text;                       -- esquema propio del módulo en este proyecto
alter table core.modulos add column if not exists provisionador text check (provisionador is null or provisionador ~ '^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$');   -- función esquema.nombre(uuid) que prepara los recursos de una empresa (módulos locales)
alter table core.modulos add column if not exists recursos jsonb not null default '[]'::jsonb;                  -- recursos que el módulo prepara al activarse (p. ej. «bolson» en FEL)
alter table core.modulos add column if not exists config_defecto jsonb not null default '{}'::jsonb;            -- configuración inicial de cada empresa
alter table core.modulos add column if not exists config_solo_plataforma text[] not null default '{}';         -- claves que solo la plataforma puede cambiar (p. ej. emision_real_habilitada)
alter table core.modulos add column if not exists url_base text;
create table if not exists core.permisos (
  modulo text not null references core.modulos (codigo) on delete cascade, codigo text not null check (codigo ~ '^[a-z][a-z0-9_.]{1,59}$'),
  descripcion text not null, sensible boolean not null default false, solo_plataforma boolean not null default false,
  primary key (modulo, codigo)
);
create table if not exists core.roles (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid references core.empresas (id) on delete cascade,        -- null = plantilla global
  modulo text not null references core.modulos (codigo) on delete cascade, codigo text not null check (codigo ~ '^[a-z][a-z0-9_]{1,29}$'),
  nombre text not null, sistema boolean not null default false, creado_en timestamptz not null default now()
);
create unique index if not exists roles_uq on core.roles (coalesce(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid), modulo, codigo);
create table if not exists core.rol_permisos (
  rol_id uuid not null references core.roles (id) on delete cascade, permiso_modulo text not null, permiso_codigo text not null,
  primary key (rol_id, permiso_modulo, permiso_codigo),
  foreign key (permiso_modulo, permiso_codigo) references core.permisos (modulo, codigo) on delete cascade
);
create table if not exists core.membresia_roles (
  empresa_id uuid not null, user_id uuid not null, rol_id uuid not null references core.roles (id) on delete cascade,
  primary key (empresa_id, user_id, rol_id),
  foreign key (empresa_id, user_id) references core.membresias (empresa_id, user_id) on delete cascade
);
create table if not exists core.membresia_permisos (
  empresa_id uuid not null, user_id uuid not null, modulo text not null, codigo text not null,
  efecto text not null check (efecto in ('conceder', 'revocar')),
  primary key (empresa_id, user_id, modulo, codigo),
  foreign key (empresa_id, user_id) references core.membresias (empresa_id, user_id) on delete cascade,
  foreign key (modulo, codigo) references core.permisos (modulo, codigo) on delete cascade
);
alter table core.modulos enable row level security;
alter table core.permisos enable row level security;
alter table core.roles enable row level security;
alter table core.rol_permisos enable row level security;
alter table core.membresia_roles enable row level security;
alter table core.membresia_permisos enable row level security;

-- ====== C03_planes_suscripciones_modulos ======
-- NEXA CORE · C03 · planes comerciales, suscripciones por empresa y activación de módulos por empresa (solo definición comercial; el cobro queda fuera de CORE hasta decidir la pasarela).
create table if not exists core.planes (
  codigo text primary key check (codigo ~ '^[a-z][a-z0-9_]{1,29}$'), nombre text not null, descripcion text,
  periodo text not null default 'mensual' check (periodo in ('mensual', 'anual', 'unico')),
  precio_centavos int check (precio_centavos is null or precio_centavos >= 0), moneda char(3) not null default 'GTQ',
  limites jsonb not null default '{}'::jsonb, activo boolean not null default true, creado_en timestamptz not null default now()
);
create table if not exists core.plan_modulos (
  plan_codigo text not null references core.planes (codigo) on delete cascade, modulo text not null references core.modulos (codigo) on delete cascade,
  limites jsonb not null default '{}'::jsonb, primary key (plan_codigo, modulo)
);
create table if not exists core.suscripciones (
  id uuid primary key default gen_random_uuid(), empresa_id uuid not null references core.empresas (id) on delete cascade,
  plan_codigo text not null references core.planes (codigo),
  estado text not null default 'activa' check (estado in ('prueba', 'activa', 'vencida', 'suspendida', 'cancelada')),
  inicia_en timestamptz not null default now(), vence_en timestamptz, renueva boolean not null default false,
  creado_por uuid references auth.users (id), creado_en timestamptz not null default now()
);
create unique index if not exists suscripciones_vigente_uq on core.suscripciones (empresa_id) where estado in ('prueba', 'activa');
create table if not exists core.empresa_modulos (
  empresa_id uuid not null references core.empresas (id) on delete cascade, modulo text not null references core.modulos (codigo),
  estado text not null default 'solicitado' check (estado in ('solicitado', 'aprovisionando', 'activo', 'suspendido', 'desactivado', 'error')),
  origen text not null default 'plan' check (origen in ('plan', 'manual')),
  config jsonb not null default '{}'::jsonb, activado_en timestamptz, desactivado_en timestamptz, actualizado_en timestamptz not null default now(),
  primary key (empresa_id, modulo)
);
create index if not exists empresa_modulos_modulo_idx on core.empresa_modulos (modulo, estado);
create table if not exists core.configuracion (
  id bigint generated always as identity primary key,
  ambito text not null check (ambito in ('plataforma', 'empresa', 'modulo')),
  empresa_id uuid references core.empresas (id) on delete cascade, modulo text references core.modulos (codigo),
  clave text not null check (clave ~ '^[a-z][a-z0-9_.]{1,59}$'), valor jsonb not null,
  actualizado_por uuid, actualizado_en timestamptz not null default now(),
  check ((ambito = 'plataforma' and empresa_id is null and modulo is null) or (ambito = 'empresa' and empresa_id is not null and modulo is null) or (ambito = 'modulo' and empresa_id is not null and modulo is not null))
);
create unique index if not exists configuracion_uq on core.configuracion (ambito, coalesce(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(modulo, ''), clave);
alter table core.planes enable row level security;
alter table core.plan_modulos enable row level security;
alter table core.suscripciones enable row level security;
alter table core.empresa_modulos enable row level security;
alter table core.configuracion enable row level security;

-- ====== C04_eventos_aprovisionamiento_auditoria ======
-- NEXA CORE · C04 · auditoría de solo-añadir, catálogo y cola de eventos (integración) y cola de aprovisionamiento de módulos (con reintentos e idempotencia).
create table if not exists core.auditoria (
  id bigint generated always as identity primary key, ocurrido_en timestamptz not null default now(),
  empresa_id uuid, actor_user_id uuid, origen text not null default 'api', accion text not null, entidad text not null, entidad_id text,
  antes jsonb, despues jsonb
);
create index if not exists auditoria_empresa_idx on core.auditoria (empresa_id, id desc);
create or replace function core.auditoria_inmutable() returns trigger language plpgsql security definer set search_path = '' as $$
begin raise exception 'CORE_AUDITORIA_INMUTABLE: la auditoría solo admite inserciones' using errcode = '42501'; end $$;
drop trigger if exists auditoria_sin_cambios on core.auditoria;
create trigger auditoria_sin_cambios before update or delete on core.auditoria for each row execute function core.auditoria_inmutable();
drop trigger if exists auditoria_sin_truncar on core.auditoria;
create trigger auditoria_sin_truncar before truncate on core.auditoria for each statement execute function core.auditoria_inmutable();
create table if not exists core.evento_tipos (tipo text primary key check (tipo ~ '^[a-z][a-z0-9_]{2,59}$'), descripcion text not null, modulo text references core.modulos (codigo));
create table if not exists core.eventos (
  id bigint generated always as identity primary key, ocurrido_en timestamptz not null default now(),
  tipo text not null references core.evento_tipos (tipo), empresa_id uuid, modulo text,   -- modulo = destinatario (null = para todos los módulos de la empresa)
  version int not null default 1, payload jsonb not null default '{}'::jsonb
);
create index if not exists eventos_modulo_idx on core.eventos (modulo, id);
create table if not exists core.eventos_consumo (modulo text primary key, ultimo_id bigint not null default 0, actualizado_en timestamptz not null default now());
create table if not exists core.aprovisionamientos (
  id uuid primary key default gen_random_uuid(), empresa_id uuid not null references core.empresas (id) on delete cascade, modulo text not null references core.modulos (codigo),
  accion text not null check (accion in ('activar', 'desactivar', 'suspender', 'reanudar')),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'en_proceso', 'completado', 'fallido')),
  intentos int not null default 0, ultimo_error text, clave text not null unique,
  creado_en timestamptz not null default now(), tomado_en timestamptz, completado_en timestamptz
);
create index if not exists aprov_cola_idx on core.aprovisionamientos (modulo, creado_en) where estado in ('pendiente', 'en_proceso');
alter table core.auditoria enable row level security;
alter table core.evento_tipos enable row level security;
alter table core.eventos enable row level security;
alter table core.eventos_consumo enable row level security;
alter table core.aprovisionamientos enable row level security;

-- ====== C05_funciones_internas ======
-- NEXA CORE · C05 · funciones internas del esquema core (no ejecutables por nadie salvo el propietario): identidad real, vigencia de módulos, permisos efectivos, auditoría, eventos y manifiestos de módulo.
create or replace function core.param(p_clave text) returns numeric language sql stable security definer set search_path = '' as $$ select valor from core.parametros where clave = p_clave $$;

-- Identidad: auth.uid() + sesión VIVA en auth.sessions (revocación inmediata) + perfil activo; aal2 real (token y sesión).
create or replace function core.ctx(out o_user uuid, out o_sesion uuid, out o_aal2 boolean) language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); sid uuid; s_aal text; claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
begin
  if uid is null then raise exception 'CORE_NO_AUTENTICADO' using errcode = '28000'; end if;
  begin sid := (claims ->> 'session_id')::uuid; exception when others then sid := null; end;
  select s.aal::text into s_aal from auth.sessions s where s.id = sid and s.user_id = uid and (s.not_after is null or s.not_after > now());
  if not found then raise exception 'CORE_SESION_NO_VIVA' using errcode = '28000'; end if;
  if not exists (select 1 from core.perfiles p where p.user_id = uid and p.activo) then raise exception 'CORE_PERFIL_INACTIVO' using errcode = '28000'; end if;
  o_user := uid; o_sesion := sid; o_aal2 := (claims ->> 'aal') = 'aal2' and s_aal = 'aal2';
end $$;

create or replace function core.exigir_plataforma(p_maestro boolean default false) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare c record; n text;
begin
  select * into c from core.ctx();
  select a.nivel into n from core.plataforma_admins a where a.user_id = c.o_user and a.activo;
  if n is null or (p_maestro and n <> 'maestro') then raise exception 'CORE_PLATAFORMA_REQUERIDA' using errcode = '42501'; end if;
  if core.param('plataforma_mfa_obligatoria') = 1 and not c.o_aal2 then raise exception 'CORE_MFA_REQUERIDA' using errcode = '42501'; end if;
  return c.o_user;
end $$;

-- ¿El módulo está vigente para la empresa? activo + suscripción vigente (con gracia) que lo incluya, o activación manual (plataforma).
create or replace function core.modulo_vigente(p_empresa uuid, p_modulo text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from core.empresa_modulos em
    where em.empresa_id = p_empresa and em.modulo = p_modulo and em.estado = 'activo'
      and (em.origen = 'manual' or exists (
        select 1 from core.suscripciones s join core.plan_modulos pm on pm.plan_codigo = s.plan_codigo and pm.modulo = em.modulo
        where s.empresa_id = em.empresa_id and s.estado in ('prueba', 'activa')
          and s.inicia_en <= now() and (s.vence_en is null or s.vence_en + make_interval(days => core.param('suscripcion_gracia_dias')::int) > now())))
  )
$$;

-- Permisos efectivos de una persona en una empresa y módulo = permisos de sus roles + concedidos − revocados. Vacío si la empresa o la membresía no están activas, o el módulo no está vigente.
create or replace function core.permisos_de(p_empresa uuid, p_user uuid, p_modulo text) returns text[] language sql stable security definer set search_path = '' as $$
  select case
    when not exists (select 1 from core.membresias m join core.empresas e on e.id = m.empresa_id where m.empresa_id = p_empresa and m.user_id = p_user and m.estado = 'activa' and e.estado = 'activa') then '{}'::text[]
    when p_modulo <> 'core' and not core.modulo_vigente(p_empresa, p_modulo) then '{}'::text[]
    else coalesce((
      select array_agg(distinct x.codigo order by x.codigo) from (
        select rp.permiso_codigo as codigo from core.membresia_roles mr join core.roles r on r.id = mr.rol_id join core.rol_permisos rp on rp.rol_id = r.id
         where mr.empresa_id = p_empresa and mr.user_id = p_user and r.modulo = p_modulo and rp.permiso_modulo = p_modulo
        union
        select e.codigo from core.membresia_permisos e where e.empresa_id = p_empresa and e.user_id = p_user and e.modulo = p_modulo and e.efecto = 'conceder'
      ) x
      where not exists (select 1 from core.membresia_permisos v where v.empresa_id = p_empresa and v.user_id = p_user and v.modulo = p_modulo and v.codigo = x.codigo and v.efecto = 'revocar')
    ), '{}'::text[])
  end
$$;

create or replace function core.exigir(p_empresa uuid, p_modulo text, p_codigo text) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from core.ctx();
  if not (p_codigo = any (core.permisos_de(p_empresa, c.o_user, p_modulo))) then raise exception 'CORE_SIN_PERMISO' using errcode = '42501'; end if;
  return c.o_user;
end $$;

create or replace function core.auditar(p_empresa uuid, p_accion text, p_entidad text, p_entidad_id text, p_antes jsonb default null, p_despues jsonb default null, p_origen text default 'api') returns void language sql security definer set search_path = '' as $$
  insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id, antes, despues) values (p_empresa, auth.uid(), p_origen, p_accion, p_entidad, p_entidad_id, p_antes, p_despues)
$$;
create or replace function core.evento(p_tipo text, p_empresa uuid, p_modulo text default null, p_payload jsonb default '{}'::jsonb) returns void language sql security definer set search_path = '' as $$
  insert into core.eventos (tipo, empresa_id, modulo, payload) values (p_tipo, p_empresa, p_modulo, coalesce(p_payload, '{}'::jsonb))
$$;
create or replace function core.es_propietario(p_empresa uuid, p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from core.membresia_roles mr join core.roles r on r.id = mr.rol_id join core.membresias m on m.empresa_id = mr.empresa_id and m.user_id = mr.user_id
                 where mr.empresa_id = p_empresa and mr.user_id = p_user and r.modulo = 'core' and r.codigo = 'propietario' and m.estado = 'activa')
$$;
create or replace function core.otros_propietarios(p_empresa uuid, p_user uuid) returns int language sql stable security definer set search_path = '' as $$
  select count(distinct mr.user_id)::int from core.membresia_roles mr join core.roles r on r.id = mr.rol_id join core.membresias m on m.empresa_id = mr.empresa_id and m.user_id = mr.user_id
  where mr.empresa_id = p_empresa and mr.user_id <> p_user and r.modulo = 'core' and r.codigo = 'propietario' and m.estado = 'activa'
$$;
-- Valida y resuelve una lista [{modulo,codigo}] a ids de rol (plantilla global o rol propio de la empresa); el módulo debe ser core o estar vigente.
create or replace function core.resolver_roles(p_empresa uuid, p_roles jsonb) returns uuid[] language plpgsql stable security definer set search_path = '' as $$
declare x jsonb; rid uuid; out uuid[] := '{}';
begin
  if jsonb_typeof(coalesce(p_roles, '[]'::jsonb)) <> 'array' then raise exception 'CORE_ROLES_INVALIDOS' using errcode = '22023'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_roles, '[]'::jsonb)) loop
    if (x ->> 'modulo') <> 'core' and not core.modulo_vigente(p_empresa, x ->> 'modulo') then raise exception 'CORE_MODULO_NO_VIGENTE: %', x ->> 'modulo' using errcode = '22023'; end if;
    select r.id into rid from core.roles r where r.modulo = x ->> 'modulo' and r.codigo = x ->> 'codigo' and (r.empresa_id = p_empresa or r.empresa_id is null) order by r.empresa_id nulls last limit 1;
    if rid is null then raise exception 'CORE_ROL_INEXISTENTE: %.%', x ->> 'modulo', x ->> 'codigo' using errcode = '22023'; end if;
    out := out || rid;
  end loop;
  return out;
end $$;

-- Manifiesto de módulo: lo que un módulo declara (permisos, roles plantilla, eventos). Idempotente.
create or replace function core.registrar_manifiesto(p_m jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare m text := p_m ->> 'modulo'; x jsonb; rid uuid;
begin
  if m is null or m !~ '^[a-z][a-z0-9_]{1,19}$' then raise exception 'CORE_MANIFIESTO_INVALIDO: modulo' using errcode = '22023'; end if;
  if coalesce(p_m ->> 'hospedaje', 'local') not in ('local', 'remoto') then raise exception 'CORE_MANIFIESTO_INVALIDO: hospedaje' using errcode = '22023'; end if;
  insert into core.modulos (codigo, nombre, descripcion, estado, version_api, aprovisionable, hospedaje, esquema, provisionador, recursos, config_defecto, config_solo_plataforma, url_base)
  values (m, coalesce(p_m ->> 'nombre', m), p_m ->> 'descripcion', coalesce(p_m ->> 'estado', 'activo'), coalesce((p_m ->> 'version_api')::int, 1), coalesce((p_m ->> 'aprovisionable')::boolean, true),
          coalesce(p_m ->> 'hospedaje', 'local'), p_m ->> 'esquema', p_m ->> 'provisionador', coalesce(p_m -> 'recursos', '[]'::jsonb), coalesce(p_m -> 'config_defecto', '{}'::jsonb),
          coalesce((select array_agg(t.v) from jsonb_array_elements_text(coalesce(p_m -> 'config_solo_plataforma', '[]'::jsonb)) as t(v)), '{}'), p_m ->> 'url_base')
  on conflict (codigo) do update set nombre = excluded.nombre, descripcion = excluded.descripcion, estado = excluded.estado, version_api = excluded.version_api, aprovisionable = excluded.aprovisionable,
    hospedaje = excluded.hospedaje, esquema = excluded.esquema, provisionador = excluded.provisionador, recursos = excluded.recursos, config_defecto = excluded.config_defecto,
    config_solo_plataforma = excluded.config_solo_plataforma, url_base = excluded.url_base;
  for x in select * from jsonb_array_elements(coalesce(p_m -> 'permisos', '[]'::jsonb)) loop
    insert into core.permisos (modulo, codigo, descripcion, sensible, solo_plataforma)
    values (m, x ->> 'codigo', coalesce(x ->> 'descripcion', '-'), coalesce((x ->> 'sensible')::boolean, false), coalesce((x ->> 'solo_plataforma')::boolean, false))
    on conflict (modulo, codigo) do update set descripcion = excluded.descripcion, sensible = excluded.sensible, solo_plataforma = excluded.solo_plataforma;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p_m -> 'roles', '[]'::jsonb)) loop
    insert into core.roles (empresa_id, modulo, codigo, nombre, sistema) values (null, m, x ->> 'codigo', coalesce(x ->> 'nombre', x ->> 'codigo'), true)
    on conflict (coalesce(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid), modulo, codigo) do update set nombre = excluded.nombre;
    select r.id into rid from core.roles r where r.empresa_id is null and r.modulo = m and r.codigo = x ->> 'codigo';
    delete from core.rol_permisos where rol_id = rid;
    insert into core.rol_permisos (rol_id, permiso_modulo, permiso_codigo) select rid, m, p from jsonb_array_elements_text(coalesce(x -> 'permisos', '[]'::jsonb)) p;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p_m -> 'eventos', '[]'::jsonb)) loop
    insert into core.evento_tipos (tipo, descripcion, modulo) values (x ->> 'tipo', coalesce(x ->> 'descripcion', '-'), m)
    on conflict (tipo) do update set descripcion = excluded.descripcion;
  end loop;
end $$;

-- Perfil automático al registrarse una persona en Supabase Auth.
create or replace function core.perfil_nuevo() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- NUNCA debe impedir que una persona se registre o sea creada en Auth (p. ej. por NEXA): ante cualquier error solo avisa y sigue.
  begin
    insert into core.perfiles (user_id, nombre) values (new.id, coalesce(new.raw_user_meta_data ->> 'nombre', split_part(new.email, '@', 1))) on conflict (user_id) do nothing;
  exception when others then raise warning 'core.perfil_nuevo: % (la persona se creó igual en Auth)', sqlerrm;
  end;
  return new;
end $$;

-- ====== C06_api ======
-- NEXA CORE · C06 · API estable: esquema `api` (personas autenticadas, con identidad real y permisos por empresa y módulo) y `core_sys` (módulos y procesos; el módulo se identifica con la reclamación `modulo` del token).
-- Toda función es SECURITY DEFINER con search_path vacío, valida identidad y permiso antes de leer o escribir, y deja auditoría y eventos. Sin acceso directo a tablas.

-- ====== personas ======
create or replace function api.mi_contexto() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; r jsonb;
begin
  select * into c from core.ctx();
  select jsonb_build_object('user_id', c.o_user, 'nombre', p.nombre, 'aal2', c.o_aal2,
    'plataforma', exists (select 1 from core.plataforma_admins a where a.user_id = c.o_user and a.activo),
    'empresas', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre_comercial, 'estado', e.estado,
        'roles', coalesce((select jsonb_agg(distinct r2.modulo || '.' || r2.codigo) from core.membresia_roles mr join core.roles r2 on r2.id = mr.rol_id where mr.empresa_id = e.id and mr.user_id = c.o_user), '[]'::jsonb),
        'modulos', coalesce((select jsonb_agg(jsonb_build_object('modulo', em.modulo, 'hospedaje', m2.hospedaje, 'url_base', m2.url_base) order by em.modulo) from core.empresa_modulos em join core.modulos m2 on m2.codigo = em.modulo where em.empresa_id = e.id and core.modulo_vigente(e.id, em.modulo)), '[]'::jsonb)) order by e.nombre_comercial)
      from core.membresias m join core.empresas e on e.id = m.empresa_id where m.user_id = c.o_user and m.estado = 'activa'), '[]'::jsonb))
  into r from core.perfiles p where p.user_id = c.o_user;
  return r;
end $$;

create or replace function api.permisos(p_empresa uuid, p_modulo text) returns text[] language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin select * into c from core.ctx(); return core.permisos_de(p_empresa, c.o_user, p_modulo); end $$;

create or replace function api.verificar_acceso(p_empresa uuid, p_modulo text, p_permiso text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; e text;
begin
  select * into c from core.ctx();
  select e2.estado into e from core.membresias m join core.empresas e2 on e2.id = m.empresa_id where m.empresa_id = p_empresa and m.user_id = c.o_user and m.estado = 'activa';
  if not found then return jsonb_build_object('permitido', false, 'motivo', 'sin_membresia'); end if;
  if e <> 'activa' then return jsonb_build_object('permitido', false, 'motivo', 'empresa_inactiva'); end if;
  if p_modulo <> 'core' and not core.modulo_vigente(p_empresa, p_modulo) then return jsonb_build_object('permitido', false, 'motivo', 'modulo_no_vigente'); end if;
  if not (p_permiso = any (core.permisos_de(p_empresa, c.o_user, p_modulo))) then return jsonb_build_object('permitido', false, 'motivo', 'sin_permiso'); end if;
  return jsonb_build_object('permitido', true, 'motivo', 'ok');
end $$;

create or replace function api.empresa_registrar(p_nombre text, p_razon text default null, p_nit text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare c record; eid uuid; rid uuid;
begin
  select * into c from core.ctx();
  if core.param('registro_publico') <> 1 then raise exception 'CORE_REGISTRO_NO_HABILITADO' using errcode = '42501'; end if;
  insert into core.empresas (nombre_comercial, razon_social, nit, creado_por) values (p_nombre, p_razon, p_nit, c.o_user) returning id into eid;
  insert into core.membresias (empresa_id, user_id, invitado_por) values (eid, c.o_user, c.o_user);
  select r.id into rid from core.roles r where r.empresa_id is null and r.modulo = 'core' and r.codigo = 'propietario';
  insert into core.membresia_roles (empresa_id, user_id, rol_id) values (eid, c.o_user, rid);
  perform core.auditar(eid, 'empresa_registrada', 'empresa', eid::text, null, jsonb_build_object('nombre', p_nombre));
  perform core.evento('empresa_creada', eid, null, jsonb_build_object('nombre', p_nombre));
  return eid;
end $$;

create or replace function api.invitacion_crear(p_empresa uuid, p_email text, p_roles jsonb default '[]'::jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid; iid uuid; ids uuid[]; x uuid; es_prop boolean;
begin
  u := core.exigir(p_empresa, 'core', 'miembros.gestionar');
  ids := core.resolver_roles(p_empresa, p_roles);
  foreach x in array ids loop
    if exists (select 1 from core.roles r where r.id = x and r.modulo = 'core' and r.codigo = 'propietario') and not core.es_propietario(p_empresa, u) then raise exception 'CORE_SOLO_PROPIETARIO_NOMBRA_PROPIETARIO' using errcode = '42501'; end if;
  end loop;
  insert into core.invitaciones (empresa_id, email, roles, invitado_por, expira_en) values (p_empresa, lower(btrim(p_email)), coalesce(p_roles, '[]'::jsonb), u, now() + make_interval(days => core.param('invitacion_dias')::int)) returning id into iid;
  perform core.auditar(p_empresa, 'invitacion_creada', 'invitacion', iid::text, null, jsonb_build_object('email', lower(btrim(p_email)), 'roles', p_roles));
  return iid;
end $$;

create or replace function api.invitacion_aceptar(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare c record; inv core.invitaciones%rowtype; mail text; ids uuid[]; x uuid;
begin
  select * into c from core.ctx();
  select * into inv from core.invitaciones where id = p_id and estado = 'pendiente' for update;
  if not found then raise exception 'CORE_INVITACION_NO_VALIDA' using errcode = '22023'; end if;
  if inv.expira_en <= now() then update core.invitaciones set estado = 'vencida' where id = p_id; raise exception 'CORE_INVITACION_VENCIDA' using errcode = '22023'; end if;
  select lower(u.email) into mail from auth.users u where u.id = c.o_user;
  if mail is distinct from inv.email then raise exception 'CORE_INVITACION_AJENA' using errcode = '42501'; end if;
  insert into core.membresias (empresa_id, user_id, invitado_por) values (inv.empresa_id, c.o_user, inv.invitado_por)
  on conflict (empresa_id, user_id) do update set estado = 'activa', actualizado_en = now();
  ids := core.resolver_roles(inv.empresa_id, inv.roles);
  foreach x in array ids loop insert into core.membresia_roles (empresa_id, user_id, rol_id) values (inv.empresa_id, c.o_user, x) on conflict do nothing; end loop;
  update core.invitaciones set estado = 'aceptada', user_id = c.o_user, aceptada_en = now() where id = p_id;
  perform core.auditar(inv.empresa_id, 'invitacion_aceptada', 'invitacion', p_id::text, null, jsonb_build_object('user_id', c.o_user));
  perform core.evento('miembro_agregado', inv.empresa_id, null, jsonb_build_object('user_id', c.o_user));
  return inv.empresa_id;
end $$;

create or replace function api.miembro_roles_asignar(p_empresa uuid, p_user uuid, p_roles jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid; ids uuid[]; x uuid; antes jsonb;
begin
  u := core.exigir(p_empresa, 'core', 'miembros.gestionar');
  if not exists (select 1 from core.membresias where empresa_id = p_empresa and user_id = p_user) then raise exception 'CORE_MIEMBRO_INEXISTENTE' using errcode = '22023'; end if;
  ids := core.resolver_roles(p_empresa, p_roles);
  foreach x in array ids loop
    if exists (select 1 from core.roles r where r.id = x and r.modulo = 'core' and r.codigo = 'propietario') and not core.es_propietario(p_empresa, u) then raise exception 'CORE_SOLO_PROPIETARIO_NOMBRA_PROPIETARIO' using errcode = '42501'; end if;
  end loop;
  if core.es_propietario(p_empresa, p_user) and core.otros_propietarios(p_empresa, p_user) = 0
     and not exists (select 1 from core.roles r where r.id = any (ids) and r.modulo = 'core' and r.codigo = 'propietario') then raise exception 'CORE_ULTIMO_PROPIETARIO' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(r.modulo || '.' || r.codigo order by r.modulo, r.codigo), '[]'::jsonb) into antes from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = p_empresa and mr.user_id = p_user;
  delete from core.membresia_roles where empresa_id = p_empresa and user_id = p_user;
  foreach x in array ids loop insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, p_user, x) on conflict do nothing; end loop;
  perform core.auditar(p_empresa, 'miembro_roles_cambiados', 'membresia', p_user::text, antes, p_roles);
  perform core.evento('miembro_roles_cambiados', p_empresa, null, jsonb_build_object('user_id', p_user));
  perform core.revocar_concesiones(p_empresa, p_user, null, 'roles_cambiados');
end $$;

create or replace function api.miembro_estado(p_empresa uuid, p_user uuid, p_estado text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid; antes text;
begin
  u := core.exigir(p_empresa, 'core', 'miembros.gestionar');
  if p_estado not in ('activa', 'suspendida') then raise exception 'CORE_ESTADO_INVALIDO' using errcode = '22023'; end if;
  select estado into antes from core.membresias where empresa_id = p_empresa and user_id = p_user for update;
  if not found then raise exception 'CORE_MIEMBRO_INEXISTENTE' using errcode = '22023'; end if;
  if p_estado = 'suspendida' and core.es_propietario(p_empresa, p_user) and core.otros_propietarios(p_empresa, p_user) = 0 then raise exception 'CORE_ULTIMO_PROPIETARIO' using errcode = '22023'; end if;
  update core.membresias set estado = p_estado, actualizado_en = now() where empresa_id = p_empresa and user_id = p_user;
  perform core.auditar(p_empresa, 'miembro_estado_cambiado', 'membresia', p_user::text, to_jsonb(antes), to_jsonb(p_estado));
  perform core.evento('miembro_estado_cambiado', p_empresa, null, jsonb_build_object('user_id', p_user, 'estado', p_estado));
  perform core.revocar_concesiones(p_empresa, p_user, null, 'estado_cambiado');
end $$;

create or replace function api.miembro_permiso(p_empresa uuid, p_user uuid, p_modulo text, p_codigo text, p_efecto text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir(p_empresa, 'core', 'miembros.gestionar');
  if not exists (select 1 from core.membresias where empresa_id = p_empresa and user_id = p_user) then raise exception 'CORE_MIEMBRO_INEXISTENTE' using errcode = '22023'; end if;
  if p_modulo <> 'core' and not core.modulo_vigente(p_empresa, p_modulo) then raise exception 'CORE_MODULO_NO_VIGENTE' using errcode = '22023'; end if;
  if p_efecto is null then
    delete from core.membresia_permisos where empresa_id = p_empresa and user_id = p_user and modulo = p_modulo and codigo = p_codigo;
  else
    if p_efecto not in ('conceder', 'revocar') then raise exception 'CORE_EFECTO_INVALIDO' using errcode = '22023'; end if;
    if not exists (select 1 from core.permisos where modulo = p_modulo and codigo = p_codigo and not solo_plataforma) then raise exception 'CORE_PERMISO_INEXISTENTE' using errcode = '22023'; end if;
    insert into core.membresia_permisos (empresa_id, user_id, modulo, codigo, efecto) values (p_empresa, p_user, p_modulo, p_codigo, p_efecto)
    on conflict (empresa_id, user_id, modulo, codigo) do update set efecto = excluded.efecto;
  end if;
  perform core.auditar(p_empresa, 'miembro_permiso_cambiado', 'membresia', p_user::text, null, jsonb_build_object('modulo', p_modulo, 'codigo', p_codigo, 'efecto', p_efecto));
  perform core.revocar_concesiones(p_empresa, p_user, p_modulo, 'permiso_cambiado');
end $$;

create or replace function api.rol_definir(p_empresa uuid, p_modulo text, p_codigo text, p_nombre text, p_permisos text[]) returns uuid language plpgsql security definer set search_path = '' as $$
declare rid uuid; p text;
begin
  perform core.exigir(p_empresa, 'core', 'roles.gestionar');
  if p_modulo <> 'core' and not core.modulo_vigente(p_empresa, p_modulo) then raise exception 'CORE_MODULO_NO_VIGENTE' using errcode = '22023'; end if;
  foreach p in array coalesce(p_permisos, '{}') loop
    if not exists (select 1 from core.permisos where modulo = p_modulo and codigo = p and not solo_plataforma) then raise exception 'CORE_PERMISO_INEXISTENTE: %', p using errcode = '22023'; end if;
  end loop;
  insert into core.roles (empresa_id, modulo, codigo, nombre, sistema) values (p_empresa, p_modulo, p_codigo, p_nombre, false)
  on conflict (coalesce(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid), modulo, codigo) do update set nombre = excluded.nombre
  returning id into rid;
  delete from core.rol_permisos where rol_id = rid;
  insert into core.rol_permisos (rol_id, permiso_modulo, permiso_codigo) select rid, p_modulo, x from unnest(coalesce(p_permisos, '{}')) x;
  perform core.auditar(p_empresa, 'rol_definido', 'rol', rid::text, null, jsonb_build_object('modulo', p_modulo, 'codigo', p_codigo, 'permisos', p_permisos));
  perform core.revocar_concesiones(p_empresa, null, p_modulo, 'rol_cambiado');
  return rid;
end $$;

create or replace function api.config_leer(p_empresa uuid, p_modulo text, p_clave text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform core.exigir(p_empresa, 'core', 'config.ver');
  select c.valor into v from core.configuracion c where c.empresa_id = p_empresa and c.modulo is not distinct from p_modulo and c.clave = p_clave and c.ambito = case when p_modulo is null then 'empresa' else 'modulo' end;
  return v;
end $$;
create or replace function api.config_escribir(p_empresa uuid, p_modulo text, p_clave text, p_valor jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid; antes jsonb; protegida boolean := false;
begin
  if p_modulo is not null then select coalesce(p_clave = any (m.config_solo_plataforma), false) into protegida from core.modulos m where m.codigo = p_modulo; end if;
  if protegida then u := core.exigir_plataforma(true);   -- p. ej. emision_real_habilitada de FEL: solo la plataforma, nunca la empresa
  else u := core.exigir(p_empresa, 'core', 'config.editar'); end if;
  if not exists (select 1 from core.empresas where id = p_empresa) then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  if p_modulo is not null and not core.modulo_vigente(p_empresa, p_modulo) then raise exception 'CORE_MODULO_NO_VIGENTE' using errcode = '22023'; end if;
  select c.valor into antes from core.configuracion c where c.empresa_id = p_empresa and c.modulo is not distinct from p_modulo and c.clave = p_clave and c.ambito = case when p_modulo is null then 'empresa' else 'modulo' end;
  if antes is null then
    insert into core.configuracion (ambito, empresa_id, modulo, clave, valor, actualizado_por) values (case when p_modulo is null then 'empresa' else 'modulo' end, p_empresa, p_modulo, p_clave, p_valor, u);
  else
    update core.configuracion set valor = p_valor, actualizado_por = u, actualizado_en = now() where empresa_id = p_empresa and modulo is not distinct from p_modulo and clave = p_clave and ambito = case when p_modulo is null then 'empresa' else 'modulo' end;
  end if;
  perform core.auditar(p_empresa, 'config_cambiada', 'configuracion', coalesce(p_modulo, 'empresa') || '.' || p_clave, antes, p_valor);
  perform core.evento('config_cambiada', p_empresa, p_modulo, jsonb_build_object('clave', p_clave));
end $$;

create or replace function api.auditoria_listar(p_empresa uuid, p_desde bigint default null, p_limite int default 50) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir(p_empresa, 'core', 'auditoria.ver');
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc) from (select id, ocurrido_en, actor_user_id, origen, accion, entidad, entidad_id, antes, despues from core.auditoria
     where empresa_id = p_empresa and (p_desde is null or id < p_desde) order by id desc limit least(greatest(coalesce(p_limite, 50), 1), 200)) a), '[]'::jsonb);
end $$;

-- activar / desactivar módulos de MI empresa (permiso core.modulos.gestionar): la activación real la completa el módulo con core_sys.aprov_completar.
create or replace function core.aprov_cerrar(p_id uuid, p_ok boolean, p_error text, p_origen text, p_definitivo boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare a core.aprovisionamientos%rowtype;
begin
  select * into a from core.aprovisionamientos where id = p_id for update;
  if p_ok then
    update core.aprovisionamientos set estado = 'completado', completado_en = now(), ultimo_error = null where id = p_id;
    update core.empresa_modulos set estado = case a.accion when 'activar' then 'activo' when 'reanudar' then 'activo' when 'suspender' then 'suspendido' else 'desactivado' end,
      activado_en = case when a.accion in ('activar', 'reanudar') then now() else activado_en end,
      desactivado_en = case when a.accion = 'desactivar' then now() else desactivado_en end, actualizado_en = now()
      where empresa_id = a.empresa_id and modulo = a.modulo;
    perform core.evento(case a.accion when 'activar' then 'modulo_activado' when 'reanudar' then 'modulo_activado' else 'modulo_desactivado' end, a.empresa_id, a.modulo, '{}'::jsonb);
    perform core.auditar(a.empresa_id, 'modulo_' || a.accion || '_completado', 'empresa_modulo', a.modulo, null, null, p_origen);
  elsif a.intentos >= 5 or p_definitivo then
    update core.aprovisionamientos set estado = 'fallido', ultimo_error = left(p_error, 300) where id = p_id;
    update core.empresa_modulos set estado = 'error', actualizado_en = now() where empresa_id = a.empresa_id and modulo = a.modulo and a.accion = 'activar';
    perform core.evento('modulo_error_aprovisionamiento', a.empresa_id, null, jsonb_build_object('modulo', a.modulo, 'accion', a.accion));
    perform core.auditar(a.empresa_id, 'modulo_' || a.accion || '_fallido', 'empresa_modulo', a.modulo, null, jsonb_build_object('error', left(p_error, 300)), p_origen);
  else
    update core.aprovisionamientos set estado = 'pendiente', ultimo_error = left(p_error, 300) where id = p_id;
  end if;
end $$;

create or replace function core.solicitar_modulo(p_empresa uuid, p_modulo text, p_accion text, p_origen text) returns uuid language plpgsql security definer set search_path = '' as $$
declare aid uuid; k text; m core.modulos%rowtype; nuevo boolean := false; ok boolean := true; err text;
begin
  select * into m from core.modulos where codigo = p_modulo;
  if not found or m.estado = 'retirado' or not m.aprovisionable then raise exception 'CORE_MODULO_NO_DISPONIBLE' using errcode = '22023'; end if;
  if not exists (select 1 from core.empresas where id = p_empresa and estado = 'activa') then raise exception 'CORE_EMPRESA_INACTIVA' using errcode = '22023'; end if;
  if p_accion = 'activar' then
    if p_origen = 'plan' and not exists (select 1 from core.suscripciones s join core.plan_modulos pm on pm.plan_codigo = s.plan_codigo and pm.modulo = p_modulo
        where s.empresa_id = p_empresa and s.estado in ('prueba', 'activa') and s.inicia_en <= now() and (s.vence_en is null or s.vence_en + make_interval(days => core.param('suscripcion_gracia_dias')::int) > now())) then
      raise exception 'CORE_PLAN_NO_INCLUYE_MODULO' using errcode = '42501';
    end if;
    insert into core.empresa_modulos (empresa_id, modulo, estado, origen, config) values (p_empresa, p_modulo, 'solicitado', p_origen, m.config_defecto)
    on conflict (empresa_id, modulo) do update set estado = case when core.empresa_modulos.estado = 'activo' then 'activo' else 'solicitado' end, origen = excluded.origen, actualizado_en = now();
    -- configuración inicial sin pisar lo que la empresa ya tenga
    insert into core.configuracion (ambito, empresa_id, modulo, clave, valor)
    select 'modulo', p_empresa, p_modulo, d.key, d.value from jsonb_each(m.config_defecto) d
    on conflict (ambito, coalesce(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(modulo, ''), clave) do nothing;
  else
    if not exists (select 1 from core.empresa_modulos where empresa_id = p_empresa and modulo = p_modulo) then raise exception 'CORE_MODULO_NO_ACTIVADO' using errcode = '22023'; end if;
    update core.empresa_modulos set estado = 'suspendido', actualizado_en = now() where empresa_id = p_empresa and modulo = p_modulo and estado in ('activo', 'solicitado', 'aprovisionando', 'error');
    perform core.revocar_concesiones(p_empresa, null, p_modulo, 'modulo_desactivado');
  end if;
  select id into aid from core.aprovisionamientos where empresa_id = p_empresa and modulo = p_modulo and accion = p_accion and estado in ('pendiente', 'en_proceso');
  if aid is null then
    k := p_empresa::text || ':' || p_modulo || ':' || p_accion || ':' || extract(epoch from clock_timestamp())::text;
    insert into core.aprovisionamientos (empresa_id, modulo, accion, clave) values (p_empresa, p_modulo, p_accion, k) returning id into aid;
    nuevo := true;
    perform core.evento(case when p_accion = 'activar' then 'modulo_activacion_solicitada' else 'modulo_desactivacion_solicitada' end, p_empresa, p_modulo, jsonb_build_object('aprovisionamiento', aid));
    perform core.auditar(p_empresa, 'modulo_' || p_accion || '_solicitado', 'empresa_modulo', p_modulo, null, jsonb_build_object('aprovisionamiento', aid, 'origen', p_origen));
  end if;
  -- módulo LOCAL (mismo proyecto): se prepara en el acto y de forma idempotente (función provisionadora de la empresa); REMOTO: lo toma el módulo con core_sys.aprov_tomar
  if nuevo and m.hospedaje = 'local' then
    update core.aprovisionamientos set estado = 'en_proceso', intentos = 1, tomado_en = now() where id = aid;
    if p_accion = 'activar' then
      update core.empresa_modulos set estado = 'aprovisionando', actualizado_en = now() where empresa_id = p_empresa and modulo = p_modulo;
      if m.provisionador is not null then
        begin
          if to_regprocedure(m.provisionador || '(uuid)') is null then raise exception 'provisionador inexistente: %', m.provisionador; end if;
          execute format('select %s($1)', m.provisionador) using p_empresa;
        exception when others then ok := false; err := sqlerrm; end;
      end if;
    end if;
    perform core.aprov_cerrar(aid, ok, err, 'local', true);
  end if;
  return aid;
end $$;

create or replace function api.modulo_activar(p_empresa uuid, p_modulo text) returns uuid language plpgsql security definer set search_path = '' as $$
begin perform core.exigir(p_empresa, 'core', 'modulos.gestionar'); return core.solicitar_modulo(p_empresa, p_modulo, 'activar', 'plan'); end $$;
create or replace function api.modulo_desactivar(p_empresa uuid, p_modulo text) returns uuid language plpgsql security definer set search_path = '' as $$
begin perform core.exigir(p_empresa, 'core', 'modulos.gestionar'); return core.solicitar_modulo(p_empresa, p_modulo, 'desactivar', 'plan'); end $$;

-- ====== plataforma (panel maestro): administradores sin membresías, con aal2 ======
create or replace function api.pla_empresa_crear(p_nombre text, p_razon text, p_nit text, p_propietario_email text) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid; eid uuid; iid uuid;
begin
  u := core.exigir_plataforma();
  insert into core.empresas (nombre_comercial, razon_social, nit, creado_por) values (p_nombre, p_razon, p_nit, u) returning id into eid;
  insert into core.invitaciones (empresa_id, email, roles, invitado_por, expira_en)
  values (eid, lower(btrim(p_propietario_email)), '[{"modulo":"core","codigo":"propietario"}]'::jsonb, u, now() + make_interval(days => core.param('invitacion_dias')::int)) returning id into iid;
  perform core.auditar(eid, 'empresa_creada', 'empresa', eid::text, null, jsonb_build_object('nombre', p_nombre, 'invitacion', iid));
  perform core.evento('empresa_creada', eid, null, jsonb_build_object('nombre', p_nombre));
  return eid;
end $$;
create or replace function api.pla_empresa_estado(p_empresa uuid, p_estado text, p_motivo text default null) returns void language plpgsql security definer set search_path = '' as $$
declare antes text;
begin
  perform core.exigir_plataforma();
  if p_estado not in ('activa', 'suspendida', 'baja') then raise exception 'CORE_ESTADO_INVALIDO' using errcode = '22023'; end if;
  select estado into antes from core.empresas where id = p_empresa for update;
  if not found then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  update core.empresas set estado = p_estado, actualizado_en = now() where id = p_empresa;
  perform core.auditar(p_empresa, 'empresa_estado_cambiado', 'empresa', p_empresa::text, to_jsonb(antes), jsonb_build_object('estado', p_estado, 'motivo', p_motivo));
  perform core.evento('empresa_estado_cambiado', p_empresa, null, jsonb_build_object('estado', p_estado));
  if p_estado <> 'activa' then perform core.revocar_concesiones(p_empresa, null, null, 'empresa_' || p_estado); end if;
end $$;
create or replace function api.pla_empresas_listar(p_buscar text default null, p_limite int default 50, p_despues uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (
    select e.id, e.nombre_comercial, e.nit, e.estado, e.creado_en,
      (select s.plan_codigo from core.suscripciones s where s.empresa_id = e.id and s.estado in ('prueba', 'activa')) as plan,
      (select count(*) from core.empresa_modulos em where em.empresa_id = e.id and em.estado = 'activo') as modulos_activos,
      (select count(*) from core.membresias m where m.empresa_id = e.id and m.estado = 'activa') as miembros
    from core.empresas e where (p_buscar is null or e.nombre_comercial ilike '%' || p_buscar || '%' or e.nit = upper(p_buscar)) and (p_despues is null or e.id > p_despues)
    order by e.id limit least(greatest(coalesce(p_limite, 50), 1), 200)) x), '[]'::jsonb);
end $$;
create or replace function api.pla_empresa_detalle(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return (select jsonb_build_object('empresa', to_jsonb(e),
    'suscripcion', (select to_jsonb(s) from core.suscripciones s where s.empresa_id = e.id and s.estado in ('prueba', 'activa')),
    'modulos', coalesce((select jsonb_agg(jsonb_build_object('modulo', em.modulo, 'estado', em.estado, 'origen', em.origen, 'vigente', core.modulo_vigente(e.id, em.modulo)) order by em.modulo) from core.empresa_modulos em where em.empresa_id = e.id), '[]'::jsonb),
    'miembros', (select count(*) from core.membresias m where m.empresa_id = e.id and m.estado = 'activa'))
    from core.empresas e where e.id = p_empresa);
end $$;
create or replace function api.pla_plan_definir(p_plan jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare cod text := p_plan ->> 'codigo'; x jsonb;
begin
  perform core.exigir_plataforma(true);
  insert into core.planes (codigo, nombre, descripcion, periodo, precio_centavos, moneda, limites, activo)
  values (cod, coalesce(p_plan ->> 'nombre', cod), p_plan ->> 'descripcion', coalesce(p_plan ->> 'periodo', 'mensual'), (p_plan ->> 'precio_centavos')::int, coalesce(p_plan ->> 'moneda', 'GTQ'), coalesce(p_plan -> 'limites', '{}'::jsonb), coalesce((p_plan ->> 'activo')::boolean, true))
  on conflict (codigo) do update set nombre = excluded.nombre, descripcion = excluded.descripcion, periodo = excluded.periodo, precio_centavos = excluded.precio_centavos, moneda = excluded.moneda, limites = excluded.limites, activo = excluded.activo;
  delete from core.plan_modulos where plan_codigo = cod;
  for x in select * from jsonb_array_elements(coalesce(p_plan -> 'modulos', '[]'::jsonb)) loop
    insert into core.plan_modulos (plan_codigo, modulo, limites) values (cod, x ->> 'modulo', coalesce(x -> 'limites', '{}'::jsonb));
  end loop;
  perform core.auditar(null, 'plan_definido', 'plan', cod, null, p_plan);
end $$;
create or replace function api.pla_suscripcion_asignar(p_empresa uuid, p_plan text, p_estado text default 'activa', p_vence timestamptz default null, p_renueva boolean default false) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid; sid uuid; em record;
begin
  u := core.exigir_plataforma();
  if p_estado not in ('prueba', 'activa') then raise exception 'CORE_ESTADO_INVALIDO' using errcode = '22023'; end if;
  if not exists (select 1 from core.planes where codigo = p_plan and activo) then raise exception 'CORE_PLAN_INEXISTENTE' using errcode = '22023'; end if;
  if not exists (select 1 from core.empresas where id = p_empresa) then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  update core.suscripciones set estado = 'cancelada' where empresa_id = p_empresa and estado in ('prueba', 'activa');
  insert into core.suscripciones (empresa_id, plan_codigo, estado, vence_en, renueva, creado_por) values (p_empresa, p_plan, p_estado, p_vence, p_renueva, u) returning id into sid;
  -- los módulos activados por plan que el plan nuevo ya no incluye se suspenden de inmediato y se avisa al módulo
  for em in select e.modulo from core.empresa_modulos e where e.empresa_id = p_empresa and e.origen = 'plan' and e.estado = 'activo'
            and not exists (select 1 from core.plan_modulos pm where pm.plan_codigo = p_plan and pm.modulo = e.modulo) loop
    perform core.solicitar_modulo(p_empresa, em.modulo, 'desactivar', 'plan');
  end loop;
  perform core.auditar(p_empresa, 'suscripcion_asignada', 'suscripcion', sid::text, null, jsonb_build_object('plan', p_plan, 'estado', p_estado, 'vence', p_vence));
  perform core.evento('suscripcion_cambiada', p_empresa, null, jsonb_build_object('plan', p_plan, 'estado', p_estado));
  perform core.revocar_concesiones(p_empresa, null, null, 'suscripcion_cambiada');
  return sid;
end $$;
create or replace function api.pla_modulo_activar_manual(p_empresa uuid, p_modulo text) returns uuid language plpgsql security definer set search_path = '' as $$
begin perform core.exigir_plataforma(true); return core.solicitar_modulo(p_empresa, p_modulo, 'activar', 'manual'); end $$;
create or replace function api.pla_modulo_registrar(p_manifiesto jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin perform core.exigir_plataforma(true); perform core.registrar_manifiesto(p_manifiesto); perform core.auditar(null, 'modulo_registrado', 'modulo', p_manifiesto ->> 'modulo', null, jsonb_build_object('version_api', p_manifiesto -> 'version_api')); end $$;
create or replace function api.pla_admin_definir(p_user uuid, p_nivel text, p_activo boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  u := core.exigir_plataforma(true);
  if p_nivel not in ('maestro', 'soporte') then raise exception 'CORE_NIVEL_INVALIDO' using errcode = '22023'; end if;
  if p_user = u and not p_activo then raise exception 'CORE_NO_DESACTIVARSE' using errcode = '22023'; end if;
  insert into core.plataforma_admins (user_id, nivel, activo) values (p_user, p_nivel, p_activo) on conflict (user_id) do update set nivel = excluded.nivel, activo = excluded.activo;
  perform core.auditar(null, 'plataforma_admin_definido', 'plataforma_admin', p_user::text, null, jsonb_build_object('nivel', p_nivel, 'activo', p_activo));
end $$;
create or replace function api.pla_parametro_definir(p_clave text, p_valor numeric) returns void language plpgsql security definer set search_path = '' as $$
declare antes numeric;
begin
  perform core.exigir_plataforma(true);
  select valor into antes from core.parametros where clave = p_clave;
  if not found then raise exception 'CORE_PARAMETRO_INEXISTENTE' using errcode = '22023'; end if;
  update core.parametros set valor = p_valor, actualizado_en = now() where clave = p_clave;
  perform core.auditar(null, 'parametro_definido', 'parametro', p_clave, to_jsonb(antes), to_jsonb(p_valor));
end $$;
create or replace function api.pla_auditoria_listar(p_empresa uuid default null, p_desde bigint default null, p_limite int default 50) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc) from (select id, ocurrido_en, empresa_id, actor_user_id, origen, accion, entidad, entidad_id from core.auditoria
     where (p_empresa is null or empresa_id = p_empresa) and (p_desde is null or id < p_desde) order by id desc limit least(greatest(coalesce(p_limite, 50), 1), 200)) a), '[]'::jsonb);
end $$;

-- ====== módulos y procesos (core_sys): el módulo se identifica con la reclamación `modulo` del token ======
create schema if not exists core_sys;
revoke all on schema core_sys from public, anon, authenticated;
create or replace function core.exigir_modulo(p_modulo text) returns void language plpgsql stable security definer set search_path = '' as $$
declare claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
begin
  if p_modulo is null or (claims ->> 'modulo') is distinct from p_modulo or not exists (select 1 from core.modulos where codigo = p_modulo) then raise exception 'CORE_MODULO_NO_AUTENTICADO' using errcode = '42501'; end if;
end $$;
create or replace function core_sys.aprov_tomar(p_modulo text, p_max int default 5) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform core.exigir_modulo(p_modulo);
  with t as (
    select a.id from core.aprovisionamientos a
    where a.modulo = p_modulo and a.intentos < 5 and (a.estado = 'pendiente' or (a.estado = 'en_proceso' and a.tomado_en < now() - interval '15 minutes'))
    order by a.creado_en limit least(greatest(coalesce(p_max, 5), 1), 20) for update skip locked
  ), u as (
    update core.aprovisionamientos a set estado = 'en_proceso', intentos = a.intentos + 1, tomado_en = now() from t where a.id = t.id returning a.*
  ), em as (
    update core.empresa_modulos e set estado = 'aprovisionando', actualizado_en = now() from u where e.empresa_id = u.empresa_id and e.modulo = u.modulo and u.accion = 'activar' and e.estado in ('solicitado', 'error') returning e.empresa_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'accion', u.accion, 'intento', u.intentos,
      'recursos', (select m.recursos from core.modulos m where m.codigo = u.modulo),
      'config', (select coalesce(jsonb_object_agg(c.clave, c.valor), '{}'::jsonb) from core.configuracion c where c.empresa_id = u.empresa_id and c.modulo = u.modulo and c.ambito = 'modulo'),
      'empresa', (select jsonb_build_object('id', e.id, 'nombre_comercial', e.nombre_comercial, 'razon_social', e.razon_social, 'nit', e.nit, 'pais', e.pais, 'moneda', e.moneda, 'zona_horaria', e.zona_horaria) from core.empresas e where e.id = u.empresa_id))), '[]'::jsonb)
  into r from u;
  return r;
end $$;
create or replace function core_sys.aprov_completar(p_modulo text, p_id uuid, p_ok boolean, p_error text default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir_modulo(p_modulo);
  perform 1 from core.aprovisionamientos where id = p_id and modulo = p_modulo and estado = 'en_proceso' for update;
  if not found then raise exception 'CORE_APROVISIONAMIENTO_NO_VALIDO' using errcode = '22023'; end if;
  perform core.aprov_cerrar(p_id, p_ok, p_error, 'modulo:' || p_modulo, false);
end $$;

create or replace function core_sys.eventos_leer(p_modulo text, p_desde bigint default 0, p_limite int default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_modulo(p_modulo);
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (
    select ev.id, ev.ocurrido_en, ev.tipo, ev.empresa_id, ev.version, ev.payload from core.eventos ev
    where ev.id > coalesce(p_desde, 0) and (ev.modulo = p_modulo or (ev.modulo is null and ev.empresa_id is not null and exists (select 1 from core.empresa_modulos em where em.empresa_id = ev.empresa_id and em.modulo = p_modulo)))
    order by ev.id limit least(greatest(coalesce(p_limite, 100), 1), 500)) x), '[]'::jsonb);
end $$;
create or replace function core_sys.eventos_confirmar(p_modulo text, p_hasta bigint) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir_modulo(p_modulo);
  insert into core.eventos_consumo (modulo, ultimo_id) values (p_modulo, p_hasta) on conflict (modulo) do update set ultimo_id = greatest(core.eventos_consumo.ultimo_id, excluded.ultimo_id), actualizado_en = now();
end $$;
create or replace function core_sys.verificar_acceso(p_modulo text, p_empresa uuid, p_user uuid, p_permiso text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e text;
begin
  perform core.exigir_modulo(p_modulo);
  select e2.estado into e from core.membresias m join core.empresas e2 on e2.id = m.empresa_id where m.empresa_id = p_empresa and m.user_id = p_user and m.estado = 'activa';
  if not found then return jsonb_build_object('permitido', false, 'motivo', 'sin_membresia'); end if;
  if e <> 'activa' then return jsonb_build_object('permitido', false, 'motivo', 'empresa_inactiva'); end if;
  if not core.modulo_vigente(p_empresa, p_modulo) then return jsonb_build_object('permitido', false, 'motivo', 'modulo_no_vigente'); end if;
  if not (p_permiso = any (core.permisos_de(p_empresa, p_user, p_modulo))) then return jsonb_build_object('permitido', false, 'motivo', 'sin_permiso'); end if;
  return jsonb_build_object('permitido', true, 'motivo', 'ok');
end $$;
create or replace function core_sys.empresa_contexto(p_modulo text, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_modulo(p_modulo);
  return (select jsonb_build_object('empresa', jsonb_build_object('id', e.id, 'nombre_comercial', e.nombre_comercial, 'razon_social', e.razon_social, 'nit', e.nit, 'pais', e.pais, 'moneda', e.moneda, 'zona_horaria', e.zona_horaria, 'estado', e.estado),
      'modulo', jsonb_build_object('estado', em.estado, 'vigente', core.modulo_vigente(e.id, p_modulo), 'config', em.config),
      'configuracion', coalesce((select jsonb_object_agg(c.clave, c.valor) from core.configuracion c where c.empresa_id = e.id and c.modulo = p_modulo and c.ambito = 'modulo'), '{}'::jsonb))
    from core.empresas e join core.empresa_modulos em on em.empresa_id = e.id and em.modulo = p_modulo where e.id = p_empresa);
end $$;
create or replace function core.eventos_purgar() returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin delete from core.eventos where ocurrido_en < now() - make_interval(days => core.param('eventos_retencion_dias')::int); get diagnostics n = row_count; return n; end $$;

-- ====== privilegios mínimos ======
do $p$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core', 'api', 'core_sys') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'core_worker') then
    execute 'grant usage on schema core_sys to core_worker';
    for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core_sys' loop
      execute format('grant execute on function %s to core_worker', f.sig);
    end loop;
  end if;
end $p$;
revoke all on all tables in schema core from public, anon, authenticated;
revoke all on all sequences in schema core from public, anon, authenticated;

-- ====== C07_semillas ======
-- NEXA CORE · C07 · semillas: módulo «core» (permisos, roles plantilla y eventos de plataforma). Los demás módulos se registran con su manifiesto (core/manifiestos/*.json) mediante api.pla_modulo_registrar.
select core.registrar_manifiesto($m$
{"modulo":"core","nombre":"NEXA CORE","descripcion":"Identidad, empresas, usuarios, permisos, suscripciones y módulos","version_api":1,"aprovisionable":false,
 "permisos":[
  {"codigo":"empresa.ver","descripcion":"Ver los datos de la empresa"},
  {"codigo":"empresa.editar","descripcion":"Editar los datos de la empresa"},
  {"codigo":"miembros.ver","descripcion":"Ver las personas de la empresa"},
  {"codigo":"miembros.gestionar","descripcion":"Invitar, cambiar roles y suspender personas","sensible":true},
  {"codigo":"roles.gestionar","descripcion":"Crear y editar roles propios de la empresa","sensible":true},
  {"codigo":"suscripcion.ver","descripcion":"Ver el plan y la suscripción"},
  {"codigo":"modulos.ver","descripcion":"Ver los módulos de la empresa"},
  {"codigo":"modulos.gestionar","descripcion":"Activar y desactivar módulos del plan","sensible":true},
  {"codigo":"config.ver","descripcion":"Ver la configuración de la empresa y de sus módulos"},
  {"codigo":"config.editar","descripcion":"Cambiar la configuración","sensible":true},
  {"codigo":"auditoria.ver","descripcion":"Ver la auditoría de la empresa"}],
 "roles":[
  {"codigo":"propietario","nombre":"Propietario","permisos":["empresa.ver","empresa.editar","miembros.ver","miembros.gestionar","roles.gestionar","suscripcion.ver","modulos.ver","modulos.gestionar","config.ver","config.editar","auditoria.ver"]},
  {"codigo":"administrador","nombre":"Administrador","permisos":["empresa.ver","empresa.editar","miembros.ver","miembros.gestionar","suscripcion.ver","modulos.ver","config.ver","config.editar","auditoria.ver"]},
  {"codigo":"lector","nombre":"Lector","permisos":["empresa.ver","miembros.ver","suscripcion.ver","modulos.ver"]}],
 "eventos":[
  {"tipo":"empresa_creada","descripcion":"Se creó una empresa"},{"tipo":"empresa_estado_cambiado","descripcion":"Cambió el estado de una empresa"},
  {"tipo":"miembro_agregado","descripcion":"Una persona se unió a la empresa"},{"tipo":"miembro_roles_cambiados","descripcion":"Cambiaron los roles de una persona"},{"tipo":"miembro_estado_cambiado","descripcion":"Se suspendió o reactivó a una persona"},
  {"tipo":"suscripcion_cambiada","descripcion":"Cambió el plan o la suscripción"},
  {"tipo":"modulo_activacion_solicitada","descripcion":"Se pidió activar un módulo (el módulo debe aprovisionarlo)"},{"tipo":"modulo_desactivacion_solicitada","descripcion":"Se pidió desactivar un módulo"},
  {"tipo":"modulo_activado","descripcion":"El módulo confirmó su activación"},{"tipo":"modulo_desactivado","descripcion":"El módulo confirmó su desactivación"},{"tipo":"modulo_error_aprovisionamiento","descripcion":"El aprovisionamiento de un módulo falló tras los reintentos"},
  {"tipo":"config_cambiada","descripcion":"Cambió la configuración"},
  {"tipo":"acceso_revocado","descripcion":"Se revocaron accesos a módulos (cambio de permisos, estado, suscripción o sesión)"},{"tipo":"pase_reutilizado","descripcion":"Se intentó reutilizar un pase de módulo"}]}
$m$::jsonb);

-- ====== C08_acceso_local_rls ======
-- NEXA CORE · C08 · contrato para módulos ALOJADOS EN ESTE PROYECTO: sus políticas RLS usan la identidad y los permisos de CORE sin consultar tablas de CORE ni duplicar usuarios.
-- Patrón eficiente: `empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[])` se evalúa UNA vez por consulta (initPlan) y deja usar índices por empresa_id.
create schema if not exists core_rls;
revoke all on schema core_rls from public, anon;
grant usage on schema core_rls to authenticated;

create or replace function core_rls.sesion_viva() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s
    where s.id = (case when (coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'session_id') ~ '^[0-9a-f-]{36}$'
                       then (coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'session_id')::uuid end)
      and s.user_id = auth.uid() and (s.not_after is null or s.not_after > now()))
  and exists (select 1 from core.perfiles p where p.user_id = auth.uid() and p.activo)
$$;
-- Empresas donde la persona tiene ese permiso en ese módulo (vacío si la sesión no está viva, la membresía/empresa no están activas o el módulo no está vigente).
create or replace function core_rls.empresas_con(p_modulo text, p_permiso text) returns uuid[] language sql stable security definer set search_path = '' as $$
  select case when not core_rls.sesion_viva() then '{}'::uuid[] else coalesce((
    select array_agg(m.empresa_id) from core.membresias m
    where m.user_id = auth.uid() and m.estado = 'activa' and p_permiso = any (core.permisos_de(m.empresa_id, m.user_id, p_modulo))), '{}'::uuid[]) end
$$;
create or replace function core_rls.puede(p_empresa uuid, p_modulo text, p_permiso text) returns boolean language sql stable security definer set search_path = '' as $$
  select core_rls.sesion_viva() and p_permiso = any (core.permisos_de(p_empresa, auth.uid(), p_modulo))
$$;
-- Atributos de alcance de la persona para ese módulo (p. ej. región o sucursal); null si no es miembro activo.
create or replace function core_rls.alcance(p_empresa uuid, p_modulo text) returns jsonb language sql stable security definer set search_path = '' as $$
  select m.alcance -> p_modulo from core.membresias m where m.empresa_id = p_empresa and m.user_id = auth.uid() and m.estado = 'activa' and core_rls.sesion_viva()
$$;

-- ====== C09_pase_de_modulo ======
-- NEXA CORE · C09 · PASE DE MÓDULO: acceso transparente a módulos de OTROS proyectos (p. ej. FEL) sin contraseñas compartidas ni permisos enviados por el navegador.
-- Flujo: la persona (sesión viva de CORE) pide un pase con api.pase_emitir (de un solo uso, ≤ 60 s, ligado a persona+empresa+módulo+sesión y a un desafío PKCE del navegador) → el SERVIDOR del módulo lo canjea por una concesión
-- con core_sys.pase_canjear (a través de la pasarela firmada core-modulos) → CORE valida todo de nuevo y entrega los permisos REALES. La concesión es corta, renovable con revalidación y se revoca sola al cambiar permisos, estado, suscripción o sesión.
insert into core.parametros (clave, valor, descripcion) values
  ('pase_vida_segundos', 60, 'Vida de un pase de módulo (un solo uso)'),
  ('pase_max_por_minuto', 10, 'Máximo de pases que una persona puede pedir por minuto'),
  ('concesion_vida_minutos', 10, 'Vida de una concesión de módulo antes de renovarla (se revalida todo)'),
  ('concesion_max_horas', 8, 'Vida máxima de una concesión aunque se renueve'),
  ('nonce_ventana_segundos', 60, 'Tolerancia de reloj de las peticiones firmadas de los módulos')
on conflict (clave) do nothing;

create table if not exists core.modulo_claves (
  id uuid primary key default gen_random_uuid(), modulo text not null references core.modulos (codigo) on delete cascade, kid text not null check (kid ~ '^[a-zA-Z0-9_.-]{3,40}$'),
  clave_publica text not null check (clave_publica ~ '^[A-Za-z0-9_-]{43}$'),   -- Ed25519 (32 bytes) en base64url; la clave PRIVADA solo la tiene el servidor del módulo
  estado text not null default 'activa' check (estado in ('activa', 'revocada')), creada_en timestamptz not null default now(), vence_en timestamptz,
  unique (modulo, kid)
);
create table if not exists core.pases (
  id uuid primary key default gen_random_uuid(), hash text not null unique,   -- SHA-256 del pase: el pase en claro nunca se guarda
  user_id uuid not null, empresa_id uuid not null, modulo text not null, sesion_id uuid not null, desafio text not null, version_permisos text not null,
  estado text not null default 'emitido' check (estado in ('emitido', 'canjeado', 'reutilizado', 'revocado', 'vencido')),
  emitido_en timestamptz not null default now(), expira_en timestamptz not null, canjeado_en timestamptz
);
create index if not exists pases_user_idx on core.pases (user_id, emitido_en desc);
create table if not exists core.concesiones (
  id uuid primary key default gen_random_uuid(), pase_id uuid references core.pases (id), user_id uuid not null, empresa_id uuid not null, modulo text not null, sesion_id uuid not null,
  version_permisos text not null, creada_en timestamptz not null default now(), expira_en timestamptz not null, vence_max_en timestamptz not null,
  estado text not null default 'activa' check (estado in ('activa', 'revocada', 'vencida')), revocada_en timestamptz, motivo text
);
create index if not exists concesiones_activas_idx on core.concesiones (empresa_id, modulo, user_id) where estado = 'activa';
create table if not exists core.nonces (modulo text not null, kid text not null, nonce text not null, ts timestamptz not null default now(), primary key (modulo, kid, nonce));
alter table core.modulo_claves enable row level security;
alter table core.pases enable row level security;
alter table core.concesiones enable row level security;
alter table core.nonces enable row level security;

create or replace function core.hash_hex(p text) returns text language sql immutable security definer set search_path = '' as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create or replace function core.version_permisos(p_empresa uuid, p_user uuid, p_modulo text) returns text language sql stable security definer set search_path = '' as $$
  select core.hash_hex(coalesce(array_to_string(core.permisos_de(p_empresa, p_user, p_modulo), ','), '') || '|' || core.modulo_vigente(p_empresa, p_modulo)::text)
$$;
create or replace function core.sesion_viva_de(p_sesion uuid, p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.sessions s where s.id = p_sesion and s.user_id = p_user and (s.not_after is null or s.not_after > now()))
$$;
-- Revoca concesiones y pases pendientes (de una persona, de un módulo o de toda la empresa) y avisa a los módulos.
create or replace function core.revocar_concesiones(p_empresa uuid, p_user uuid, p_modulo text, p_motivo text) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  with c as (update core.concesiones set estado = 'revocada', revocada_en = now(), motivo = p_motivo
              where estado = 'activa' and empresa_id = p_empresa and (p_user is null or user_id = p_user) and (p_modulo is null or modulo = p_modulo) returning 1)
  select count(*) into n from c;
  update core.pases set estado = 'revocado' where estado = 'emitido' and empresa_id = p_empresa and (p_user is null or user_id = p_user) and (p_modulo is null or modulo = p_modulo);
  if n > 0 then
    perform core.auditar(p_empresa, 'accesos_revocados', 'concesion', coalesce(p_user::text, 'todas'), null, jsonb_build_object('motivo', p_motivo, 'modulo', p_modulo, 'cantidad', n));
    perform core.evento('acceso_revocado', p_empresa, p_modulo, jsonb_build_object('user_id', p_user, 'motivo', p_motivo));
  end if;
  return n;
end $$;

create or replace function api.pase_emitir(p_empresa uuid, p_modulo text, p_desafio text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; tok text; vida int := core.param('pase_vida_segundos')::int; m core.modulos%rowtype; perms text[];
begin
  select * into c from core.ctx();
  if p_desafio is null or p_desafio !~ '^[0-9a-f]{64}$' then raise exception 'CORE_DESAFIO_INVALIDO' using errcode = '22023'; end if;
  select * into m from core.modulos where codigo = p_modulo and estado <> 'retirado';
  if not found then raise exception 'CORE_MODULO_NO_DISPONIBLE' using errcode = '22023'; end if;
  if m.hospedaje <> 'remoto' then raise exception 'CORE_MODULO_LOCAL: este módulo usa la identidad de CORE directamente' using errcode = '22023'; end if;
  perms := core.permisos_de(p_empresa, c.o_user, p_modulo);   -- vacío si no es miembro activo, la empresa está inactiva o el módulo no está vigente: no se distingue
  if coalesce(array_length(perms, 1), 0) = 0 then raise exception 'CORE_SIN_ACCESO_AL_MODULO' using errcode = '42501'; end if;
  if (select count(*) from core.pases where user_id = c.o_user and emitido_en > now() - interval '1 minute') >= core.param('pase_max_por_minuto')::int then raise exception 'CORE_DEMASIADOS_PASES' using errcode = '54000'; end if;
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into core.pases (hash, user_id, empresa_id, modulo, sesion_id, desafio, version_permisos, expira_en)
  values (core.hash_hex(tok), c.o_user, p_empresa, p_modulo, c.o_sesion, p_desafio, core.version_permisos(p_empresa, c.o_user, p_modulo), now() + make_interval(secs => vida));
  perform core.auditar(p_empresa, 'pase_emitido', 'pase', null, null, jsonb_build_object('modulo', p_modulo));
  return jsonb_build_object('pase', tok, 'expira_en', now() + make_interval(secs => vida), 'modulo', p_modulo);
end $$;

-- La persona cierra sus accesos a módulos (al salir de CORE o de un módulo).
create or replace function api.salir_de_modulos(p_empresa uuid default null, p_modulo text default null) returns int language plpgsql security definer set search_path = '' as $$
declare c record; n int := 0; e uuid;
begin
  select * into c from core.ctx();
  for e in select m.empresa_id from core.membresias m where m.user_id = c.o_user and (p_empresa is null or m.empresa_id = p_empresa) loop
    n := n + core.revocar_concesiones(e, c.o_user, p_modulo, 'salida_voluntaria');
  end loop;
  return n;
end $$;

create or replace function api.pla_modulo_clave_registrar(p_modulo text, p_kid text, p_clave_publica text, p_vence timestamptz default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma(true);
  if not exists (select 1 from core.modulos where codigo = p_modulo and hospedaje = 'remoto') then raise exception 'CORE_MODULO_NO_REMOTO' using errcode = '22023'; end if;
  insert into core.modulo_claves (modulo, kid, clave_publica, vence_en) values (p_modulo, p_kid, p_clave_publica, p_vence);
  perform core.auditar(null, 'modulo_clave_registrada', 'modulo_clave', p_modulo || ':' || p_kid, null, jsonb_build_object('vence', p_vence));
end $$;
create or replace function api.pla_modulo_clave_revocar(p_modulo text, p_kid text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma(true);
  update core.modulo_claves set estado = 'revocada' where modulo = p_modulo and kid = p_kid;
  if not found then raise exception 'CORE_CLAVE_INEXISTENTE' using errcode = '22023'; end if;
  perform core.auditar(null, 'modulo_clave_revocada', 'modulo_clave', p_modulo || ':' || p_kid, null, null);
end $$;

-- ====== servidor del módulo (core_sys; solo a través de la pasarela firmada) ======
-- Clave pública vigente del módulo (la pasarela la usa para verificar la firma ANTES de cualquier otra operación; no es secreta).
create or replace function core_sys.clave_obtener(p_modulo text, p_kid text) returns text language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_modulo(p_modulo);
  return (select c.clave_publica from core.modulo_claves c where c.modulo = p_modulo and c.kid = p_kid and c.estado = 'activa' and (c.vence_en is null or c.vence_en > now()));
end $$;

create or replace function core_sys.nonce_usar(p_modulo text, p_kid text, p_nonce text, p_ts timestamptz) returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform core.exigir_modulo(p_modulo);
  if p_nonce is null or length(p_nonce) < 16 or length(p_nonce) > 80 or abs(extract(epoch from (now() - p_ts))) > core.param('nonce_ventana_segundos') then return false; end if;
  delete from core.nonces where ctid in (select ctid from core.nonces where ts < now() - interval '10 minutes' limit 100);
  insert into core.nonces (modulo, kid, nonce) values (p_modulo, p_kid, p_nonce) on conflict do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function core_sys.pase_canjear(p_modulo text, p_pase text, p_verificador text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p core.pases%rowtype; perms text[]; cid uuid; al jsonb; us jsonb; em jsonb;
  vida int := core.param('concesion_vida_minutos')::int; maxh int := core.param('concesion_max_horas')::int;
begin
  perform core.exigir_modulo(p_modulo);
  select * into p from core.pases where hash = core.hash_hex(coalesce(p_pase, '')) for update;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'pase_invalido'); end if;
  if p.modulo <> p_modulo then   -- suplantación: otro módulo presenta un pase ajeno; se quema el pase y no se revela el motivo
    update core.pases set estado = 'revocado' where id = p.id;
    perform core.auditar(p.empresa_id, 'pase_de_otro_modulo', 'pase', p.id::text, null, jsonb_build_object('presentado_por', p_modulo, 'emitido_para', p.modulo), 'modulo:' || p_modulo);
    return jsonb_build_object('ok', false, 'motivo', 'pase_invalido');
  end if;
  if p.estado in ('canjeado', 'reutilizado') then   -- reutilización: se asume compromiso; se revocan los accesos derivados
    update core.pases set estado = 'reutilizado' where id = p.id;
    perform core.revocar_concesiones(p.empresa_id, p.user_id, p.modulo, 'pase_reutilizado');
    perform core.auditar(p.empresa_id, 'pase_reutilizado', 'pase', p.id::text, null, null, 'modulo:' || p_modulo);
    perform core.evento('pase_reutilizado', p.empresa_id, p.modulo, jsonb_build_object('user_id', p.user_id));
    return jsonb_build_object('ok', false, 'motivo', 'pase_reutilizado');
  end if;
  if p.estado <> 'emitido' then return jsonb_build_object('ok', false, 'motivo', 'pase_invalido'); end if;
  if p.expira_en <= now() then update core.pases set estado = 'vencido' where id = p.id; return jsonb_build_object('ok', false, 'motivo', 'pase_vencido'); end if;
  if core.hash_hex(coalesce(p_verificador, '')) <> p.desafio then   -- quien tiene el pase pero no el verificador del navegador: se quema el pase
    update core.pases set estado = 'revocado' where id = p.id;
    perform core.auditar(p.empresa_id, 'pase_verificador_incorrecto', 'pase', p.id::text, null, null, 'modulo:' || p_modulo);
    return jsonb_build_object('ok', false, 'motivo', 'verificador_incorrecto');
  end if;
  if not core.sesion_viva_de(p.sesion_id, p.user_id) then update core.pases set estado = 'revocado' where id = p.id; return jsonb_build_object('ok', false, 'motivo', 'sesion_terminada'); end if;
  perms := core.permisos_de(p.empresa_id, p.user_id, p.modulo);
  if coalesce(array_length(perms, 1), 0) = 0 then update core.pases set estado = 'revocado' where id = p.id; return jsonb_build_object('ok', false, 'motivo', 'sin_acceso'); end if;
  if core.version_permisos(p.empresa_id, p.user_id, p.modulo) <> p.version_permisos then update core.pases set estado = 'revocado' where id = p.id; return jsonb_build_object('ok', false, 'motivo', 'permisos_cambiaron'); end if;
  update core.pases set estado = 'canjeado', canjeado_en = now() where id = p.id;
  insert into core.concesiones (pase_id, user_id, empresa_id, modulo, sesion_id, version_permisos, expira_en, vence_max_en)
  values (p.id, p.user_id, p.empresa_id, p.modulo, p.sesion_id, p.version_permisos, now() + make_interval(mins => vida), now() + make_interval(hours => maxh)) returning id into cid;
  perform core.auditar(p.empresa_id, 'pase_canjeado', 'concesion', cid::text, null, jsonb_build_object('modulo', p.modulo), 'modulo:' || p_modulo);
  select m.alcance -> p.modulo into al from core.membresias m where m.empresa_id = p.empresa_id and m.user_id = p.user_id;
  select jsonb_build_object('id', pf.user_id, 'nombre', pf.nombre, 'email', u.email) into us from core.perfiles pf join auth.users u on u.id = pf.user_id where pf.user_id = p.user_id;
  select jsonb_build_object('id', e.id, 'nombre_comercial', e.nombre_comercial, 'razon_social', e.razon_social, 'nit', e.nit, 'pais', e.pais, 'moneda', e.moneda, 'zona_horaria', e.zona_horaria) into em from core.empresas e where e.id = p.empresa_id;
  return jsonb_build_object('ok', true, 'concesion', cid, 'modulo', p.modulo, 'usuario', us, 'empresa', em, 'permisos', to_jsonb(perms), 'alcance', coalesce(al, '{}'::jsonb),
    'expira_en', now() + make_interval(mins => vida), 'version_permisos', p.version_permisos);
end $$;

-- Revalida una concesión (y la renueva si p_renovar). Cualquier cambio de permisos, estado, suscripción o sesión la invalida.
create or replace function core_sys.concesion_verificar(p_modulo text, p_concesion uuid, p_renovar boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c core.concesiones%rowtype; perms text[]; nueva timestamptz; vida int := core.param('concesion_vida_minutos')::int;
begin
  perform core.exigir_modulo(p_modulo);
  select * into c from core.concesiones where id = p_concesion and modulo = p_modulo for update;
  if not found or c.estado <> 'activa' then return jsonb_build_object('ok', false, 'motivo', 'concesion_invalida'); end if;
  if c.expira_en <= now() then update core.concesiones set estado = 'vencida' where id = c.id; return jsonb_build_object('ok', false, 'motivo', 'concesion_vencida'); end if;
  if not core.sesion_viva_de(c.sesion_id, c.user_id) then
    update core.concesiones set estado = 'revocada', revocada_en = now(), motivo = 'sesion_terminada' where id = c.id;
    perform core.auditar(c.empresa_id, 'acceso_revocado', 'concesion', c.id::text, null, jsonb_build_object('motivo', 'sesion_terminada'), 'modulo:' || p_modulo);
    return jsonb_build_object('ok', false, 'motivo', 'sesion_terminada');
  end if;
  perms := core.permisos_de(c.empresa_id, c.user_id, c.modulo);
  if coalesce(array_length(perms, 1), 0) = 0 or core.version_permisos(c.empresa_id, c.user_id, c.modulo) <> c.version_permisos then
    update core.concesiones set estado = 'revocada', revocada_en = now(), motivo = 'permisos_o_estado_cambiaron' where id = c.id;
    perform core.auditar(c.empresa_id, 'acceso_revocado', 'concesion', c.id::text, null, jsonb_build_object('motivo', 'permisos_o_estado_cambiaron'), 'modulo:' || p_modulo);
    return jsonb_build_object('ok', false, 'motivo', 'permisos_cambiaron');
  end if;
  if p_renovar then
    if c.vence_max_en <= now() then update core.concesiones set estado = 'vencida' where id = c.id; return jsonb_build_object('ok', false, 'motivo', 'vida_maxima'); end if;
    nueva := least(now() + make_interval(mins => vida), c.vence_max_en);
    update core.concesiones set expira_en = nueva where id = c.id;
    perform core.auditar(c.empresa_id, 'concesion_renovada', 'concesion', c.id::text, null, null, 'modulo:' || p_modulo);
    return jsonb_build_object('ok', true, 'permisos', to_jsonb(perms), 'expira_en', nueva);
  end if;
  return jsonb_build_object('ok', true, 'permisos', to_jsonb(perms), 'expira_en', c.expira_en);
end $$;

-- ====== C10_integracion_operaciones ======
-- NEXA CORE · C10 · integración PROGRESIVA de NEXA Operaciones (producto actual) con CORE.
-- Esta migración NUNCA escribe en pa_docs / pa_profiles / ninguna tabla de NEXA: solo LEE public.pa_profiles y crea el espejo de identidad en CORE (empresa, membresías con origen='operaciones', roles del módulo «operaciones»).
-- Fases: 0 sin cambios en NEXA (solo catálogo) · 1 ensayo: api.pla_integrar_operaciones(false) informa sin escribir · 2 espejo: (true, nombre, propietario) + api.pla_sincronizar_operaciones() · 3 CORE como fuente de verdad (requiere autorización futura; no está en esta migración).
-- Reversible: api.pla_revertir_operaciones() retira el espejo (NEXA no se ve afectado).
create table if not exists core.integraciones (
  modulo text primary key references core.modulos (codigo), empresa_id uuid not null references core.empresas (id),
  estado text not null default 'espejo' check (estado in ('espejo', 'revertida')), creada_en timestamptz not null default now(), actualizada_en timestamptz not null default now(), resumen jsonb not null default '{}'::jsonb
);
alter table core.integraciones enable row level security;

-- Lectura (solo lectura) de los perfiles actuales de NEXA.
create or replace function core.operaciones_origen() returns table (auth_id uuid, user_id text, rol text, region text, branch text, assigned jsonb) language plpgsql stable security definer set search_path = '' as $$
begin
  if to_regclass('public.pa_profiles') is null then raise exception 'CORE_SIN_PA_PROFILES: no existe public.pa_profiles en este proyecto' using errcode = '22023'; end if;
  return query execute 'select p.auth_id, p.user_id::text, p.role::text, p.region::text, p.branch::text, to_jsonb(p.assigned) from public.pa_profiles p where p.auth_id is not null';
end $$;

create or replace function core.operaciones_sync(p_empresa uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; rid uuid; m core.membresias%rowtype; nuevo jsonb; rol_actual text; nuevos int := 0; camb int := 0; susp int := 0; reac int := 0; sin_rol int := 0; sin_auth int := 0;
begin
  for r in select * from core.operaciones_origen() loop
    if not exists (select 1 from auth.users u where u.id = r.auth_id) then sin_auth := sin_auth + 1; continue; end if;
    select id into rid from core.roles where empresa_id is null and modulo = 'operaciones' and codigo = r.rol;
    if rid is null then sin_rol := sin_rol + 1; continue; end if;
    nuevo := jsonb_build_object('user_id', r.user_id, 'region', r.region, 'branch', r.branch, 'assigned', coalesce(r.assigned, 'null'::jsonb));
    insert into core.perfiles (user_id, nombre) values (r.auth_id, r.user_id) on conflict do nothing;
    select * into m from core.membresias where empresa_id = p_empresa and user_id = r.auth_id for update;
    if not found then
      insert into core.membresias (empresa_id, user_id, origen, alcance) values (p_empresa, r.auth_id, 'operaciones', jsonb_build_object('operaciones', nuevo));
      insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, r.auth_id, rid);
      nuevos := nuevos + 1;
    else
      select string_agg(ro.codigo, ',') into rol_actual from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id where mr.empresa_id = p_empresa and mr.user_id = r.auth_id and ro.modulo = 'operaciones';
      if rol_actual is distinct from r.rol or (m.alcance -> 'operaciones') is distinct from nuevo then
        update core.membresias set alcance = m.alcance || jsonb_build_object('operaciones', nuevo), actualizado_en = now() where empresa_id = p_empresa and user_id = r.auth_id;
        delete from core.membresia_roles mr using core.roles ro where ro.id = mr.rol_id and ro.modulo = 'operaciones' and mr.empresa_id = p_empresa and mr.user_id = r.auth_id;
        insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, r.auth_id, rid);
        camb := camb + 1;
        perform core.revocar_concesiones(p_empresa, r.auth_id, 'operaciones', 'sincronizacion_operaciones');
      end if;
      if m.estado = 'suspendida' and m.origen = 'operaciones' then
        update core.membresias set estado = 'activa', actualizado_en = now() where empresa_id = p_empresa and user_id = r.auth_id; reac := reac + 1;
      end if;
    end if;
  end loop;
  -- personas del espejo que ya no están en NEXA: se suspenden (nunca se borran) y pierden sus accesos
  with s as (update core.membresias m2 set estado = 'suspendida', actualizado_en = now()
              where m2.empresa_id = p_empresa and m2.origen = 'operaciones' and m2.estado = 'activa' and not exists (select 1 from core.operaciones_origen() o where o.auth_id = m2.user_id) returning m2.user_id)
  select count(*) into susp from s;
  if susp > 0 then perform core.revocar_concesiones(p_empresa, null, 'operaciones', 'baja_en_operaciones'); end if;
  return jsonb_build_object('nuevos', nuevos, 'cambiados', camb, 'suspendidos', susp, 'reactivados', reac, 'sin_rol_mapeado', sin_rol, 'sin_usuario_auth', sin_auth);
end $$;

-- Ensayo (p_aplicar = false: no escribe nada) o aplicación del espejo.
create or replace function core.integrar_operaciones(p_aplicar boolean default false, p_empresa_nombre text default 'Empresa NEXA', p_propietario uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare eid uuid; rs jsonb; ya core.integraciones%rowtype; rolmap jsonb; sin_map jsonb; total int; mapeables int; sin_auth int; rolp uuid;
begin
  select count(*)::int, count(*) filter (where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) and exists (select 1 from auth.users u where u.id = o.auth_id))::int,
         count(*) filter (where not exists (select 1 from auth.users u where u.id = o.auth_id))::int into total, mapeables, sin_auth
  from core.operaciones_origen() o;
  select coalesce(jsonb_object_agg(rol, n), '{}'::jsonb) into rolmap from (select o.rol, count(*) n from core.operaciones_origen() o where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) group by o.rol) x;
  select coalesce(jsonb_object_agg(coalesce(rol, '(vacío)'), n), '{}'::jsonb) into sin_map from (select o.rol, count(*) n from core.operaciones_origen() o where not exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) group by o.rol) x;
  select * into ya from core.integraciones where modulo = 'operaciones';
  rs := jsonb_build_object('aplicar', p_aplicar, 'perfiles_en_nexa', total, 'integrables', mapeables, 'sin_usuario_auth', sin_auth, 'por_rol', rolmap, 'roles_sin_mapeo', sin_map, 'estado_actual', coalesce(ya.estado, 'sin_integrar'));
  if not p_aplicar then return rs; end if;

  if p_propietario is null or not exists (select 1 from auth.users where id = p_propietario) then raise exception 'CORE_PROPIETARIO_REQUERIDO: indique un usuario existente como propietario de la empresa' using errcode = '22023'; end if;
  if not exists (select 1 from core.modulos where codigo = 'operaciones') then raise exception 'CORE_MODULO_OPERACIONES_NO_REGISTRADO' using errcode = '22023'; end if;
  if ya.modulo is not null then eid := ya.empresa_id;
  else
    insert into core.empresas (nombre_comercial, creado_por) values (p_empresa_nombre, p_propietario) returning id into eid;
    insert into core.integraciones (modulo, empresa_id) values ('operaciones', eid);
  end if;
  update core.integraciones set estado = 'espejo', actualizada_en = now() where modulo = 'operaciones';
  insert into core.empresa_modulos (empresa_id, modulo, estado, origen, activado_en) values (eid, 'operaciones', 'activo', 'manual', now())
  on conflict (empresa_id, modulo) do update set estado = 'activo', origen = 'manual', desactivado_en = null, actualizado_en = now();
  insert into core.perfiles (user_id, nombre) select id, split_part(email, '@', 1) from auth.users where id = p_propietario on conflict do nothing;
  insert into core.membresias (empresa_id, user_id) values (eid, p_propietario) on conflict do nothing;
  select id into rolp from core.roles where empresa_id is null and modulo = 'core' and codigo = 'propietario';
  insert into core.membresia_roles (empresa_id, user_id, rol_id) values (eid, p_propietario, rolp) on conflict do nothing;
  rs := rs || jsonb_build_object('empresa_id', eid) || jsonb_build_object('sincronizacion', core.operaciones_sync(eid));
  update core.integraciones set resumen = rs, actualizada_en = now() where modulo = 'operaciones';
  perform core.auditar(eid, 'operaciones_integrada', 'integracion', 'operaciones', null, rs - 'por_rol');
  perform core.evento('operaciones_integrada', eid, 'operaciones', jsonb_build_object('fase', 'espejo'));
  return rs;
end $$;

create or replace function core.revertir_integracion_operaciones() returns jsonb language plpgsql security definer set search_path = '' as $$
declare i core.integraciones%rowtype; n int;
begin
  select * into i from core.integraciones where modulo = 'operaciones' and estado = 'espejo' for update;
  if not found then raise exception 'CORE_SIN_INTEGRACION_ACTIVA' using errcode = '22023'; end if;
  perform core.revocar_concesiones(i.empresa_id, null, 'operaciones', 'integracion_revertida');
  delete from core.membresias where empresa_id = i.empresa_id and origen = 'operaciones';
  get diagnostics n = row_count;
  delete from core.membresia_roles mr using core.roles ro where ro.id = mr.rol_id and ro.modulo = 'operaciones' and mr.empresa_id = i.empresa_id;
  update core.membresias set alcance = alcance - 'operaciones' where empresa_id = i.empresa_id;
  update core.empresa_modulos set estado = 'desactivado', desactivado_en = now(), actualizado_en = now() where empresa_id = i.empresa_id and modulo = 'operaciones';
  update core.integraciones set estado = 'revertida', actualizada_en = now() where modulo = 'operaciones';
  perform core.auditar(i.empresa_id, 'operaciones_integracion_revertida', 'integracion', 'operaciones', null, jsonb_build_object('membresias_retiradas', n));
  perform core.evento('operaciones_integrada', i.empresa_id, 'operaciones', jsonb_build_object('fase', 'revertida'));
  return jsonb_build_object('membresias_retiradas', n, 'empresa_id', i.empresa_id);
end $$;

create or replace function api.pla_integrar_operaciones(p_aplicar boolean default false, p_empresa_nombre text default 'Empresa NEXA', p_propietario uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform core.exigir_plataforma(true); return core.integrar_operaciones(p_aplicar, p_empresa_nombre, p_propietario); end $$;
create or replace function api.pla_sincronizar_operaciones() returns jsonb language plpgsql security definer set search_path = '' as $$
declare i core.integraciones%rowtype; r jsonb;
begin
  perform core.exigir_plataforma(true);
  select * into i from core.integraciones where modulo = 'operaciones' and estado = 'espejo';
  if not found then raise exception 'CORE_SIN_INTEGRACION_ACTIVA' using errcode = '22023'; end if;
  r := core.operaciones_sync(i.empresa_id);
  update core.integraciones set resumen = i.resumen || jsonb_build_object('ultima_sincronizacion', r), actualizada_en = now() where modulo = 'operaciones';
  perform core.auditar(i.empresa_id, 'operaciones_sincronizada', 'integracion', 'operaciones', null, r);
  return r;
end $$;
create or replace function api.pla_revertir_operaciones() returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform core.exigir_plataforma(true); return core.revertir_integracion_operaciones(); end $$;

-- ====== C11_privilegios ======
-- NEXA CORE · C11 · privilegios mínimos (se reaplica tras cada migración): nada es ejecutable por public/anon; api y core_rls solo por authenticated; core_sys solo por core_worker; las tablas de core no son accesibles directamente.
do $p$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core', 'api', 'core_sys', 'core_rls') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('api', 'core_rls') loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'core_worker') then
    execute 'grant usage on schema core_sys to core_worker';
    for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core_sys' loop
      execute format('grant execute on function %s to core_worker', f.sig);
    end loop;
  end if;
end $p$;
revoke all on all tables in schema core from public, anon, authenticated;
revoke all on all sequences in schema core from public, anon, authenticated;

-- ====== Catálogo: módulo «operaciones» (solo catálogo; NO se activa para ninguna empresa) ======
select core.registrar_manifiesto($m${"modulo":"operaciones","nombre":"NEXA Operaciones","descripcion":"Planes de acción, evidencias, arqueos y supervisión (producto actual, integración progresiva; sus datos siguen en pa_docs/pa_profiles hasta la fase 3)","version_api":1,"estado":"beta","hospedaje":"local","esquema":"public","permisos":[{"codigo":"vista.dash","descripcion":"Acceso a la vista: Inicio"},{"codigo":"vista.plans","descripcion":"Acceso a la vista: Planes"},{"codigo":"vista.todo","descripcion":"Acceso a la vista: Planes por realizar"},{"codigo":"vista.rev","descripcion":"Acceso a la vista: Planes en revisión"},{"codigo":"vista.fin","descripcion":"Acceso a la vista: Planes finalizados"},{"codigo":"vista.nuevo","descripcion":"Acceso a la vista: Nuevo plan"},{"codigo":"vista.review","descripcion":"Acceso a la vista: Evidencias por revisar"},{"codigo":"vista.hist","descripcion":"Acceso a la vista: Historial de evidencias"},{"codigo":"vista.suc","descripcion":"Acceso a la vista: Sucursales"},{"codigo":"vista.users","descripcion":"Acceso a la vista: Usuarios del módulo","sensible":true},{"codigo":"vista.data","descripcion":"Acceso a la vista: Datos","sensible":true},{"codigo":"vista.roles","descripcion":"Acceso a la vista: Roles","sensible":true},{"codigo":"vista.arqueos","descripcion":"Acceso a la vista: Arqueos"},{"codigo":"vista.sup","descripcion":"Acceso a la vista: Supervisión"},{"codigo":"vista.datosmes","descripcion":"Acceso a la vista: Datos del mes"},{"codigo":"evidencias.enviar","descripcion":"Enviar evidencias a revisión"},{"codigo":"eficacia.asignar","descripcion":"Asignar eficacia al revisar"},{"codigo":"planes.autorizar","descripcion":"Autorizar planes (sin autorización previa)","sensible":true},{"codigo":"planes.operar","descripcion":"Operar las actividades asignadas"}],"roles":[{"codigo":"admin","nombre":"Administrador","permisos":["vista.dash","vista.plans","vista.nuevo","vista.review","vista.hist","vista.arqueos","vista.sup","vista.suc","vista.users","vista.data","vista.roles","evidencias.enviar","eficacia.asignar","planes.autorizar"]},{"codigo":"supervisor","nombre":"Supervisor","permisos":["vista.dash","vista.plans","vista.nuevo","vista.review","vista.hist","vista.arqueos","vista.users","evidencias.enviar","eficacia.asignar","planes.autorizar"]},{"codigo":"comodin","nombre":"Comodín","permisos":["vista.dash","vista.plans","vista.nuevo"]},{"codigo":"inventarios","nombre":"Inventarios","permisos":["vista.dash","vista.plans","vista.nuevo","vista.hist"]},{"codigo":"visualizador","nombre":"Visualizador","permisos":["vista.dash","vista.plans","vista.hist"]},{"codigo":"analista","nombre":"Analista","permisos":["vista.dash","vista.plans","vista.review","vista.hist","eficacia.asignar"]},{"codigo":"gerencia","nombre":"Gerencia","permisos":["vista.dash","vista.plans","vista.review","vista.hist","eficacia.asignar"]},{"codigo":"sucursal","nombre":"Sucursal","permisos":["vista.dash","vista.todo","vista.rev","vista.plans","vista.datosmes","vista.arqueos","planes.operar","evidencias.enviar"]}],"eventos":[{"tipo":"operaciones_integrada","descripcion":"Se integró (o revirtió) NEXA Operaciones con CORE para una empresa"}]}$m$::jsonb);

-- Perfiles de CORE de las personas que ya existían en Auth (antes de la prueba funcional; se repite tras crear el disparador para cerrar cualquier alta intermedia).
insert into core.perfiles (user_id, nombre) select u.id, coalesce(u.raw_user_meta_data ->> 'nombre', split_part(u.email, '@', 1)) from auth.users u on conflict (user_id) do nothing;

-- Prueba funcional con las personas REALES en una subtransacción que SIEMPRE se deshace (sesiones y empresas de prueba desaparecen; no se envía nada fuera de la base).
create function pg_temp.f0_como(p_user uuid, p_ses uuid, p_aal text, p_rol text, p_modulo text default null) returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_ses, 'aal', p_aal, 'role', p_rol, 'modulo', p_modulo)::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  execute format('set local role %I', p_rol);
end $f$;
do $s$
declare u1 uuid; u2 uuid; u3 uuid; m2 text; m3 text; s1 uuid := gen_random_uuid(); s1b uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  e1 uuid; e2 uuid; i2 uuid; i3 uuid; r jsonb; n int := 0; fallos text[] := '{}';
begin
  select auth_id into u1 from public.pa_profiles order by auth_id limit 1;
  select auth_id into u2 from public.pa_profiles order by auth_id limit 1 offset 1;
  select auth_id into u3 from public.pa_profiles order by auth_id limit 1 offset 2;
  select lower(email) into m2 from auth.users where id = u2; select lower(email) into m3 from auth.users where id = u3;
  if u3 is null or m2 is null or m3 is null then raise exception 'CORE fase 0 detenida: faltan personas para la prueba funcional'; end if;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L), (%L, %L, %L), (%L, %L, %L), (%L, %L, %L)', s1, u1, 'aal2', s1b, u1, 'aal1', s2, u2, 'aal1', s3, u3, 'aal1');
    insert into core.plataforma_admins (user_id, nivel) values (u1, 'maestro') on conflict (user_id) do update set nivel = 'maestro', activo = true;
    -- 1. identidad real: administrador de plataforma sin aal2 es rechazado; con aal2 crea empresas
    perform pg_temp.f0_como(u1, s1b, 'aal1', 'authenticated');
    begin perform api.pla_empresa_crear('PRUEBA-F0-1', null, null, m2); fallos := array_append(fallos, 'plataforma sin aal2 pudo crear una empresa'); exception when others then if sqlerrm like 'CORE_MFA_REQUERIDA%' then n := n + 1; else fallos := array_append(fallos, ('plataforma sin aal2: error distinto: ' || sqlerrm)); end if; end;
    perform pg_temp.f0_como(u1, s1, 'aal2', 'authenticated');
    e1 := api.pla_empresa_crear('PRUEBA-F0-1', null, null, m2); e2 := api.pla_empresa_crear('PRUEBA-F0-2', null, null, m3); n := n + 1;
    execute 'reset role'; select id into i2 from core.invitaciones where empresa_id = e1 and email = m2; select id into i3 from core.invitaciones where empresa_id = e2 and email = m3;
    perform pg_temp.f0_como(u2, s2, 'aal1', 'authenticated'); perform api.invitacion_aceptar(i2);
    perform pg_temp.f0_como(u3, s3, 'aal1', 'authenticated'); perform api.invitacion_aceptar(i3); n := n + 1;
    -- 2. aislamiento multiempresa y permisos reales
    perform pg_temp.f0_como(u2, s2, 'aal1', 'authenticated');
    r := api.mi_contexto();
    if jsonb_array_length(r -> 'empresas') = 1 and (r -> 'empresas' -> 0 -> 'roles') ? 'core.propietario' and (r ->> 'plataforma')::boolean = false then n := n + 1; else fallos := array_append(fallos, 'mi_contexto no refleja una sola empresa propia'); end if;
    if (api.verificar_acceso(e1, 'core', 'miembros.gestionar') ->> 'permitido')::boolean then n := n + 1; else fallos := array_append(fallos, 'el propietario no tiene miembros.gestionar'); end if;
    if not (api.verificar_acceso(e2, 'core', 'empresa.ver') ->> 'permitido')::boolean and api.permisos(e2, 'core') = '{}'::text[] then n := n + 1; else fallos := array_append(fallos, 'una persona ve permisos en una empresa ajena'); end if;
    begin perform api.invitacion_crear(e2, 'x@ejemplo.com', '[]'::jsonb); fallos := array_append(fallos, 'una persona invitó a una empresa ajena'); exception when others then if sqlerrm like 'CORE_SIN_PERMISO%' or sqlerrm like 'CORE_SIN_ACCESO%' then n := n + 1; else fallos := array_append(fallos, ('invitar a empresa ajena: error distinto: ' || sqlerrm)); end if; end;
    begin perform api.pla_empresas_listar(); fallos := array_append(fallos, 'una persona normal usó la plataforma'); exception when others then if sqlerrm like 'CORE_PLATAFORMA_REQUERIDA%' then n := n + 1; else fallos := array_append(fallos, ('plataforma: error distinto: ' || sqlerrm)); end if; end;
    -- 3. superficie: authenticated no toca tablas ni funciones internas
    begin perform count(*) from core.empresas; fallos := array_append(fallos, 'authenticated leyó una tabla interna'); exception when insufficient_privilege then n := n + 1; end;
    begin perform core.ctx(); fallos := array_append(fallos, 'authenticated ejecutó una función interna'); exception when insufficient_privilege then n := n + 1; end;
    begin perform core_sys.aprov_tomar('core'); fallos := array_append(fallos, 'authenticated ejecutó core_sys'); exception when insufficient_privilege then n := n + 1; end;
    -- 4. anónimo y módulos
    perform pg_temp.f0_como(null, null, 'aal1', 'anon');
    begin perform api.mi_contexto(); fallos := array_append(fallos, 'anon ejecutó api'); exception when insufficient_privilege then n := n + 1; end;
    begin perform core_rls.empresas_con('core', 'empresa.ver'); fallos := array_append(fallos, 'anon ejecutó core_rls'); exception when insufficient_privilege then n := n + 1; end;
    perform pg_temp.f0_como(null, null, 'aal1', 'core_worker', 'operaciones');
    r := core_sys.verificar_acceso('operaciones', e1, u2, 'vista.dash');
    if not (r ->> 'permitido')::boolean and r ->> 'motivo' = 'modulo_no_vigente' then n := n + 1; else fallos := array_append(fallos, 'un módulo no activado para la empresa obtuvo acceso: ' || r::text); end if;
    begin perform api.mi_contexto(); fallos := array_append(fallos, 'un módulo ejecutó la API de personas'); exception when insufficient_privilege then n := n + 1; end;
    perform pg_temp.f0_como(null, null, 'aal1', 'core_worker', 'otro_modulo');
    begin perform core_sys.verificar_acceso('operaciones', e1, u2, 'vista.dash'); fallos := array_append(fallos, 'un módulo se hizo pasar por otro'); exception when others then if sqlerrm like 'CORE_MODULO_NO_AUTENTICADO%' then n := n + 1; else fallos := array_append(fallos, ('suplantación de módulo: error distinto: ' || sqlerrm)); end if; end;
    -- 5. revocación inmediata de sesión y JWT sin sesión
    execute 'reset role'; delete from auth.sessions where id = s2;
    perform pg_temp.f0_como(u2, s2, 'aal1', 'authenticated');
    begin perform api.mi_contexto(); fallos := array_append(fallos, 'una sesión revocada siguió activa'); exception when others then if sqlerrm like 'CORE_SESION_NO_VIVA%' then n := n + 1; else fallos := array_append(fallos, ('sesión revocada: error distinto: ' || sqlerrm)); end if; end;
    perform pg_temp.f0_como(u3, null, 'aal1', 'authenticated');
    begin perform api.mi_contexto(); fallos := array_append(fallos, 'un JWT sin sesión fue aceptado'); exception when others then if sqlerrm like 'CORE_SESION_NO_VIVA%' or sqlerrm like 'CORE_NO_AUTENTICADO%' then n := n + 1; else fallos := array_append(fallos, ('JWT sin sesión: error distinto: ' || sqlerrm)); end if; end;
    execute 'reset role';
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then fallos := array_append(fallos, ('error inesperado en la prueba funcional: ' || sqlerrm)); end if;
  end;
  if cardinality(fallos) > 0 then raise exception 'CORE fase 0 DESHECHA: la prueba funcional falló: %', array_to_string(fallos, '; '); end if;
  if n < 18 then raise exception 'CORE fase 0 DESHECHA: la prueba funcional solo comprobó % casos (se esperaban 18)', n; end if;
  insert into _core_f0 values ('humo_comprobaciones', n::text);
end $s$;
drop function pg_temp.f0_como(uuid, uuid, text, text, text);

-- Disparador de perfiles (al final para retener el bloqueo de auth.users el menor tiempo; ShareRowExclusive: no bloquea lecturas) y alta de perfiles de las personas que ya existían.
do $t$ begin
  if not exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'core_perfil_nuevo' and not tgisinternal) then
    create trigger core_perfil_nuevo after insert on auth.users for each row execute function core.perfil_nuevo();
  end if;
end $t$;
insert into core.perfiles (user_id, nombre) select u.id, coalesce(u.raw_user_meta_data ->> 'nombre', split_part(u.email, '@', 1)) from auth.users u on conflict (user_id) do nothing;

create temp table _core_v on commit drop as
with
 esq as (select nspname, oid from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls')),
 fn as (select p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig from pg_proc p join esq n on n.oid = p.pronamespace where p.prokind = 'f'),
 rel as (select c.oid, c.relname, n.nspname, c.relkind, c.relrowsecurity, c.relacl from pg_class c join esq n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'S', 'f', 'p')),
 anon_o as (select oid from pg_roles where rolname = 'anon'), auth_o as (select oid from pg_roles where rolname = 'authenticated'),
 m as (select
   (select count(*) from esq) as esquemas,
   (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p') and not relrowsecurity) as malos_tablas_sin_rls,
   (select count(*) from rel r, lateral aclexplode(r.relacl) a where a.grantee in (0, (select oid from anon_o), (select oid from auth_o))) as malos_tablas_con_permisos_para_anon_authenticated_o_publico,
   (select count(*) from rel where nspname = 'api') as malos_objetos_de_datos_en_api,
   (select count(*) from fn where not prosecdef or proconfig is null or not exists (select 1 from unnest(proconfig) c where c like 'search_path=%')) as malos_funciones_sin_definer_o_search_path,
   (select count(*) from fn where has_function_privilege('anon', oid, 'execute')) as malos_funciones_ejecutables_por_anon_o_publico,
   (select count(*) from fn where nspname in ('core', 'core_sys') and has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_internas_ejecutables_por_authenticated,
   (select count(*) from fn where nspname in ('api', 'core_rls') and not has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_api_no_ejecutables_por_authenticated,
   (select count(*) from fn where nspname <> 'core_sys' and has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_ejecutables_por_modulos_fuera_de_core_sys,
   (select count(*) from fn where nspname = 'core_sys' and not has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_core_sys_no_ejecutables_por_modulos,
   (select count(*) from esq where has_schema_privilege('anon', nspname, 'usage')) as malos_esquemas_con_uso_para_anon_o_publico,
   (select count(*) from esq where nspname in ('core', 'core_sys') and has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_internos_con_uso_para_authenticated,
   (select count(*) from esq where nspname in ('api', 'core_rls') and not has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_api_sin_uso_para_authenticated,
   (select count(*) from esq where nspname <> 'core_sys' and has_schema_privilege('core_worker', nspname, 'usage')) as malos_esquemas_con_uso_para_modulos,
   exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'core_perfil_nuevo' and not tgisinternal) as trigger_de_perfiles
 )
select jsonb_pretty(jsonb_build_object(
  'ok', (m.esquemas = 4 and m.trigger_de_perfiles and m.malos_tablas_sin_rls + m.malos_tablas_con_permisos_para_anon_authenticated_o_publico + m.malos_objetos_de_datos_en_api + m.malos_funciones_sin_definer_o_search_path + m.malos_funciones_ejecutables_por_anon_o_publico
          + m.malos_funciones_internas_ejecutables_por_authenticated + m.malos_funciones_api_no_ejecutables_por_authenticated + m.malos_funciones_ejecutables_por_modulos_fuera_de_core_sys + m.malos_funciones_core_sys_no_ejecutables_por_modulos
          + m.malos_esquemas_con_uso_para_anon_o_publico + m.malos_esquemas_internos_con_uso_para_authenticated + m.malos_esquemas_api_sin_uso_para_authenticated + m.malos_esquemas_con_uso_para_modulos = 0),
  'comprobaciones', to_jsonb(m),
  'funciones_por_esquema', (select jsonb_object_agg(nspname, n) from (select nspname, count(*) n from fn group by nspname) x),
  'tablas_core', (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p')),
  'huella_estructura_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q),
  'estado_de_datos_de_core', jsonb_build_object('empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias), 'empresa_modulos', (select count(*) from core.empresa_modulos), 'plataforma_admins', (select count(*) from core.plataforma_admins), 'integraciones', (select count(*) from core.integraciones), 'perfiles', (select count(*) from core.perfiles), 'modulos_en_catalogo', (select jsonb_agg(codigo order by codigo) from core.modulos))
)) as core_verificar_fase0 from m;
do $v$ declare r jsonb; h text; nuevo boolean;
begin
  select core_verificar_fase0::jsonb into r from _core_v;
  if (r ->> 'ok') is distinct from 'true' then raise exception 'CORE fase 0 DESHECHA: la verificación de seguridad falló: %', r -> 'comprobaciones'; end if;
  select valor into h from _core_f0 where clave = 'huella_public';
  if h is distinct from (r ->> 'huella_estructura_public') then raise exception 'CORE fase 0 DESHECHA: cambió el esquema public de NEXA (tablas, columnas, políticas, funciones, permisos o disparadores)'; end if;
  select valor::boolean into nuevo from _core_f0 where clave = 'nuevo';
  if nuevo then
    if (select count(*) from core.empresas) + (select count(*) from core.membresias) + (select count(*) from core.empresa_modulos) + (select count(*) from core.plataforma_admins) + (select count(*) from core.integraciones) + (select count(*) from core.invitaciones) <> 0 then
      raise exception 'CORE fase 0 DESHECHA: una instalación nueva no debe tener empresas, membresías, módulos activados, administradores ni invitaciones'; end if;
    if (select count(*) from core.perfiles) <> (select count(*) from auth.users) then raise exception 'CORE fase 0 DESHECHA: los perfiles de CORE no coinciden con las personas de Auth'; end if;
    if (select array_agg(codigo order by codigo) from core.modulos) is distinct from array['core', 'operaciones'] then raise exception 'CORE fase 0 DESHECHA: el catálogo de módulos debe tener solo core y operaciones'; end if;
    if (select count(*) from core.roles where modulo = 'operaciones' and empresa_id is null) <> 8 then raise exception 'CORE fase 0 DESHECHA: faltan los 8 roles de fábrica de Operaciones'; end if;
  end if;
end $v$;

commit;

with
 esq as (select nspname, oid from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls')),
 fn as (select p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig from pg_proc p join esq n on n.oid = p.pronamespace where p.prokind = 'f'),
 rel as (select c.oid, c.relname, n.nspname, c.relkind, c.relrowsecurity, c.relacl from pg_class c join esq n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'S', 'f', 'p')),
 anon_o as (select oid from pg_roles where rolname = 'anon'), auth_o as (select oid from pg_roles where rolname = 'authenticated'),
 m as (select
   (select count(*) from esq) as esquemas,
   (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p') and not relrowsecurity) as malos_tablas_sin_rls,
   (select count(*) from rel r, lateral aclexplode(r.relacl) a where a.grantee in (0, (select oid from anon_o), (select oid from auth_o))) as malos_tablas_con_permisos_para_anon_authenticated_o_publico,
   (select count(*) from rel where nspname = 'api') as malos_objetos_de_datos_en_api,
   (select count(*) from fn where not prosecdef or proconfig is null or not exists (select 1 from unnest(proconfig) c where c like 'search_path=%')) as malos_funciones_sin_definer_o_search_path,
   (select count(*) from fn where has_function_privilege('anon', oid, 'execute')) as malos_funciones_ejecutables_por_anon_o_publico,
   (select count(*) from fn where nspname in ('core', 'core_sys') and has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_internas_ejecutables_por_authenticated,
   (select count(*) from fn where nspname in ('api', 'core_rls') and not has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_api_no_ejecutables_por_authenticated,
   (select count(*) from fn where nspname <> 'core_sys' and has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_ejecutables_por_modulos_fuera_de_core_sys,
   (select count(*) from fn where nspname = 'core_sys' and not has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_core_sys_no_ejecutables_por_modulos,
   (select count(*) from esq where has_schema_privilege('anon', nspname, 'usage')) as malos_esquemas_con_uso_para_anon_o_publico,
   (select count(*) from esq where nspname in ('core', 'core_sys') and has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_internos_con_uso_para_authenticated,
   (select count(*) from esq where nspname in ('api', 'core_rls') and not has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_api_sin_uso_para_authenticated,
   (select count(*) from esq where nspname <> 'core_sys' and has_schema_privilege('core_worker', nspname, 'usage')) as malos_esquemas_con_uso_para_modulos,
   exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'core_perfil_nuevo' and not tgisinternal) as trigger_de_perfiles
 )
select jsonb_pretty(jsonb_build_object(
  'ok', (m.esquemas = 4 and m.trigger_de_perfiles and m.malos_tablas_sin_rls + m.malos_tablas_con_permisos_para_anon_authenticated_o_publico + m.malos_objetos_de_datos_en_api + m.malos_funciones_sin_definer_o_search_path + m.malos_funciones_ejecutables_por_anon_o_publico
          + m.malos_funciones_internas_ejecutables_por_authenticated + m.malos_funciones_api_no_ejecutables_por_authenticated + m.malos_funciones_ejecutables_por_modulos_fuera_de_core_sys + m.malos_funciones_core_sys_no_ejecutables_por_modulos
          + m.malos_esquemas_con_uso_para_anon_o_publico + m.malos_esquemas_internos_con_uso_para_authenticated + m.malos_esquemas_api_sin_uso_para_authenticated + m.malos_esquemas_con_uso_para_modulos = 0),
  'comprobaciones', to_jsonb(m),
  'funciones_por_esquema', (select jsonb_object_agg(nspname, n) from (select nspname, count(*) n from fn group by nspname) x),
  'tablas_core', (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p')),
  'huella_estructura_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q),
  'estado_de_datos_de_core', jsonb_build_object('empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias), 'empresa_modulos', (select count(*) from core.empresa_modulos), 'plataforma_admins', (select count(*) from core.plataforma_admins), 'integraciones', (select count(*) from core.integraciones), 'perfiles', (select count(*) from core.perfiles), 'modulos_en_catalogo', (select jsonb_agg(codigo order by codigo) from core.modulos))
)) as core_verificar_fase0 from m;
