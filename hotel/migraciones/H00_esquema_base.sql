-- NEXA HOTEL · H00 · esquema base del módulo LOCAL de Hotel sobre NEXA CORE (mismo proyecto de Supabase, esquema propio «hot»).
-- No duplica nada de CORE: personas, empresas, roles y permisos vienen de CORE; las políticas RLS usan core_rls (identidad y permisos reales por empresa y módulo).
-- Reglas: empresa_id en toda tabla; RLS con (select core_rls.empresas_con(...)) (una evaluación por consulta); permisos explícitos (sin exposición automática); aprovisionamiento idempotente; sin Base64 en tablas listadas; sincronización incremental por actualizado_en.
begin;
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
commit;
