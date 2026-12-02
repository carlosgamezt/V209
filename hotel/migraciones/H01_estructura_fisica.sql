-- NEXA HOTEL · H01 · estructura física: empresa → hotel → módulo físico → nivel → habitación, y tipos de habitación con capacidad y precio base.
-- Aditiva e idempotente sobre H00. No borra datos: las habitaciones existentes quedan con hotel_id nulo hasta que el administrador las asigne.
-- Permisos: ver = reservas.ver, checkin.operar o limpieza.operar; crear y modificar = habitaciones.gestionar (sin borrado: se desactiva con «activo»).
begin;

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
commit;
