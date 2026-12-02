-- NEXA HOTEL · H00–H05 (esquema «hot»: habitaciones, estructura física, reservas, estadías, caja, tarifas y reportes). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Módulo LOCAL de NEXA CORE: no toca public (Planes de Acción) ni FEL; solo crea el esquema hot. Nadie ve datos hasta que el administrador maestro registre el manifiesto y active Hotel para una empresa.
-- Una transacción; lock_timeout 5 s; si cualquier comprobación falla (CORE ausente, verificación de CORE, cambio en public, tabla sin RLS, permiso de anon), todo se deshace.
-- Reversión: hotel/migraciones/H05_reversion.sql … H01_reversion.sql (respaldan antes de retirar). La Data API necesita además exponer el esquema «hot» (paso manual en el Dashboard).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q);
do $g$ begin
  if to_regclass('core.parametros') is null or to_regprocedure('core_rls.puede(uuid,text,text)') is null or to_regprocedure('core_rls.empresas_con(text,text)') is null then raise exception 'Detenido: NEXA CORE no está instalado'; end if;
end $g$;
-- ====== H00_esquema_base ======
-- NEXA HOTEL · H00 · esquema base del módulo LOCAL de Hotel sobre NEXA CORE (mismo proyecto de Supabase, esquema propio «hot»).
-- No duplica nada de CORE: personas, empresas, roles y permisos vienen de CORE; las políticas RLS usan core_rls (identidad y permisos reales por empresa y módulo).
-- Reglas: empresa_id en toda tabla; RLS con (select core_rls.empresas_con(...)) (una evaluación por consulta); permisos explícitos (sin exposición automática); aprovisionamiento idempotente; sin Base64 en tablas listadas; sincronización incremental por actualizado_en.
create schema if not exists hot;
revoke all on schema hot from public, anon; grant usage on schema hot to authenticated;

create table if not exists hot.config (empresa_id uuid primary key, datos jsonb not null default '{"hora_checkin":"15:00","hora_checkout":"12:00","moneda":"GTQ"}'::jsonb, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now());
alter table hot.config enable row level security;
drop policy if exists config_sel on hot.config; drop policy if exists config_upd on hot.config;
create policy config_sel on hot.config for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]));
create policy config_upd on hot.config for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'habitaciones.gestionar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));

create table if not exists hot.habitaciones (
  id bigint generated always as identity primary key, empresa_id uuid not null, codigo text not null check (length(btrim(codigo)) between 1 and 20), tipo text not null default 'estandar', capacidad int not null default 2 check (capacidad between 1 and 20),
  estado text not null default 'disponible' check (estado in ('disponible', 'ocupada', 'limpieza', 'mantenimiento', 'fuera_de_servicio')), notas text,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, codigo)
);
create index if not exists habitaciones_empresa_idx on hot.habitaciones (empresa_id, actualizado_en desc);
create or replace function hot.tocar_actualizado() returns trigger language plpgsql set search_path = '' as $$ begin new.actualizado_en := now(); return new; end $$;
create or replace function hot.proteger_habitacion() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.codigo is distinct from old.codigo or new.tipo is distinct from old.tipo or new.capacidad is distinct from old.capacidad) and not core_rls.puede(old.empresa_id, 'hotel', 'habitaciones.gestionar') then
    raise exception 'HOTEL_SIN_PERMISO: solo quien gestiona habitaciones cambia código, tipo o capacidad (recepción y limpieza solo cambian el estado)' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists habitaciones_proteger on hot.habitaciones; create trigger habitaciones_proteger before update on hot.habitaciones for each row execute function hot.proteger_habitacion();
drop trigger if exists habitaciones_tocar on hot.habitaciones; create trigger habitaciones_tocar before update on hot.habitaciones for each row execute function hot.tocar_actualizado();
alter table hot.habitaciones enable row level security;
drop policy if exists hab_sel on hot.habitaciones; drop policy if exists hab_ins on hot.habitaciones; drop policy if exists hab_upd on hot.habitaciones; drop policy if exists hab_est on hot.habitaciones;
create policy hab_sel on hot.habitaciones for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'limpieza.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]));
create policy hab_ins on hot.habitaciones for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
create policy hab_upd on hot.habitaciones for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'habitaciones.gestionar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
-- recepción y limpieza solo cambian el ESTADO de la habitación (columna), según su permiso operativo
create policy hab_est on hot.habitaciones for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'limpieza.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'limpieza.operar') or core_rls.puede(empresa_id, 'hotel', 'checkin.operar'));
revoke all on all tables in schema hot from public, anon, authenticated;
grant select on hot.config to authenticated; grant update (datos, actualizado_en) on hot.config to authenticated;
grant select, insert on hot.habitaciones to authenticated; grant update (codigo, tipo, capacidad, estado, notas, actualizado_en) on hot.habitaciones to authenticated;

-- Aprovisionamiento por empresa: lo llama CORE al activar el módulo; idempotente; no toca datos existentes.
create or replace function hot.provisionar_empresa(p_empresa uuid) returns void language sql as $$ insert into hot.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing $$;
revoke all on function hot.provisionar_empresa(uuid), hot.tocar_actualizado(), hot.proteger_habitacion() from public, anon, authenticated;
-- ====== H01_estructura_fisica ======
-- NEXA HOTEL · H01 · estructura física: empresa → hotel → módulo físico → nivel → habitación, y tipos de habitación con capacidad y precio base.
-- Aditiva e idempotente sobre H00. No borra datos: las habitaciones existentes quedan con hotel_id nulo hasta que el administrador las asigne.
-- Permisos: ver = reservas.ver, checkin.operar o limpieza.operar; crear y modificar = habitaciones.gestionar (sin borrado: se desactiva con «activo»).

create table if not exists hot.hoteles (
  id bigint generated always as identity primary key, empresa_id uuid not null,
  nombre text not null check (length(btrim(nombre)) between 1 and 120), direccion text check (direccion is null or length(direccion) <= 300),
  activo boolean not null default true, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, nombre), unique (empresa_id, id)
);
create table if not exists hot.modulos (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  nombre text not null check (length(btrim(nombre)) between 1 and 80), niveles int not null default 1 check (niveles between 1 and 200), orden int not null default 0,
  activo boolean not null default true, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (hotel_id, nombre), unique (empresa_id, id),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
create table if not exists hot.tipos_habitacion (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  codigo text not null check (codigo ~ '^[a-z0-9_]{1,30}$'), nombre text not null check (length(btrim(nombre)) between 1 and 60),
  capacidad int not null default 2 check (capacidad between 1 and 20), precio_base numeric(12,2) not null default 0 check (precio_base >= 0),
  activo boolean not null default true, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (hotel_id, codigo), unique (empresa_id, id),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
-- las claves compuestas (empresa_id, id) impiden por construcción enlazar filas de otra empresa
alter table hot.habitaciones add column if not exists hotel_id bigint, add column if not exists modulo_id bigint, add column if not exists nivel int, add column if not exists tipo_id bigint, add column if not exists activo boolean not null default true;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'habitaciones_hotel_fk') then alter table hot.habitaciones add constraint habitaciones_hotel_fk foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id); end if;
  if not exists (select 1 from pg_constraint where conname = 'habitaciones_modulo_fk') then alter table hot.habitaciones add constraint habitaciones_modulo_fk foreign key (empresa_id, modulo_id) references hot.modulos (empresa_id, id); end if;
  if not exists (select 1 from pg_constraint where conname = 'habitaciones_tipo_fk') then alter table hot.habitaciones add constraint habitaciones_tipo_fk foreign key (empresa_id, tipo_id) references hot.tipos_habitacion (empresa_id, id); end if;
  if not exists (select 1 from pg_constraint where conname = 'habitaciones_nivel_ck') then alter table hot.habitaciones add constraint habitaciones_nivel_ck check (nivel is null or nivel between -5 and 200); end if;
  if not exists (select 1 from pg_constraint where conname = 'habitaciones_unidad_ck') then alter table hot.habitaciones add constraint habitaciones_unidad_ck unique (empresa_id, id); end if;
  -- el código pasa a ser único por hotel (dos hoteles de la misma empresa pueden tener su «101»); las habitaciones sin hotel siguen únicas por empresa
  if exists (select 1 from pg_constraint where conname = 'habitaciones_empresa_id_codigo_key') then alter table hot.habitaciones drop constraint habitaciones_empresa_id_codigo_key; end if;
