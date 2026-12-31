-- NEXA · Planes de Acción · VELOCIDAD (v735, 29-dic-2026, pedido de Carlos: «que Nexa anote en silencio cuánto tarda cada pantalla por rol»; la app la ve solo él).
-- Aditivo e idempotente. Esquema propio «pa_vel» NO expuesto (sin uso para anon ni authenticated); la app usa solo 3 funciones en api.
-- No toca pa_docs, pa_profiles, sus políticas ni ninguna tabla existente. Una transacción: si cualquier comprobación falla, todo se deshace.
--   api.pa_velocidad_registrar(dia, datos): cada usuario con perfil de Planes guarda SU resumen del día (una fila por usuario y día; rol, región y
--     sucursal los toma el servidor de pa_profiles, no del navegador). Tamaño máximo 16 KB. Borra lo de más de 90 días.
--   api.pa_velocidad_listar(dias): solo el creador (administrador de plataforma activo) lee los resúmenes.
--   api.pa_velocidad_activar(activo): solo el creador; apagado = el servidor responde activo:false y los equipos dejan de medir 7 días.
-- Reversión: supabase/propuestas/velocidad/reversion_pa_velocidad.sql (respalda la tabla antes de quitarla).
-- SECURITY DEFINER justificado (como gastos G01): el esquema no está expuesto y cada función valida auth.uid() antes de leer o escribir.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $c$ begin
  if to_regclass('core.plataforma_admins') is null or to_regnamespace('api') is null or to_regclass('public.pa_profiles') is null then
    raise exception 'Detenido: falta CORE (plataforma_admins/api) o pa_profiles';
  end if;
end $c$;

create schema if not exists pa_vel;
revoke all on schema pa_vel from public, anon, authenticated;

create table if not exists pa_vel.resumen (
  dia            date        not null,
  auth_id        uuid        not null,
  usuario        text,
  rol            text,
  region         text,
  sucursal       text,
  version        text,
  datos          jsonb       not null,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  primary key (dia, auth_id),
  constraint resumen_datos_chk check (jsonb_typeof(datos) = 'object' and pg_column_size(datos) < 16384)
);
create table if not exists pa_vel.ajustes (
  id             int primary key check (id = 1),
  activo         boolean     not null default true,
  actualizado_en timestamptz not null default now()
);
insert into pa_vel.ajustes (id) values (1) on conflict (id) do nothing;
alter table pa_vel.resumen enable row level security;
alter table pa_vel.ajustes enable row level security;
revoke all on all tables in schema pa_vel from public, anon, authenticated;

create or replace function pa_vel.exigir_creador() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from core.plataforma_admins a where a.user_id = u and a.activo) then
    raise exception 'PA_VEL_SOLO_CREADOR' using errcode = '42501';
  end if;
  return u;
end $$;
revoke all on function pa_vel.exigir_creador() from public, anon, authenticated;

create or replace function api.pa_velocidad_registrar(p_dia date, p_datos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); pf record; act boolean;
begin
  if u is null then raise exception 'PA_VEL_SIN_SESION' using errcode = '42501'; end if;
  select a.activo into act from pa_vel.ajustes a where a.id = 1;
  if not coalesce(act, false) then return jsonb_build_object('ok', true, 'activo', false); end if;
  select p.user_id, p.role, p.region, p.branch into pf from public.pa_profiles p where p.auth_id = u;
  if not found then raise exception 'PA_VEL_SIN_PERFIL' using errcode = '42501'; end if;
  if p_dia is null or p_dia < current_date - 8 or p_dia > current_date + 1 then raise exception 'PA_VEL_DIA' using errcode = '22023'; end if;
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' or jsonb_typeof(p_datos -> 'm') is distinct from 'object' or pg_column_size(p_datos) >= 16384 then
    raise exception 'PA_VEL_DATOS' using errcode = '22023';
  end if;
  insert into pa_vel.resumen (dia, auth_id, usuario, rol, region, sucursal, version, datos)
    values (p_dia, u, pf.user_id, pf.role, pf.region, pf.branch, left(p_datos ->> 'v', 12), p_datos)
    on conflict (dia, auth_id) do update set usuario = excluded.usuario, rol = excluded.rol, region = excluded.region, sucursal = excluded.sucursal,
      version = excluded.version, datos = excluded.datos, actualizado_en = now();
  delete from pa_vel.resumen r where r.dia < current_date - 90;
  return jsonb_build_object('ok', true, 'activo', true);
end $$;

create or replace function api.pa_velocidad_listar(p_dias int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := pa_vel.exigir_creador(); n int := least(greatest(coalesce(p_dias, 30), 1), 90);
begin
  return jsonb_build_object('ahora', now(), 'activo', (select a.activo from pa_vel.ajustes a where a.id = 1), 'dias', n, 'filas', coalesce((
    select jsonb_agg(jsonb_build_object('dia', r.dia, 'usuario', r.usuario, 'rol', r.rol, 'region', r.region, 'sucursal', r.sucursal, 'version', r.version, 'datos', r.datos) order by r.dia, r.usuario)
    from pa_vel.resumen r where r.dia >= current_date - n), '[]'::jsonb));
end $$;

create or replace function api.pa_velocidad_activar(p_activo boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := pa_vel.exigir_creador();
begin
  update pa_vel.ajustes set activo = coalesce(p_activo, true), actualizado_en = now() where id = 1;
  return jsonb_build_object('ok', true, 'activo', coalesce(p_activo, true));
end $$;

revoke all on function api.pa_velocidad_registrar(date, jsonb), api.pa_velocidad_listar(int), api.pa_velocidad_activar(boolean) from public, anon;
grant execute on function api.pa_velocidad_registrar(date, jsonb), api.pa_velocidad_listar(int), api.pa_velocidad_activar(boolean) to authenticated;

do $v$ begin
  if has_schema_privilege('authenticated', 'pa_vel', 'usage') or has_schema_privilege('anon', 'pa_vel', 'usage') then raise exception 'DESHECHO: el esquema pa_vel quedó expuesto'; end if;
  if has_function_privilege('anon', 'api.pa_velocidad_registrar(date, jsonb)', 'execute') or has_function_privilege('anon', 'api.pa_velocidad_listar(int)', 'execute') then raise exception 'DESHECHO: anon puede usar velocidad'; end if;
  if has_function_privilege('authenticated', 'pa_vel.exigir_creador()', 'execute') then raise exception 'DESHECHO: función interna expuesta'; end if;
  if not has_function_privilege('authenticated', 'api.pa_velocidad_registrar(date, jsonb)', 'execute') then raise exception 'DESHECHO: falta el permiso de registrar'; end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'pa_vel' and c.relkind = 'r' and not c.relrowsecurity) then raise exception 'DESHECHO: tabla sin RLS'; end if;
end $v$;
commit;
select jsonb_build_object('paso', 'pa_velocidad', 'funciones', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname like 'pa\_velocidad\_%'),
  'filas', (select count(*) from pa_vel.resumen), 'activo', (select activo from pa_vel.ajustes where id = 1)) as pa_velocidad;
