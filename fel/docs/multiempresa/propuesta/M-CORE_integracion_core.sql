-- M-CORE · FEL como MÓDULO REMOTO de NEXA CORE (código de módulo `fel`) — PROPUESTA (fuera de supabase/migrations; NO se aplica sin autorización).
-- Estado: probada SOLO en PGlite/PostgreSQL local (tests/core_*_test.ts). Aditiva: tablas nuevas y funciones nuevas; no modifica ninguna tabla, política ni función existente.
-- Reversión: M-CORE_reversion.sql (retira solo lo creado aquí; conserva empresas, miembros y documentos que ya existan).
--
-- Qué añade (todo con prefijo `core_` / `fel_core_` / `fel_sys_core_`):
--   · core_empresas   empresa de CORE (identificador de CORE = referencia externa) ↔ empresa de FEL, con su cuenta de bolsón SIMULADA.
--   · core_vinculos   persona de CORE ↔ persona de FEL (por empresa). Sin vínculo no hay acceso.
--   · core_sesiones   sesión de FEL ligada a una concesión de CORE (solo el SHA-256 del identificador de la cookie, como demo_sesiones).
--   · fel_core_*      funciones de la SESIÓN (las usa el proceso de cara al usuario: abrir, leer, cerrar sesión; vínculo).
--   · fel_sys_core_*  funciones del SISTEMA (las usa el trabajador de aprovisionamiento con la credencial nexa_sys: crear empresa, bolsón, revocar).
-- Invariantes: los permisos de CORE se traducen FUERA de la base (lista cerrada, src/core_modulo.ts); aquí solo se aceptan permisos del catálogo de FEL y NUNCA los de gobierno
-- (usuarios.gestionar, conciliacion.aprobar, agentes.administrar): esos no se conceden por CORE. La emisión real queda deshabilitada (emision_real_habilitada = false; bolsón en «simulado»).
-- El miembro de FEL de una persona de CORE está ACTIVO solo mientras exista al menos una sesión ligada a una concesión vigente (invariante que mantienen abrir/cerrar/limpiar).
begin;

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
  fel_user_id        uuid not null unique references auth.users (id),
  usuario            text not null unique check (usuario ~ '^core_[0-9a-f]{12}$'),   -- clave de la cuenta de FEL (prefijo reservado: solo se entra por pase de CORE)
  creado_en          timestamptz not null default now(),
  primary key (core_empresa_id, core_user_id)
);
create table public.core_sesiones (
  token_hash         text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  core_empresa_id    uuid not null,
  core_user_id       uuid not null,
  concesion          uuid not null,
  permisos           text[] not null,                                               -- permisos de FEL ya traducidos (trazabilidad; la autoridad es la membresía)
  creada_en          timestamptz not null default now(),
  verificada_en      timestamptz not null default now(),
  foreign key (core_empresa_id, core_user_id) references public.core_vinculos (core_empresa_id, core_user_id)
);
create index core_sesiones_vinculo_idx on public.core_sesiones (core_empresa_id, core_user_id);
create index core_sesiones_verificada_idx on public.core_sesiones (verificada_en);

alter table public.core_empresas enable row level security;
alter table public.core_vinculos enable row level security;
alter table public.core_sesiones enable row level security;
revoke all on public.core_empresas, public.core_vinculos, public.core_sesiones from public, anon, authenticated, service_role;   -- sin políticas ni privilegios: solo las funciones de abajo (DEFINER) las tocan