end $$;
create unique index if not exists habitaciones_codigo_hotel_uq on hot.habitaciones (empresa_id, coalesce(hotel_id, 0), codigo);
create index if not exists hoteles_empresa_idx on hot.hoteles (empresa_id, actualizado_en desc);
create index if not exists modulos_empresa_idx on hot.modulos (empresa_id, actualizado_en desc);
create index if not exists tipos_empresa_idx on hot.tipos_habitacion (empresa_id, actualizado_en desc);
create index if not exists habitaciones_hotel_idx on hot.habitaciones (hotel_id, modulo_id, nivel);

-- coherencia: el módulo y el tipo deben ser del mismo hotel que la habitación; el nivel no supera los niveles del módulo
create or replace function hot.validar_habitacion() returns trigger language plpgsql set search_path = '' as $$
declare m record; t_hotel bigint;
begin
  if new.modulo_id is not null then
    select hotel_id, niveles into m from hot.modulos where id = new.modulo_id and empresa_id = new.empresa_id;
    if m.hotel_id is distinct from new.hotel_id then raise exception 'HOTEL_JERARQUIA: el módulo no pertenece al hotel de la habitación' using errcode = '23514'; end if;
    if new.nivel is not null and new.nivel > m.niveles then raise exception 'HOTEL_JERARQUIA: el módulo solo tiene % niveles', m.niveles using errcode = '23514'; end if;
  end if;
  if new.tipo_id is not null then
    select hotel_id into t_hotel from hot.tipos_habitacion where id = new.tipo_id and empresa_id = new.empresa_id;
    if t_hotel is distinct from new.hotel_id then raise exception 'HOTEL_JERARQUIA: el tipo de habitación no pertenece al hotel' using errcode = '23514'; end if;
  end if;
  return new;
end $$;
drop trigger if exists habitaciones_validar on hot.habitaciones; create trigger habitaciones_validar before insert or update on hot.habitaciones for each row execute function hot.validar_habitacion();

-- H00 ampliada: recepción y limpieza siguen cambiando solo el estado; la ubicación y el tipo son de quien gestiona habitaciones
create or replace function hot.proteger_habitacion() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.codigo is distinct from old.codigo or new.tipo is distinct from old.tipo or new.capacidad is distinct from old.capacidad
      or new.hotel_id is distinct from old.hotel_id or new.modulo_id is distinct from old.modulo_id or new.nivel is distinct from old.nivel
      or new.tipo_id is distinct from old.tipo_id or new.activo is distinct from old.activo) and not core_rls.puede(old.empresa_id, 'hotel', 'habitaciones.gestionar') then
    raise exception 'HOTEL_SIN_PERMISO: solo quien gestiona habitaciones cambia código, tipo, capacidad o ubicación (recepción y limpieza solo cambian el estado)' using errcode = '42501';
  end if;
  return new;
end $$;

do $$ declare t text; begin
  foreach t in array array['hoteles','modulos','tipos_habitacion'] loop
    execute format('drop trigger if exists %1$s_tocar on hot.%1$I; create trigger %1$s_tocar before update on hot.%1$I for each row execute function hot.tocar_actualizado()', t);
    execute format('alter table hot.%I enable row level security', t);
    execute format('drop policy if exists %1$s_sel on hot.%1$I; drop policy if exists %1$s_ins on hot.%1$I; drop policy if exists %1$s_upd on hot.%1$I', t);
    execute format($p$create policy %1$s_sel on hot.%1$I for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'limpieza.operar'))::uuid[]))$p$, t);
    execute format($p$create policy %1$s_ins on hot.%1$I for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'))$p$, t);
    execute format($p$create policy %1$s_upd on hot.%1$I for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'habitaciones.gestionar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'))$p$, t);
    execute format('revoke all on hot.%I from public, anon, authenticated', t);
    execute format('grant select, insert on hot.%I to authenticated', t);
  end loop;
end $$;
grant update (nombre, direccion, activo, actualizado_en) on hot.hoteles to authenticated;
grant update (nombre, niveles, orden, activo, actualizado_en) on hot.modulos to authenticated;
grant update (nombre, capacidad, precio_base, activo, actualizado_en) on hot.tipos_habitacion to authenticated;
grant update (hotel_id, modulo_id, nivel, tipo_id, activo) on hot.habitaciones to authenticated;
revoke all on function hot.validar_habitacion() from public, anon, authenticated;
-- ====== H02_reservas ======
-- NEXA HOTEL · H02 · huéspedes y reservas por noches inclusivas (primera y última noche cuentan; la salida es la última noche + 1).
-- Dobles reservas imposibles en la base de datos: restricción de exclusión por habitación y rango de noches (btree_gist) mientras la reserva está activa.
-- Historial: no hay borrado; una reserva cancelada, no presentada o cerrada ya no cambia de fechas, habitación ni estado.
-- Permisos: ver = reservas.ver o checkin.operar; crear y modificar = reservas.gestionar; check-in, check-out y traslado (estado y habitación) = checkin.operar.
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

create table if not exists hot.huespedes (
  id bigint generated always as identity primary key, empresa_id uuid not null,
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  doc_tipo text check (doc_tipo in ('DPI', 'Pasaporte', 'Otro')), doc_num text check (doc_num is null or length(doc_num) <= 40),
  telefono text check (telefono is null or length(telefono) <= 40), correo text check (correo is null or (length(correo) <= 160 and correo like '%_@_%')),
  nit text check (nit is null or length(nit) <= 20), notas text check (notas is null or length(notas) <= 500),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, id)
);
create table if not exists hot.reservas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null, codigo text not null,
  huesped_id bigint not null, habitacion_id bigint not null,
  primera_noche date not null, ultima_noche date not null, adultos int not null default 1 check (adultos between 1 and 20), ninos int not null default 0 check (ninos between 0 and 20),
  estado text not null default 'confirmada' check (estado in ('tentativa', 'confirmada', 'en_casa', 'salida', 'cancelada', 'no_show')),
  total_hospedaje numeric(12,2) not null default 0 check (total_hospedaje >= 0), descuento numeric(12,2) not null default 0 check (descuento >= 0),
  origen text not null default 'directa' check (origen in ('directa', 'telefono', 'correo', 'mostrador')), notas text check (notas is null or length(notas) <= 500),
  motivo text check (motivo is null or length(motivo) <= 300), creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  check (ultima_noche >= primera_noche and ultima_noche - primera_noche < 366),
  unique (empresa_id, codigo), unique (empresa_id, id),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id),
  foreign key (empresa_id, huesped_id) references hot.huespedes (empresa_id, id),
  foreign key (empresa_id, habitacion_id) references hot.habitaciones (empresa_id, id)
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'reservas_sin_traslape') then
    alter table hot.reservas add constraint reservas_sin_traslape exclude using gist (habitacion_id with =, daterange(primera_noche, ultima_noche, '[]') with &&) where (estado in ('tentativa', 'confirmada', 'en_casa'));
  end if;
end $$;
create index if not exists huespedes_empresa_idx on hot.huespedes (empresa_id, actualizado_en desc);
create index if not exists huespedes_nombre_idx on hot.huespedes (empresa_id, lower(nombre));
create index if not exists reservas_empresa_idx on hot.reservas (empresa_id, actualizado_en desc);
create index if not exists reservas_hotel_fechas_idx on hot.reservas (hotel_id, primera_noche, ultima_noche);
create index if not exists reservas_huesped_idx on hot.reservas (huesped_id);

-- coherencia y reglas de negocio de la reserva
create or replace function hot.validar_reserva() returns trigger language plpgsql set search_path = '' as $$
declare h record; cap int;
begin
  if tg_op = 'INSERT' then new.codigo := coalesce(nullif(btrim(new.codigo), ''), 'R-' || lpad(new.id::text, 5, '0')); new.creado_por := auth.uid(); end if;
  if tg_op = 'INSERT' or new.habitacion_id is distinct from old.habitacion_id or new.adultos is distinct from old.adultos or new.ninos is distinct from old.ninos then
    select hb.hotel_id, hb.activo, coalesce(t.capacidad, hb.capacidad) as cap into h from hot.habitaciones hb left join hot.tipos_habitacion t on t.id = hb.tipo_id where hb.id = new.habitacion_id and hb.empresa_id = new.empresa_id;
    if h.hotel_id is distinct from new.hotel_id then raise exception 'HOTEL_JERARQUIA: la habitación no pertenece al hotel de la reserva' using errcode = '23514'; end if;
    if not h.activo then raise exception 'HOTEL_HABITACION_INACTIVA: la habitación está dada de baja' using errcode = '23514'; end if;
    if new.adultos + new.ninos > h.cap then raise exception 'HOTEL_CAPACIDAD: la habitación admite hasta % personas', h.cap using errcode = '23514'; end if;
  end if;
  if new.estado in ('cancelada', 'no_show') and (tg_op = 'INSERT' or old.estado is distinct from new.estado) and length(btrim(coalesce(new.motivo, ''))) = 0 then
    raise exception 'HOTEL_MOTIVO: cancelar o marcar no presentada requiere motivo' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then
    if old.estado in ('salida', 'cancelada', 'no_show') and (new.estado is distinct from old.estado or new.primera_noche is distinct from old.primera_noche or new.ultima_noche is distinct from old.ultima_noche or new.habitacion_id is distinct from old.habitacion_id or new.huesped_id is distinct from old.huesped_id or new.total_hospedaje is distinct from old.total_hospedaje) then
      raise exception 'HOTEL_HISTORIAL: una reserva cerrada o cancelada no se modifica' using errcode = '23514';
    end if;
    if new.hotel_id is distinct from old.hotel_id or new.codigo is distinct from old.codigo or new.creado_por is distinct from old.creado_por then raise exception 'HOTEL_INMUTABLE: hotel, código y autor no cambian' using errcode = '23514'; end if;
    -- recepción con check-in, sin gestionar reservas: solo estado (en_casa/salida) y traslado de habitación
    if not core_rls.puede(old.empresa_id, 'hotel', 'reservas.gestionar') and (new.primera_noche is distinct from old.primera_noche or new.ultima_noche is distinct from old.ultima_noche or new.huesped_id is distinct from old.huesped_id or new.adultos is distinct from old.adultos or new.ninos is distinct from old.ninos or new.total_hospedaje is distinct from old.total_hospedaje or new.descuento is distinct from old.descuento or new.estado not in ('en_casa', 'salida', old.estado)) then
      raise exception 'HOTEL_SIN_PERMISO: solo quien gestiona reservas cambia fechas, huésped, personas o importes' using errcode = '42501';
    end if;
  end if;
  if new.estado in ('en_casa', 'salida') and (tg_op = 'INSERT' or old.estado is distinct from new.estado) and not core_rls.puede(new.empresa_id, 'hotel', 'checkin.operar') then
    raise exception 'HOTEL_SIN_PERMISO: check-in y check-out requieren checkin.operar' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists reservas_validar on hot.reservas; create trigger reservas_validar before insert or update on hot.reservas for each row execute function hot.validar_reserva();
drop trigger if exists reservas_tocar on hot.reservas; create trigger reservas_tocar before update on hot.reservas for each row execute function hot.tocar_actualizado();
drop trigger if exists huespedes_tocar on hot.huespedes; create trigger huespedes_tocar before update on hot.huespedes for each row execute function hot.tocar_actualizado();

alter table hot.huespedes enable row level security; alter table hot.reservas enable row level security;
drop policy if exists hue_sel on hot.huespedes; drop policy if exists hue_ins on hot.huespedes; drop policy if exists hue_upd on hot.huespedes;
create policy hue_sel on hot.huespedes for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]));
create policy hue_ins on hot.huespedes for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'reservas.gestionar') or core_rls.puede(empresa_id, 'hotel', 'checkin.operar'));
create policy hue_upd on hot.huespedes for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'reservas.gestionar') or core_rls.puede(empresa_id, 'hotel', 'checkin.operar'));
drop policy if exists res_sel on hot.reservas; drop policy if exists res_ins on hot.reservas; drop policy if exists res_upd on hot.reservas;
create policy res_sel on hot.reservas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]));
create policy res_ins on hot.reservas for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'reservas.gestionar'));
create policy res_upd on hot.reservas for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'reservas.gestionar') or core_rls.puede(empresa_id, 'hotel', 'checkin.operar'));
revoke all on hot.huespedes, hot.reservas from public, anon, authenticated;
grant select, insert on hot.huespedes, hot.reservas to authenticated;
grant update (nombre, doc_tipo, doc_num, telefono, correo, nit, notas) on hot.huespedes to authenticated;
grant update (habitacion_id, primera_noche, ultima_noche, adultos, ninos, estado, total_hospedaje, descuento, origen, notas, motivo) on hot.reservas to authenticated;

-- disponibilidad: habitaciones activas del hotel, libres en TODAS las noches del rango, con cupo para las personas; respeta RLS (security invoker)
create or replace function hot.habitaciones_libres(p_hotel bigint, p_primera date, p_ultima date, p_personas int default 1)
returns table (habitacion_id bigint, codigo text, tipo_id bigint, modulo_id bigint, nivel int, capacidad int, estado text)
language sql stable security invoker set search_path = '' as $$
  select hb.id, hb.codigo, hb.tipo_id, hb.modulo_id, hb.nivel, coalesce(t.capacidad, hb.capacidad), hb.estado
  from hot.habitaciones hb left join hot.tipos_habitacion t on t.id = hb.tipo_id
  where hb.hotel_id = p_hotel and hb.activo and hb.estado not in ('mantenimiento', 'fuera_de_servicio')
    and p_ultima >= p_primera and coalesce(t.capacidad, hb.capacidad) >= greatest(p_personas, 1)
    and not exists (select 1 from hot.reservas r where r.habitacion_id = hb.id and r.estado in ('tentativa', 'confirmada', 'en_casa')
                    and daterange(r.primera_noche, r.ultima_noche, '[]') && daterange(p_primera, p_ultima, '[]'))
  order by hb.modulo_id nulls last, hb.nivel nulls last, hb.codigo
$$;
revoke all on function hot.habitaciones_libres(bigint, date, date, int), hot.validar_reserva() from public, anon;
grant execute on function hot.habitaciones_libres(bigint, date, date, int) to authenticated;
revoke all on function hot.validar_reserva() from authenticated;
-- ====== H03_estadias ======
-- NEXA HOTEL · H03 · estadías: check-in, check-out, traslado de habitación, consumos cargados a la estadía y bitácora de eventos.
-- Aditiva e idempotente sobre H02. Funciones SECURITY INVOKER: todo pasa por las políticas RLS y los permisos de la persona (checkin.operar, caja.cobrar).
-- No hay borrado: un consumo se anula con motivo; la bitácora solo admite altas.
alter table hot.reservas add column if not exists checkin_en timestamptz, add column if not exists checkout_en timestamptz;

create table if not exists hot.consumos (
  id bigint generated always as identity primary key, empresa_id uuid not null, reserva_id bigint not null,
  concepto text not null check (length(btrim(concepto)) between 1 and 120), monto numeric(12,2) not null check (monto > 0 and monto < 1000000),
  fecha date not null default current_date, anulado boolean not null default false, motivo_anulacion text check (motivo_anulacion is null or length(motivo_anulacion) <= 300),
  creado_por uuid default auth.uid(), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  foreign key (empresa_id, reserva_id) references hot.reservas (empresa_id, id)
);
create table if not exists hot.eventos (
  id bigint generated always as identity primary key, empresa_id uuid not null, reserva_id bigint,
  tipo text not null check (tipo in ('checkin', 'checkout', 'traslado', 'consumo', 'consumo_anulado')), detalle jsonb not null default '{}'::jsonb,
  por uuid not null default auth.uid(), en timestamptz not null default now(),
  foreign key (empresa_id, reserva_id) references hot.reservas (empresa_id, id)
);
create index if not exists consumos_reserva_idx on hot.consumos (reserva_id);
create index if not exists consumos_empresa_idx on hot.consumos (empresa_id, actualizado_en desc);
create index if not exists eventos_empresa_idx on hot.eventos (empresa_id, en desc);
create index if not exists eventos_reserva_idx on hot.eventos (reserva_id);