-- ============================================================ utilidades internas (sin privilegios para nadie)
create or replace function public.fel__core_auditar(p_empresa uuid, p_accion text, p_entidad text, p_id text, p_datos jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin perform public.fel_auditar(p_empresa, null, p_accion, p_entidad, p_id, coalesce(p_datos, '{}'::jsonb), 'core'); end $$;

-- Sincroniza la membresía de FEL de una persona con los permisos YA traducidos: el rol más cercano (nunca «propietario») y la diferencia exacta en permisos_extra / permisos_revocados.
-- Resultado: los permisos efectivos de FEL son EXACTAMENTE los traducidos. Conjunto vacío = sin acceso (se rechaza).
create or replace function public.fel__core_miembro_sincronizar(p_empresa uuid, p_user uuid, p_permisos text[], p_activo boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare v_p text[]; v_rol text; v_rp text[];
begin
  select coalesce(array_agg(distinct c.codigo order by c.codigo), '{}') into v_p from public.permisos_catalogo c
   where c.codigo = any (coalesce(p_permisos, '{}')) and c.codigo not in ('usuarios.gestionar', 'conciliacion.aprobar', 'agentes.administrar');
  if coalesce(array_length(v_p, 1), 0) = 0 then raise exception 'FEL_NO_AUTORIZADO: sin permisos de FEL'; end if;
  select r.rol into v_rol from (values ('administrador', 1), ('emisor', 2), ('lector', 3)) r(rol, orden)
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

-- ============================================================ FUNCIONES DE SESIÓN (proceso de cara al usuario)
-- Vínculo de una persona de CORE en una empresa. Devuelve null si no existe. `hay_vinculos` permite la regla del PRIMER administrador.
create or replace function public.fel_core_vinculo(p_core_empresa uuid, p_core_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_e public.core_empresas; v_v public.core_vinculos;
begin
  select * into v_e from public.core_empresas where core_empresa_id = p_core_empresa;
  if not found then return jsonb_build_object('empresa', false); end if;
  select * into v_v from public.core_vinculos where core_empresa_id = p_core_empresa and core_user_id = p_core_user;
  return jsonb_build_object('empresa', true, 'estado', v_e.estado, 'empresa_id', v_e.empresa_id,
    'hay_vinculos', exists (select 1 from public.core_vinculos where core_empresa_id = p_core_empresa),
    'vinculo', case when v_v.fel_user_id is not null then jsonb_build_object('fel_user_id', v_v.fel_user_id, 'usuario', v_v.usuario) end);
end $$;

-- Crea el vínculo (idempotente) y la cuenta de FEL SIN contraseña utilizable (sal y hash aleatorios que nadie conoce). El usuario de Auth (fel_user) lo creó ANTES quien llama (API de administración de Auth en hospedado).
create or replace function public.fel_core_vincular(p_core_empresa uuid, p_core_user uuid, p_fel_user uuid, p_nombre text, p_origen text default 'pase', p_solo_primero boolean default false, p_permisos text[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_e public.core_empresas; v_u text; v_nombre text := left(btrim(coalesce(p_nombre, '')), 80);
begin
  select * into v_e from public.core_empresas where core_empresa_id = p_core_empresa for update;
  if not found then raise exception 'FEL_NO_ENCONTRADO: empresa no aprovisionada'; end if;
  if v_e.estado <> 'activa' then raise exception 'FEL_NO_AUTORIZADO: empresa suspendida'; end if;
  if length(v_nombre) < 3 then v_nombre := 'Persona de CORE'; end if;
  select usuario into v_u from public.core_vinculos where core_empresa_id = p_core_empresa and core_user_id = p_core_user;
  if found then return jsonb_build_object('usuario', v_u, 'creado', false); end if;
  if p_solo_primero and exists (select 1 from public.core_vinculos where core_empresa_id = p_core_empresa) then raise exception 'FEL_NO_AUTORIZADO: la empresa ya tiene personas vinculadas'; end if;   -- regla del primer administrador, atómica (la fila de la empresa está bloqueada)
  v_u := 'core_' || substr(replace(p_fel_user::text, '-', ''), 1, 12);
  insert into public.perfiles (user_id, nombre) values (p_fel_user, v_nombre) on conflict (user_id) do nothing;
  insert into public.demo_credenciales (usuario, user_id, nombre, descripcion, empresa_id, sal, hash)
  values (v_u, p_fel_user, v_nombre, 'Persona de NEXA CORE (acceso solo por pase de módulo)', v_e.empresa_id,
          substr(replace(gen_random_uuid()::text, '-', ''), 1, 32), encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'))
  on conflict (usuario) do nothing;
  insert into public.core_vinculos (core_empresa_id, core_user_id, fel_user_id, usuario) values (p_core_empresa, p_core_user, p_fel_user, v_u);
  if p_permisos is not null then perform public.fel__core_miembro_sincronizar(v_e.empresa_id, p_fel_user, p_permisos, false); end if;   -- rol inicial ya definido, pero INACTIVO: solo se activa con una sesión ligada a una concesión vigente
  perform public.fel__core_auditar(v_e.empresa_id, 'core.persona_vinculada', 'core_vinculo', p_core_user::text, jsonb_build_object('origen', p_origen, 'rol_inicial', p_permisos is not null));
  return jsonb_build_object('usuario', v_u, 'creado', true);
end $$;

-- Abre la sesión ligada a la concesión: activa la membresía con los permisos traducidos y registra el SHA-256 de la cookie. Un solo uso por token.
create or replace function public.fel_core_sesion_abrir(p_token_hash text, p_core_empresa uuid, p_core_user uuid, p_concesion uuid, p_permisos text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_e public.core_empresas; v_v public.core_vinculos; v_rol text;
begin
  select * into v_e from public.core_empresas where core_empresa_id = p_core_empresa for update;
  if not found or v_e.estado <> 'activa' then raise exception 'FEL_NO_AUTORIZADO: empresa no disponible'; end if;
  select * into v_v from public.core_vinculos where core_empresa_id = p_core_empresa and core_user_id = p_core_user;
  if not found then raise exception 'FEL_NO_AUTORIZADO: persona sin vínculo'; end if;
  v_rol := public.fel__core_miembro_sincronizar(v_e.empresa_id, v_v.fel_user_id, p_permisos, true);
  insert into public.core_sesiones (token_hash, core_empresa_id, core_user_id, concesion, permisos) values (p_token_hash, p_core_empresa, p_core_user, p_concesion, p_permisos);
  perform public.fel__core_auditar(v_e.empresa_id, 'core.sesion_abierta', 'core_sesion', left(p_token_hash, 12), jsonb_build_object('rol', v_rol));
  return jsonb_build_object('usuario', v_v.usuario, 'rol', v_rol, 'empresa_id', v_e.empresa_id);
end $$;

create or replace function public.fel_core_sesion_leer(p_token_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select (select jsonb_build_object('core_empresa', s.core_empresa_id, 'core_user', s.core_user_id, 'concesion', s.concesion, 'permisos', to_jsonb(s.permisos),
                                    'verificada_en_ms', (extract(epoch from s.verificada_en) * 1000)::bigint, 'ahora_ms', (extract(epoch from clock_timestamp()) * 1000)::bigint)
            from public.core_sesiones s where s.token_hash = p_token_hash)
$$;

create or replace function public.fel_core_sesion_tocar(p_token_hash text) returns void
language sql security definer set search_path = '' as $$
  update public.core_sesiones set verificada_en = now() where token_hash = p_token_hash
$$;

-- Cierra UNA sesión (revocación, vencimiento o salida) y borra la sesión de FEL. Si la persona se queda sin sesiones ligadas, su membresía se DESACTIVA (el acceso se corta también en la base).
create or replace function public.fel_core_sesion_cerrar(p_token_hash text, p_motivo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_s public.core_sesiones; v_e public.core_empresas; v_v public.core_vinculos; v_quedan integer;
begin
  select * into v_s from public.core_sesiones where token_hash = p_token_hash for update;
  if not found then delete from public.demo_sesiones where token_hash = p_token_hash; return jsonb_build_object('cerrada', false); end if;
  delete from public.core_sesiones where token_hash = p_token_hash;
  delete from public.demo_sesiones where token_hash = p_token_hash;
  select * into v_e from public.core_empresas where core_empresa_id = v_s.core_empresa_id;
  select * into v_v from public.core_vinculos where core_empresa_id = v_s.core_empresa_id and core_user_id = v_s.core_user_id;
  select count(*) into v_quedan from public.core_sesiones where core_empresa_id = v_s.core_empresa_id and core_user_id = v_s.core_user_id;
  if v_quedan = 0 then update public.miembros set activo = false where empresa_id = v_e.empresa_id and user_id = v_v.fel_user_id and activo; end if;
  perform public.fel__core_auditar(v_e.empresa_id, 'core.sesion_cerrada', 'core_sesion', left(p_token_hash, 12), jsonb_build_object('motivo', left(coalesce(p_motivo, ''), 60), 'membresia_activa', v_quedan > 0));
  return jsonb_build_object('cerrada', true, 'membresia_activa', v_quedan > 0);
end $$;

-- ============================================================ FUNCIONES DEL SISTEMA (trabajador; nexa_sys)
-- Aprovisiona (idempotente) la empresa de CORE: empresa de FEL con el MISMO identificador, cuenta de bolsón SIMULADA, canal simulado y, opcionalmente, el administrador inicial (persona de Auth ya creada por quien llama).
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
    v_admin := public.fel_core_vincular(p_core_empresa, (p_admin ->> 'core_user')::uuid, (p_admin ->> 'fel_user')::uuid, p_admin ->> 'nombre', 'aprovisionamiento', false, case when jsonb_typeof(p_admin -> 'permisos') = 'array' then array(select jsonb_array_elements_text(p_admin -> 'permisos')) end);
  end if;
  perform public.fel__core_auditar(v_emp, case when v_creada then 'core.empresa_aprovisionada' else 'core.aprovisionamiento_repetido' end, 'core_empresa', p_core_empresa::text, jsonb_build_object('aprovisionamiento', p_aprov, 'emision_real_habilitada', false));
  return jsonb_build_object('empresa_id', v_emp, 'bolson_cuenta_id', v_cuenta, 'creada', v_creada, 'admin', v_admin);
end $$;

-- Suspende o reanuda la empresa en FEL (desactivar/suspender del módulo en CORE): cierra todas sus sesiones ligadas y desactiva sus membresías. Idempotente.
create or replace function public.fel_sys_core_empresa_estado(p_core_empresa uuid, p_estado text, p_aprov uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ce public.core_empresas; n integer := 0;
begin
  if p_estado not in ('activa', 'suspendida') then raise exception 'FEL_REGLA: estado no válido'; end if;
  select * into v_ce from public.core_empresas where core_empresa_id = p_core_empresa for update;
  if not found then return jsonb_build_object('existe', false); end if;
  if p_estado = 'suspendida' then
    select count(*) into n from public.core_sesiones where core_empresa_id = p_core_empresa;
    delete from public.demo_sesiones where token_hash in (select token_hash from public.core_sesiones where core_empresa_id = p_core_empresa);
    delete from public.core_sesiones where core_empresa_id = p_core_empresa;
    update public.miembros set activo = false where empresa_id = v_ce.empresa_id and user_id in (select fel_user_id from public.core_vinculos where core_empresa_id = p_core_empresa) and activo;
    update public.empresas set estado = 'suspendida' where id = v_ce.empresa_id and estado = 'habilitada';
  else
    update public.empresas set estado = 'habilitada' where id = v_ce.empresa_id and estado = 'suspendida';
  end if;
  update public.core_empresas set estado = p_estado, aprovisionamiento_id = coalesce(p_aprov, aprovisionamiento_id), actualizada_en = now() where core_empresa_id = p_core_empresa;
  perform public.fel__core_auditar(v_ce.empresa_id, 'core.empresa_' || p_estado, 'core_empresa', p_core_empresa::text, jsonb_build_object('sesiones_cerradas', n));
  return jsonb_build_object('existe', true, 'sesiones_cerradas', n);
end $$;

-- Sesiones ligadas que toca verificar con CORE (las más antiguas primero; sin consultas redundantes: solo las de más de p_antiguedad_s segundos).
create or replace function public.fel_sys_core_sesiones_pendientes(p_antiguedad_s integer, p_limite integer default 50) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('token_hash', t.token_hash, 'concesion', t.concesion, 'permisos', to_jsonb(t.permisos)) order by t.verificada_en), '[]'::jsonb)
    from (select token_hash, concesion, permisos, verificada_en from public.core_sesiones where verificada_en < now() - make_interval(secs => greatest(p_antiguedad_s, 0)) order by verificada_en limit least(greatest(p_limite, 1), 200)) t
$$;

-- Cierra sesiones ligadas cuya sesión de FEL ya no existe (vencida o cerrada) y desactiva membresías sin sesión viva. Devuelve cuántas.
create or replace function public.fel_sys_core_limpiar() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer := 0; r record;
begin
  for r in select s.token_hash from public.core_sesiones s where not exists (select 1 from public.demo_sesiones d where d.token_hash = s.token_hash) loop
    perform public.fel_core_sesion_cerrar(r.token_hash, 'sesion_local_terminada'); n := n + 1;
  end loop;
  update public.miembros m set activo = false
   where m.activo and exists (select 1 from public.core_vinculos v where v.fel_user_id = m.user_id and v.core_empresa_id = (select c.core_empresa_id from public.core_empresas c where c.empresa_id = m.empresa_id))
     and not exists (select 1 from public.core_sesiones s join public.core_vinculos v on v.core_empresa_id = s.core_empresa_id and v.core_user_id = s.core_user_id where v.fel_user_id = m.user_id);
  return n;
end $$;

create or replace function public.fel_sys_core_auditar(p_core_empresa uuid, p_accion text, p_datos jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_emp uuid;
begin
  select empresa_id into v_emp from public.core_empresas where core_empresa_id = p_core_empresa;
  perform public.fel__core_auditar(v_emp, left(p_accion, 60), 'core_empresa', p_core_empresa::text, p_datos);
end $$;

-- ============================================================ privilegios: nadie (public/anon/authenticated); las de sesión → service_role y nexa_app; las del sistema (y cerrar/tocar sesión, que usa el verificador del trabajador) → service_role y nexa_sys
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fel_core_%' or p.proname like 'fel_sys_core_%' or p.proname in ('fel__core_auditar', 'fel__core_miembro_sincronizar')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname like 'fel_core_%' or f.proname like 'fel_sys_core_%' then execute format('grant execute on function %s to service_role', f.sig); end if;
    if f.proname like 'fel_core_%' and exists (select 1 from pg_roles where rolname = 'nexa_app') then execute format('grant execute on function %s to nexa_app', f.sig); end if;
    if (f.proname like 'fel_sys_core_%' or f.proname like 'fel_core_sesion_%') and exists (select 1 from pg_roles where rolname = 'nexa_sys') then execute format('grant execute on function %s to nexa_sys', f.sig); end if;
  end loop;
end $$;

comment on table public.core_empresas is 'M-CORE: empresa de NEXA CORE (referencia externa) ↔ empresa de FEL. Sin credenciales.';
comment on table public.core_vinculos is 'M-CORE: persona de CORE ↔ persona de FEL. Sin vínculo no hay acceso.';
comment on table public.core_sesiones is 'M-CORE: sesión de FEL ligada a una concesión de CORE (solo SHA-256 del token).';
commit;