-- consumos: solo a estadías en casa; al anular se exige motivo y nada más cambia
create or replace function hot.validar_consumo() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.creado_por := auth.uid(); new.anulado := false; new.motivo_anulacion := null;
    if not exists (select 1 from hot.reservas r where r.id = new.reserva_id and r.empresa_id = new.empresa_id and r.estado = 'en_casa') then
      raise exception 'HOTEL_ESTADIA: solo se cargan consumos a una estadía en casa' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.anulado then raise exception 'HOTEL_HISTORIAL: un consumo anulado no se modifica' using errcode = '23514'; end if;
  if new.concepto is distinct from old.concepto or new.monto is distinct from old.monto or new.fecha is distinct from old.fecha or new.reserva_id is distinct from old.reserva_id or new.creado_por is distinct from old.creado_por then
    raise exception 'HOTEL_HISTORIAL: un consumo no se edita; se anula con motivo y se carga de nuevo' using errcode = '23514';
  end if;
  if new.anulado and length(btrim(coalesce(new.motivo_anulacion, ''))) = 0 then raise exception 'HOTEL_MOTIVO: anular un consumo requiere motivo' using errcode = '23514'; end if;
  return new;
end $$;
drop trigger if exists consumos_validar on hot.consumos; create trigger consumos_validar before insert or update on hot.consumos for each row execute function hot.validar_consumo();
drop trigger if exists consumos_tocar on hot.consumos; create trigger consumos_tocar before update on hot.consumos for each row execute function hot.tocar_actualizado();
create or replace function hot.evento_consumo() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'consumo', jsonb_build_object('consumo', new.id, 'concepto', new.concepto, 'monto', new.monto));
  elsif new.anulado and not old.anulado then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'consumo_anulado', jsonb_build_object('consumo', new.id, 'monto', new.monto, 'motivo', new.motivo_anulacion)); end if;
  return null;
end $$;
drop trigger if exists consumos_evento on hot.consumos; create trigger consumos_evento after insert or update on hot.consumos for each row execute function hot.evento_consumo();

alter table hot.consumos enable row level security; alter table hot.eventos enable row level security;
drop policy if exists con_sel on hot.consumos; drop policy if exists con_ins on hot.consumos; drop policy if exists con_upd on hot.consumos;
create policy con_sel on hot.consumos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]));
create policy con_ins on hot.consumos for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'checkin.operar') or core_rls.puede(empresa_id, 'hotel', 'caja.cobrar'));
create policy con_upd on hot.consumos for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.anular'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'checkin.operar') or core_rls.puede(empresa_id, 'hotel', 'caja.anular'));
drop policy if exists eve_sel on hot.eventos; drop policy if exists eve_ins on hot.eventos;
create policy eve_sel on hot.eventos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'auditoria.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]));
create policy eve_ins on hot.eventos for insert to authenticated with check (por = auth.uid() and (core_rls.puede(empresa_id, 'hotel', 'checkin.operar') or core_rls.puede(empresa_id, 'hotel', 'caja.cobrar') or core_rls.puede(empresa_id, 'hotel', 'caja.anular')));
revoke all on hot.consumos, hot.eventos from public, anon, authenticated;
grant select, insert on hot.consumos, hot.eventos to authenticated;
grant update (anulado, motivo_anulacion) on hot.consumos to authenticated;
grant update (checkin_en, checkout_en) on hot.reservas to authenticated;

-- check-in: la reserva llega hoy o antes, la habitación está lista (o se asigna otra lista del hotel, con cupo); habitación ocupada y reserva en casa
create or replace function hot.hacer_checkin(p_reserva bigint, p_habitacion bigint default null) returns void language plpgsql security invoker set search_path = '' as $$
declare r hot.reservas; nueva bigint; est text;
begin
  select * into r from hot.reservas where id = p_reserva for update;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  if not core_rls.puede(r.empresa_id, 'hotel', 'checkin.operar') then raise exception 'HOTEL_SIN_PERMISO: el check-in requiere checkin.operar' using errcode = '42501'; end if;
  if r.estado not in ('tentativa', 'confirmada') then raise exception 'HOTEL_ESTADO: la reserva está %', r.estado using errcode = '23514'; end if;
  if r.primera_noche > current_date then raise exception 'HOTEL_FECHA: la llegada es el %; no se puede hacer el check-in antes', to_char(r.primera_noche, 'DD/MM/YYYY') using errcode = '23514'; end if;
  if r.ultima_noche < current_date then raise exception 'HOTEL_FECHA: la reserva ya terminó; márcala como no presentada' using errcode = '23514'; end if;
  nueva := coalesce(p_habitacion, r.habitacion_id);
  select estado into est from hot.habitaciones where id = nueva and empresa_id = r.empresa_id;
  if est is distinct from 'disponible' then raise exception 'HOTEL_HABITACION_NO_LISTA: la habitación no está lista (%); asigna otra', coalesce(est, 'no existe') using errcode = '23514'; end if;
  update hot.reservas set habitacion_id = nueva, estado = 'en_casa', checkin_en = now() where id = p_reserva;
  update hot.habitaciones set estado = 'ocupada' where id = nueva;
  insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (r.empresa_id, r.id, 'checkin', jsonb_build_object('habitacion', nueva, 'asignada', r.habitacion_id));
end $$;

-- check-out: la estadía sale; la habitación pasa a limpieza; las noches no usadas quedan libres (la reserva ya no está activa)
create or replace function hot.hacer_checkout(p_reserva bigint) returns void language plpgsql security invoker set search_path = '' as $$
declare r hot.reservas;
begin
  select * into r from hot.reservas where id = p_reserva for update;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  if not core_rls.puede(r.empresa_id, 'hotel', 'checkin.operar') then raise exception 'HOTEL_SIN_PERMISO: el check-out requiere checkin.operar' using errcode = '42501'; end if;
  if r.estado <> 'en_casa' then raise exception 'HOTEL_ESTADO: la reserva no está en casa' using errcode = '23514'; end if;
  update hot.reservas set estado = 'salida', checkout_en = now() where id = p_reserva;
  update hot.habitaciones set estado = 'limpieza' where id = r.habitacion_id;
  insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (r.empresa_id, r.id, 'checkout', jsonb_build_object('habitacion', r.habitacion_id, 'ultima_noche', r.ultima_noche));
end $$;

-- traslado: estadía en casa a otra habitación lista del mismo hotel; la anterior pasa a limpieza
create or replace function hot.trasladar(p_reserva bigint, p_habitacion bigint, p_motivo text) returns void language plpgsql security invoker set search_path = '' as $$
declare r hot.reservas; est text;
begin
  select * into r from hot.reservas where id = p_reserva for update;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  if not core_rls.puede(r.empresa_id, 'hotel', 'checkin.operar') then raise exception 'HOTEL_SIN_PERMISO: el traslado requiere checkin.operar' using errcode = '42501'; end if;
  if r.estado <> 'en_casa' then raise exception 'HOTEL_ESTADO: solo se traslada una estadía en casa' using errcode = '23514'; end if;
  if length(btrim(coalesce(p_motivo, ''))) = 0 then raise exception 'HOTEL_MOTIVO: el traslado requiere motivo' using errcode = '23514'; end if;
  if p_habitacion = r.habitacion_id then raise exception 'HOTEL_TRASLADO: elige otra habitación' using errcode = '23514'; end if;
  select estado into est from hot.habitaciones where id = p_habitacion and empresa_id = r.empresa_id;
  if est is distinct from 'disponible' then raise exception 'HOTEL_HABITACION_NO_LISTA: la habitación destino no está lista (%)', coalesce(est, 'no existe') using errcode = '23514'; end if;
  update hot.reservas set habitacion_id = p_habitacion where id = p_reserva;
  update hot.habitaciones set estado = 'limpieza' where id = r.habitacion_id;
  update hot.habitaciones set estado = 'ocupada' where id = p_habitacion;
  insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (r.empresa_id, r.id, 'traslado', jsonb_build_object('de', r.habitacion_id, 'a', p_habitacion, 'motivo', btrim(p_motivo)));
end $$;
revoke all on function hot.hacer_checkin(bigint, bigint), hot.hacer_checkout(bigint), hot.trasladar(bigint, bigint, text), hot.validar_consumo(), hot.evento_consumo() from public, anon;
revoke all on function hot.validar_consumo(), hot.evento_consumo() from authenticated;
grant execute on function hot.hacer_checkin(bigint, bigint), hot.hacer_checkout(bigint), hot.trasladar(bigint, bigint, text) to authenticated;
-- ====== H04_caja ======
-- NEXA HOTEL · H04 · caja: turnos (apertura y cierre con arqueo), movimientos con recibo interno (anticipos, pagos, depósitos, aplicación y devolución), anulación con motivo y check-out con saldo cero.
-- Sin pagos reales: son registros internos; la factura FEL llegará por CORE (V10). Aditiva e idempotente sobre H03.
-- Las reglas viven en disparadores (valen aunque alguien escriba directo en la tabla); las funciones son SECURITY INVOKER salvo hot.huespedes_nombres (justificada abajo).

create table if not exists hot.cajas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  fondo numeric(12,2) not null default 0 check (fondo >= 0), abierta_por uuid default auth.uid(), abierta_en timestamptz not null default now(),
  cerrada_por uuid, cerrada_en timestamptz, contado numeric(12,2) check (contado is null or contado >= 0), esperado numeric(12,2), diferencia numeric(12,2),
  notas text check (notas is null or length(notas) <= 300), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, id), foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
create unique index if not exists cajas_una_abierta on hot.cajas (hotel_id) where cerrada_en is null;
create table if not exists hot.movimientos (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null, caja_id bigint, reserva_id bigint,
  tipo text not null check (tipo in ('anticipo', 'pago', 'deposito', 'aplica_deposito', 'devolucion_deposito', 'devolucion')),
  metodo text not null default 'Efectivo' check (metodo in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito')),
  monto numeric(12,2) not null check (monto > 0 and monto < 1000000), concepto text check (concepto is null or length(concepto) <= 160),
  recibo text, anulado boolean not null default false, motivo_anulacion text check (motivo_anulacion is null or length(motivo_anulacion) <= 300),
  creado_por uuid default auth.uid(), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, recibo),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id), foreign key (empresa_id, caja_id) references hot.cajas (empresa_id, id),
  foreign key (empresa_id, reserva_id) references hot.reservas (empresa_id, id)
);
create index if not exists movimientos_reserva_idx on hot.movimientos (reserva_id);
create index if not exists movimientos_caja_idx on hot.movimientos (caja_id);
create index if not exists movimientos_empresa_idx on hot.movimientos (empresa_id, actualizado_en desc);
create index if not exists cajas_empresa_idx on hot.cajas (empresa_id, actualizado_en desc);
do $$ begin alter table hot.eventos drop constraint if exists eventos_tipo_check; alter table hot.eventos add constraint eventos_tipo_check check (tipo in ('checkin', 'checkout', 'traslado', 'consumo', 'consumo_anulado', 'caja_abierta', 'caja_cerrada', 'movimiento', 'movimiento_anulado')); end $$;

-- estado de cuenta de una reserva (lo que ve quien la consulta, por RLS)
create or replace function hot.cuenta(p_reserva bigint) returns table (cargos numeric, pagado numeric, saldo numeric, deposito_disponible numeric)
language sql stable security invoker set search_path = '' as $$
  with r as (select total_hospedaje from hot.reservas where id = p_reserva),
  c as (select coalesce(sum(monto), 0) s from hot.consumos where reserva_id = p_reserva and not anulado),
  m as (select coalesce(sum(case when tipo in ('anticipo', 'pago', 'aplica_deposito') then monto when tipo = 'devolucion' then -monto else 0 end), 0) pag,
               coalesce(sum(case when tipo = 'deposito' then monto when tipo in ('aplica_deposito', 'devolucion_deposito') then -monto else 0 end), 0) dep
        from hot.movimientos where reserva_id = p_reserva and not anulado)
  select (select total_hospedaje from r) + c.s, m.pag, (select total_hospedaje from r) + c.s - m.pag, m.dep from c, m
$$;

-- caja: una abierta por hotel; al cerrar se calcula el efectivo esperado y la diferencia; un turno cerrado no cambia
create or replace function hot.validar_caja() returns trigger language plpgsql set search_path = '' as $$
declare esp numeric;
begin
  if tg_op = 'INSERT' then
    if not core_rls.puede(new.empresa_id, 'hotel', 'caja.operar') then raise exception 'HOTEL_SIN_PERMISO: abrir caja requiere caja.operar' using errcode = '42501'; end if;
    new.abierta_por := auth.uid(); new.abierta_en := now(); new.cerrada_por := null; new.cerrada_en := null; new.contado := null; new.esperado := null; new.diferencia := null;
    return new;
  end if;
  if old.cerrada_en is not null then raise exception 'HOTEL_HISTORIAL: un turno de caja cerrado no se modifica' using errcode = '23514'; end if;
  if new.fondo is distinct from old.fondo or new.hotel_id is distinct from old.hotel_id or new.abierta_por is distinct from old.abierta_por or new.abierta_en is distinct from old.abierta_en then
    raise exception 'HOTEL_HISTORIAL: el fondo y la apertura no cambian' using errcode = '23514';
  end if;
  if not core_rls.puede(old.empresa_id, 'hotel', 'caja.operar') then raise exception 'HOTEL_SIN_PERMISO: cerrar caja requiere caja.operar' using errcode = '42501'; end if;
  if new.contado is null then raise exception 'HOTEL_ARQUEO: escribe el efectivo contado para cerrar' using errcode = '23514'; end if;
  select old.fondo + coalesce(sum(case when tipo in ('anticipo', 'pago', 'deposito') then monto when tipo in ('devolucion', 'devolucion_deposito') then -monto else 0 end), 0) into esp
    from hot.movimientos where caja_id = old.id and not anulado and metodo = 'Efectivo';
  new.cerrada_en := now(); new.cerrada_por := auth.uid(); new.esperado := esp; new.diferencia := new.contado - esp;
  return new;
end $$;
drop trigger if exists cajas_validar on hot.cajas; create trigger cajas_validar before insert or update on hot.cajas for each row execute function hot.validar_caja();
drop trigger if exists cajas_tocar on hot.cajas; create trigger cajas_tocar before update on hot.cajas for each row execute function hot.tocar_actualizado();

-- movimientos: caja abierta del hotel, reglas por tipo, recibo automático; solo se anulan (con motivo, con la caja aún abierta)
create or replace function hot.validar_movimiento() returns trigger language plpgsql set search_path = '' as $$
declare r hot.reservas; cu record; abierta bigint;
begin
  if tg_op = 'UPDATE' then
    if old.anulado then raise exception 'HOTEL_HISTORIAL: un recibo anulado no se modifica' using errcode = '23514'; end if;
    if new.monto is distinct from old.monto or new.tipo is distinct from old.tipo or new.metodo is distinct from old.metodo or new.reserva_id is distinct from old.reserva_id or new.caja_id is distinct from old.caja_id or new.recibo is distinct from old.recibo or new.creado_por is distinct from old.creado_por then
      raise exception 'HOTEL_HISTORIAL: un recibo no se edita; se anula con motivo' using errcode = '23514';
    end if;
    if not core_rls.puede(old.empresa_id, 'hotel', 'caja.anular') then raise exception 'HOTEL_SIN_PERMISO: anular recibos requiere caja.anular' using errcode = '42501'; end if;
    if new.anulado and length(btrim(coalesce(new.motivo_anulacion, ''))) = 0 then raise exception 'HOTEL_MOTIVO: anular un recibo requiere motivo' using errcode = '23514'; end if;
    if old.caja_id is not null and exists (select 1 from hot.cajas where id = old.caja_id and cerrada_en is not null) then raise exception 'HOTEL_CAJA_CERRADA: el turno de ese recibo ya se cerró; no se puede anular' using errcode = '23514'; end if;
    return new;
  end if;
  if not core_rls.puede(new.empresa_id, 'hotel', 'caja.cobrar') then raise exception 'HOTEL_SIN_PERMISO: registrar cobros requiere caja.cobrar' using errcode = '42501'; end if;
  new.creado_por := auth.uid(); new.anulado := false; new.motivo_anulacion := null; new.recibo := 'REC-' || lpad(new.id::text, 6, '0');
  select id into abierta from hot.cajas where hotel_id = new.hotel_id and empresa_id = new.empresa_id and cerrada_en is null;
  if new.tipo = 'aplica_deposito' then new.metodo := 'Depósito'; new.caja_id := abierta;
  else
    if abierta is null then raise exception 'HOTEL_CAJA_CERRADA: abre la caja del hotel para registrar el movimiento' using errcode = '23514'; end if;
    new.caja_id := abierta;
    if new.metodo = 'Depósito' then raise exception 'HOTEL_METODO: método no válido' using errcode = '23514'; end if;
  end if;
  if new.reserva_id is null then raise exception 'HOTEL_RESERVA: el movimiento debe ser de una reserva' using errcode = '23514'; end if;
  select * into r from hot.reservas where id = new.reserva_id and empresa_id = new.empresa_id;
  if r.id is null or r.hotel_id <> new.hotel_id then raise exception 'HOTEL_JERARQUIA: la reserva no es de este hotel' using errcode = '23514'; end if;
  select * into cu from hot.cuenta(r.id);
  if new.tipo = 'anticipo' and r.estado not in ('tentativa', 'confirmada') then raise exception 'HOTEL_ESTADO: el anticipo es para reservas que aún no llegan' using errcode = '23514'; end if;
  if new.tipo in ('pago', 'deposito', 'aplica_deposito', 'devolucion_deposito') and r.estado <> 'en_casa' then raise exception 'HOTEL_ESTADO: pagos y depósitos son de estadías en casa' using errcode = '23514'; end if;
  if new.tipo in ('anticipo', 'pago') and new.monto > cu.saldo then raise exception 'HOTEL_MONTO: el monto supera el saldo (%)', cu.saldo using errcode = '23514'; end if;
  if new.tipo = 'aplica_deposito' and (new.monto > cu.deposito_disponible or new.monto > cu.saldo) then raise exception 'HOTEL_MONTO: solo se aplica hasta el depósito disponible y el saldo' using errcode = '23514'; end if;
  if new.tipo = 'devolucion_deposito' and new.monto > cu.deposito_disponible then raise exception 'HOTEL_MONTO: solo se devuelve el depósito disponible (%)', cu.deposito_disponible using errcode = '23514'; end if;
  if new.tipo = 'devolucion' and (r.estado not in ('cancelada', 'no_show') or new.monto > cu.pagado) then raise exception 'HOTEL_MONTO: la devolución es de una reserva cancelada y hasta lo pagado' using errcode = '23514'; end if;
  return new;
end $$;
drop trigger if exists movimientos_validar on hot.movimientos; create trigger movimientos_validar before insert or update on hot.movimientos for each row execute function hot.validar_movimiento();
drop trigger if exists movimientos_tocar on hot.movimientos; create trigger movimientos_tocar before update on hot.movimientos for each row execute function hot.tocar_actualizado();
create or replace function hot.evento_caja() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'cajas' then
    if tg_op = 'INSERT' then insert into hot.eventos (empresa_id, tipo, detalle) values (new.empresa_id, 'caja_abierta', jsonb_build_object('caja', new.id, 'hotel', new.hotel_id, 'fondo', new.fondo));
    elsif new.cerrada_en is not null and old.cerrada_en is null then insert into hot.eventos (empresa_id, tipo, detalle) values (new.empresa_id, 'caja_cerrada', jsonb_build_object('caja', new.id, 'esperado', new.esperado, 'contado', new.contado, 'diferencia', new.diferencia)); end if;
  elsif tg_op = 'INSERT' then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'movimiento', jsonb_build_object('recibo', new.recibo, 'tipo', new.tipo, 'metodo', new.metodo, 'monto', new.monto));
  elsif new.anulado and not old.anulado then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'movimiento_anulado', jsonb_build_object('recibo', new.recibo, 'monto', new.monto, 'motivo', new.motivo_anulacion)); end if;
  return null;
end $$;
drop trigger if exists cajas_evento on hot.cajas; create trigger cajas_evento after insert or update on hot.cajas for each row execute function hot.evento_caja();
drop trigger if exists movimientos_evento on hot.movimientos; create trigger movimientos_evento after insert or update on hot.movimientos for each row execute function hot.evento_caja();

-- check-out (reemplaza la versión de H03): exige saldo cero y depósito devuelto o aplicado
create or replace function hot.hacer_checkout(p_reserva bigint) returns void language plpgsql security invoker set search_path = '' as $$
declare r hot.reservas; cu record;
begin
  select * into r from hot.reservas where id = p_reserva for update;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  if not core_rls.puede(r.empresa_id, 'hotel', 'checkin.operar') then raise exception 'HOTEL_SIN_PERMISO: el check-out requiere checkin.operar' using errcode = '42501'; end if;
  if r.estado <> 'en_casa' then raise exception 'HOTEL_ESTADO: la reserva no está en casa' using errcode = '23514'; end if;
  select * into cu from hot.cuenta(r.id);
  if cu.saldo > 0 then raise exception 'HOTEL_SALDO: hay saldo pendiente de % ; cóbralo o aplica el depósito antes de cerrar', cu.saldo using errcode = '23514'; end if;
  if cu.deposito_disponible > 0 then raise exception 'HOTEL_DEPOSITO: devuelve o aplica el depósito (%) antes de cerrar', cu.deposito_disponible using errcode = '23514'; end if;
  update hot.reservas set estado = 'salida', checkout_en = now() where id = p_reserva;
  update hot.habitaciones set estado = 'limpieza' where id = r.habitacion_id;
  insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (r.empresa_id, r.id, 'checkout', jsonb_build_object('habitacion', r.habitacion_id, 'ultima_noche', r.ultima_noche, 'cargos', cu.cargos));
end $$;

-- el cajero ve reservas para cobrar, pero del huésped solo el nombre (matriz aprobada el 2-dic-2026).
-- SECURITY DEFINER justificado: el cajero no tiene acceso a hot.huespedes; la función devuelve SOLO id y nombre y solo de empresas donde la persona tiene caja.ver.
create or replace function hot.huespedes_nombres(p_ids bigint[]) returns table (id bigint, nombre text) language sql stable security definer set search_path = '' as $$
  select h.id, h.nombre from hot.huespedes h where h.id = any (p_ids) and h.empresa_id = any (core_rls.empresas_con('hotel', 'caja.ver'))
$$;

alter table hot.cajas enable row level security; alter table hot.movimientos enable row level security;
drop policy if exists caj_sel on hot.cajas; drop policy if exists caj_ins on hot.cajas; drop policy if exists caj_upd on hot.cajas;
create policy caj_sel on hot.cajas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.operar'))::uuid[]));
create policy caj_ins on hot.cajas for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'caja.operar'));
create policy caj_upd on hot.cajas for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.operar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'caja.operar'));
drop policy if exists mov_sel on hot.movimientos; drop policy if exists mov_ins on hot.movimientos; drop policy if exists mov_upd on hot.movimientos;
create policy mov_sel on hot.movimientos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]));
create policy mov_ins on hot.movimientos for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'caja.cobrar'));
create policy mov_upd on hot.movimientos for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.anular'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'caja.anular'));
-- quien cobra necesita ver la reserva (sin datos del huésped: esos siguen en hot.huespedes)
drop policy if exists res_sel_caja on hot.reservas;
create policy res_sel_caja on hot.reservas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]));
revoke all on hot.cajas, hot.movimientos from public, anon, authenticated;
grant select, insert on hot.cajas, hot.movimientos to authenticated;
grant update (contado, notas) on hot.cajas to authenticated;
grant update (anulado, motivo_anulacion) on hot.movimientos to authenticated;
revoke all on function hot.cuenta(bigint), hot.huespedes_nombres(bigint[]), hot.validar_caja(), hot.validar_movimiento(), hot.evento_caja() from public, anon;
revoke all on function hot.validar_caja(), hot.validar_movimiento(), hot.evento_caja() from authenticated;
grant execute on function hot.cuenta(bigint), hot.huespedes_nombres(bigint[]) to authenticated;
-- la bitácora acepta los eventos de caja de quien opera, cobra o anula
drop policy if exists eve_ins on hot.eventos;
create policy eve_ins on hot.eventos for insert to authenticated with check (por = auth.uid() and (core_rls.puede(empresa_id, 'hotel', 'checkin.operar') or core_rls.puede(empresa_id, 'hotel', 'caja.cobrar') or core_rls.puede(empresa_id, 'hotel', 'caja.anular') or core_rls.puede(empresa_id, 'hotel', 'caja.operar')));
-- ====== H05_tarifas_reportes ======
-- NEXA HOTEL · H05 · tarifas por temporada, políticas del hotel (fin de semana, estadía larga, anticipo, cancelación) y reportes en PostgreSQL.
-- Aditiva e idempotente sobre H04. No borra datos: las temporadas se desactivan; una tarifa se cambia de precio (las reservas guardan su total, el historial no cambia).
-- Permisos: ver tarifas y políticas = reservas.ver, checkin.operar o habitaciones.gestionar; modificarlas = habitaciones.gestionar.
-- Reportes de ocupación, ADR, RevPAR e ingresos por tipo = reportes.ver; reporte de caja = reportes.caja. Todas las funciones son SECURITY INVOKER (respetan RLS).

create table if not exists hot.politicas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  hora_checkin time not null default '15:00', hora_checkout time not null default '12:00',
  iva numeric(5,2) not null default 12 check (iva between 0 and 50), turismo numeric(5,2) not null default 10 check (turismo between 0 and 50),
  anticipo_pct numeric(5,2) not null default 30 check (anticipo_pct between 0 and 100),
  finde_pct numeric(5,2) not null default 0 check (finde_pct between 0 and 100),
  larga_noches int not null default 7 check (larga_noches between 2 and 60), larga_pct numeric(5,2) not null default 0 check (larga_pct between 0 and 80),
  cancel_horas int not null default 48 check (cancel_horas between 0 and 720),
  texto_cancelacion text check (texto_cancelacion is null or length(texto_cancelacion) <= 500),
  zona text not null default 'America/Guatemala' check (length(zona) <= 60),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (hotel_id), foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
create table if not exists hot.temporadas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  nombre text not null check (length(btrim(nombre)) between 1 and 80), tipo text not null check (tipo in ('alta', 'feriado')),
  desde date not null, hasta date not null, activo boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  check (hasta >= desde and hasta - desde < 366),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'temporadas_sin_traslape') then
    alter table hot.temporadas add constraint temporadas_sin_traslape exclude using gist (hotel_id with =, daterange(desde, hasta, '[]') with &&) where (activo);
  end if;
end $$;
create table if not exists hot.tarifas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null, tipo_id bigint not null,
  temporada text not null check (temporada in ('baja', 'alta', 'feriado')), precio numeric(12,2) not null check (precio >= 0 and precio < 1000000),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (tipo_id, temporada),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id), foreign key (empresa_id, tipo_id) references hot.tipos_habitacion (empresa_id, id)
);
create index if not exists politicas_empresa_idx on hot.politicas (empresa_id, actualizado_en desc);
create index if not exists temporadas_hotel_idx on hot.temporadas (hotel_id, desde);
create index if not exists tarifas_hotel_idx on hot.tarifas (hotel_id);
create index if not exists movimientos_hotel_fecha_idx on hot.movimientos (hotel_id, creado_en);

-- coherencia: la tarifa es del mismo hotel que su tipo; hotel y tipo no cambian; la zona horaria existe
create or replace function hot.validar_tarifa() returns trigger language plpgsql set search_path = '' as $$
declare th bigint;
begin
  if tg_op = 'UPDATE' and (new.hotel_id is distinct from old.hotel_id or new.tipo_id is distinct from old.tipo_id or new.temporada is distinct from old.temporada) then
    raise exception 'HOTEL_INMUTABLE: hotel, tipo y temporada de una tarifa no cambian' using errcode = '23514';
  end if;
  select hotel_id into th from hot.tipos_habitacion where id = new.tipo_id and empresa_id = new.empresa_id;
  if th is distinct from new.hotel_id then raise exception 'HOTEL_JERARQUIA: el tipo de habitación no pertenece al hotel' using errcode = '23514'; end if;
  return new;
end $$;
create or replace function hot.validar_politica() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.hotel_id is distinct from old.hotel_id then raise exception 'HOTEL_INMUTABLE: el hotel de la política no cambia' using errcode = '23514'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.zona) then raise exception 'HOTEL_ZONA: zona horaria desconocida' using errcode = '23514'; end if;
  return new;
end $$;
create or replace function hot.validar_temporada() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.hotel_id is distinct from old.hotel_id then raise exception 'HOTEL_INMUTABLE: el hotel de la temporada no cambia' using errcode = '23514'; end if;
  return new;
end $$;
drop trigger if exists tarifas_validar on hot.tarifas; create trigger tarifas_validar before insert or update on hot.tarifas for each row execute function hot.validar_tarifa();
drop trigger if exists politicas_validar on hot.politicas; create trigger politicas_validar before insert or update on hot.politicas for each row execute function hot.validar_politica();
drop trigger if exists temporadas_validar on hot.temporadas; create trigger temporadas_validar before insert or update on hot.temporadas for each row execute function hot.validar_temporada();

do $$ declare t text; begin
  foreach t in array array['politicas','temporadas','tarifas'] loop
    execute format('drop trigger if exists %1$s_tocar on hot.%1$I; create trigger %1$s_tocar before update on hot.%1$I for each row execute function hot.tocar_actualizado()', t);
    execute format('alter table hot.%I enable row level security', t);
    execute format('drop policy if exists %1$s_sel on hot.%1$I; drop policy if exists %1$s_ins on hot.%1$I; drop policy if exists %1$s_upd on hot.%1$I', t);
    execute format($p$create policy %1$s_sel on hot.%1$I for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'habitaciones.gestionar'))::uuid[]))$p$, t);
    execute format($p$create policy %1$s_ins on hot.%1$I for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'))$p$, t);
    execute format($p$create policy %1$s_upd on hot.%1$I for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'habitaciones.gestionar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'))$p$, t);
    execute format('revoke all on hot.%I from public, anon, authenticated', t);
    execute format('grant select, insert on hot.%I to authenticated', t);
  end loop;
end $$;
grant update (hora_checkin, hora_checkout, iva, turismo, anticipo_pct, finde_pct, larga_noches, larga_pct, cancel_horas, texto_cancelacion, zona) on hot.politicas to authenticated;
grant update (nombre, tipo, desde, hasta, activo) on hot.temporadas to authenticated;
grant update (precio) on hot.tarifas to authenticated;

-- caja y reportes necesitan ver el hotel (y el código de habitación en los recibos) sin ver reservas completas: políticas nuevas, solo lectura
drop policy if exists hoteles_sel_caja on hot.hoteles;
create policy hoteles_sel_caja on hot.hoteles for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reportes.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reportes.caja'))::uuid[]));
drop policy if exists hab_sel_caja on hot.habitaciones;
create policy hab_sel_caja on hot.habitaciones for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]));

-- cotización: tarifa de la temporada de cada noche (o el precio base del tipo), recargo de viernes y sábado, descuento por estadía larga y anticipo sugerido
create or replace function hot.cotizar(p_tipo bigint, p_primera date, p_ultima date) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare t record; p record; v jsonb;
begin
  if p_ultima < p_primera or p_ultima - p_primera >= 366 then raise exception 'HOTEL_FECHAS: rango de noches inválido' using errcode = '22023'; end if;
  select id, hotel_id, precio_base into t from hot.tipos_habitacion where id = p_tipo;
  if t.id is null then raise exception 'HOTEL_NO_EXISTE: tipo de habitación no encontrado' using errcode = 'P0002'; end if;
  select coalesce(x.finde_pct, 0) finde, coalesce(x.larga_noches, 7) ln, coalesce(x.larga_pct, 0) lp, coalesce(x.anticipo_pct, 30) ap
    into p from (select 1) uno left join hot.politicas x on x.hotel_id = t.hotel_id;
  with n as (
    select d::date noche, coalesce((select s.tipo from hot.temporadas s where s.hotel_id = t.hotel_id and s.activo and d::date between s.desde and s.hasta limit 1), 'baja') temporada,
           extract(isodow from d) in (5, 6) finde
    from generate_series(p_primera, p_ultima, interval '1 day') d),
  q as (select n.*, round(coalesce((select f.precio from hot.tarifas f where f.tipo_id = t.id and f.temporada = n.temporada), t.precio_base) * (case when n.finde then 1 + p.finde / 100 else 1 end)) precio from n),
  s as (select coalesce(sum(precio), 0) sub, count(*) noches from q)
  select jsonb_build_object(
    'noches', (select jsonb_agg(jsonb_build_object('noche', noche, 'temporada', temporada, 'finde', finde, 'precio', precio) order by noche) from q),
    'subtotal', s.sub, 'descuento', case when s.noches >= p.ln then round(s.sub * p.lp / 100) else 0 end,
    'total', s.sub - case when s.noches >= p.ln then round(s.sub * p.lp / 100) else 0 end,
    'anticipo', round((s.sub - case when s.noches >= p.ln then round(s.sub * p.lp / 100) else 0 end) * p.ap / 100, 2)) into v from s;
  return v;
end $$;

-- comprobación común de los reportes: el hotel existe para quien consulta y tiene el permiso de reporte; rango acotado a un año
create or replace function hot.permiso_reporte(p_hotel bigint, p_desde date, p_hasta date, p_perm text) returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare e uuid;
begin
  select empresa_id into e from hot.hoteles where id = p_hotel;
  if e is null or not core_rls.puede(e, 'hotel', p_perm) then raise exception 'HOTEL_SIN_PERMISO: el reporte requiere %', p_perm using errcode = '42501'; end if;
  if p_hasta < p_desde or p_hasta - p_desde >= 366 then raise exception 'HOTEL_FECHAS: el reporte abarca de 1 a 366 días' using errcode = '22023'; end if;
  return e;
end $$;

-- ocupación diaria: habitaciones operativas (activas y no fuera de servicio, estado actual), noches vendidas (confirmadas, en casa o con salida) e ingreso de hospedaje prorrateado por noche
create or replace function hot.reporte_ocupacion(p_hotel bigint, p_desde date, p_hasta date)
returns table (dia date, operativas int, vendidas int, ingreso numeric) language plpgsql stable security invoker set search_path = '' as $$
declare ops int;
begin
  perform hot.permiso_reporte(p_hotel, p_desde, p_hasta, 'reportes.ver');
  select count(*) into ops from hot.habitaciones where hotel_id = p_hotel and activo and estado <> 'fuera_de_servicio';
  return query
    select d::date, ops, count(r.id)::int, coalesce(round(sum(r.total_hospedaje / (r.ultima_noche - r.primera_noche + 1)), 2), 0)
    from generate_series(p_desde, p_hasta, interval '1 day') d
    left join hot.reservas r on r.hotel_id = p_hotel and r.estado in ('confirmada', 'en_casa', 'salida') and d::date between r.primera_noche and r.ultima_noche
    group by d order by d;
end $$;

-- indicadores del periodo: ocupación %, ADR (ingreso por noche vendida), RevPAR (ingreso por habitación disponible), hospedaje y consumos
create or replace function hot.reporte_resumen(p_hotel bigint, p_desde date, p_hasta date)
returns table (noches_vendidas bigint, capacidad bigint, ocupacion numeric, adr numeric, revpar numeric, hospedaje numeric, consumos numeric)
language plpgsql stable security invoker set search_path = '' as $$
begin
  return query
    with o as (select sum(x.vendidas)::bigint nv, sum(x.operativas)::bigint cap, coalesce(sum(x.ingreso), 0) ing from hot.reporte_ocupacion(p_hotel, p_desde, p_hasta) x)
    select o.nv, o.cap, case when o.cap > 0 then round(o.nv * 100.0 / o.cap, 1) else 0 end,
           case when o.nv > 0 then round(o.ing / o.nv, 2) else 0 end, case when o.cap > 0 then round(o.ing / o.cap, 2) else 0 end, o.ing,
           (select coalesce(sum(c.monto), 0) from hot.consumos c join hot.reservas r on r.id = c.reserva_id where r.hotel_id = p_hotel and not c.anulado and c.fecha between p_desde and p_hasta)
    from o;
end $$;

-- ingreso de hospedaje del periodo por tipo de habitación (según la habitación actual de la reserva)
create or replace function hot.reporte_por_tipo(p_hotel bigint, p_desde date, p_hasta date)
returns table (tipo_id bigint, tipo text, noches bigint, ingreso numeric) language plpgsql stable security invoker set search_path = '' as $$
begin
  perform hot.permiso_reporte(p_hotel, p_desde, p_hasta, 'reportes.ver');
  return query
    select t.id, coalesce(t.nombre, 'Sin tipo'), count(*)::bigint, round(sum(r.total_hospedaje / (r.ultima_noche - r.primera_noche + 1)), 2)
    from generate_series(p_desde, p_hasta, interval '1 day') d
    join hot.reservas r on r.hotel_id = p_hotel and r.estado in ('confirmada', 'en_casa', 'salida') and d::date between r.primera_noche and r.ultima_noche
    join hot.habitaciones hb on hb.id = r.habitacion_id left join hot.tipos_habitacion t on t.id = hb.tipo_id
    group by t.id, t.nombre order by 4 desc;
end $$;

-- caja por día (zona horaria del hotel) y método: cobrado (anticipos, pagos, depósitos), devuelto (devoluciones de anticipo y de depósito), neto, recibos vigentes y anulados
create or replace function hot.reporte_caja(p_hotel bigint, p_desde date, p_hasta date)
returns table (dia date, metodo text, cobrado numeric, devuelto numeric, neto numeric, recibos bigint, anulados bigint)
language plpgsql stable security invoker set search_path = '' as $$
declare z text;
begin
  perform hot.permiso_reporte(p_hotel, p_desde, p_hasta, 'reportes.caja');
  select coalesce((select zona from hot.politicas where hotel_id = p_hotel), 'America/Guatemala') into z;
  return query
    select (m.creado_en at time zone z)::date, m.metodo,
           coalesce(sum(m.monto) filter (where not m.anulado and m.tipo in ('anticipo', 'pago', 'deposito')), 0),
           coalesce(sum(m.monto) filter (where not m.anulado and m.tipo in ('devolucion', 'devolucion_deposito')), 0),
           coalesce(sum(case when m.tipo in ('anticipo', 'pago', 'deposito') then m.monto when m.tipo in ('devolucion', 'devolucion_deposito') then -m.monto else 0 end) filter (where not m.anulado), 0),
           count(*) filter (where not m.anulado), count(*) filter (where m.anulado)
    from hot.movimientos m
    where m.hotel_id = p_hotel and m.tipo <> 'aplica_deposito' and m.creado_en >= (p_desde::timestamp at time zone z) and m.creado_en < ((p_hasta + 1)::timestamp at time zone z)
    group by 1, 2 order by 1, 2;
end $$;

revoke all on function hot.validar_tarifa(), hot.validar_politica(), hot.validar_temporada() from public, anon, authenticated;
revoke all on function hot.cotizar(bigint, date, date), hot.permiso_reporte(bigint, date, date, text), hot.reporte_ocupacion(bigint, date, date), hot.reporte_resumen(bigint, date, date), hot.reporte_por_tipo(bigint, date, date), hot.reporte_caja(bigint, date, date) from public, anon;
grant execute on function hot.cotizar(bigint, date, date), hot.permiso_reporte(bigint, date, date, text), hot.reporte_ocupacion(bigint, date, date), hot.reporte_resumen(bigint, date, date), hot.reporte_por_tipo(bigint, date, date), hot.reporte_caja(bigint, date, date) to authenticated;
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
do $v$ begin
  if (select core_verificar_fase0::jsonb ->> 'ok' from _core_v) is distinct from 'true' then raise exception 'DESHECHO: la verificación de seguridad de CORE falló'; end if;
end $v$;
do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r' and not c.relrowsecurity and c.relname not like 'respaldo\_%';
  if n > 0 then raise exception 'DESHECHO: % tablas de hot sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname <> 'huespedes_nombres';
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if has_schema_privilege('anon', 'hot', 'usage') then raise exception 'DESHECHO: anon puede usar el esquema hot'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h00_h05',
  'tablas_hot', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r'),
  'funciones_hot', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot'),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (with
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
)) as core_verificar_fase0 from m) z)) as hotel_h00_h05;
