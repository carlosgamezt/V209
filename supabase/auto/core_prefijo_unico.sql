-- NEXA CORE C29 (16-dic-2026): el «nombre corto» (prefijo) de los usuarios de inicio es único en todo Nexa, como un usuario de Gmail
-- (Carlos: «si el prefijo ya está en uso, en cualquier restaurante, en cualquier hotel, no permitas que utilice ese prefijo»).
-- Un prefijo está ocupado si existe en Nexa algún usuario <prefijo><rol><número> (mesero, cocina, barra, caja, encargado, gerente, recepcion,
-- limpieza, vendedor, bodega) que NO es de la empresa que lo pide. La misma empresa sigue usando el suyo para crear más.
-- core.prefijo_de / core.prefijo_ocupado: solo para el servidor (core-accesos las usa antes de crear). api.prefijos_libres: la hoja «Usuarios de inicio»
-- pregunta en UNA llamada qué nombres cortos están libres (creador de Nexa o miembro activo de la empresa; solo devuelve sí/no, nunca de quién es).
-- SECURITY DEFINER (como todo CORE): leen auth.users, que la sesión no puede leer. Idempotente. Reversión: core/supabase/migraciones/reversion_C29.sql.
begin;
set local lock_timeout = '5s';

create or replace function core.prefijo_de(p_usuario text) returns text language sql immutable security definer set search_path = '' as $$
  select (regexp_match(lower(btrim(coalesce(p_usuario, ''))), '^([a-z0-9][a-z0-9_-]{1,13}?)(mesero|cocina|barra|caja|encargado|gerente|recepcion|limpieza|vendedor|bodega)[0-9]+$'))[1]
$$;

create or replace function core.prefijo_ocupado(p_prefijo text, p_empresa uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_prefijo, '') ~ '^[a-z0-9][a-z0-9_-]{1,13}$' and exists (
    select 1 from auth.users u
    where lower(u.email) ~ ('^' || p_prefijo || '(mesero|cocina|barra|caja|encargado|gerente|recepcion|limpieza|vendedor|bodega)[0-9]+@planes\.sistegua\.com$')
      and not exists (select 1 from core.membresias m where m.user_id = u.id and m.empresa_id = p_empresa))
$$;

create or replace function api.prefijos_libres(p_empresa uuid, p_prefijos text[]) returns text[] language plpgsql stable security definer set search_path = '' as $$
declare r text[] := '{}'; p text;
begin
  if auth.uid() is null then raise exception 'CORE_SESION_REQUERIDA' using errcode = '42501'; end if;
  if not (exists (select 1 from core.plataforma_admins where user_id = auth.uid())
          or exists (select 1 from core.membresias where empresa_id = p_empresa and user_id = auth.uid() and estado = 'activa'))
    then raise exception 'CORE_NO_PERMITIDO' using errcode = '42501'; end if;
  if p_prefijos is null or cardinality(p_prefijos) > 10 then raise exception 'CORE_DATOS: de 1 a 10 nombres cortos' using errcode = '22023'; end if;
  foreach p in array p_prefijos loop
    p := lower(btrim(coalesce(p, '')));
    if p ~ '^[a-z0-9][a-z0-9_-]{1,13}$' and not core.prefijo_ocupado(p, p_empresa) and not (p = any (r)) then r := r || p; end if;
  end loop;
  return r;
end $$;

revoke all on function core.prefijo_de(text), core.prefijo_ocupado(text, uuid) from public, anon, authenticated;
revoke all on function api.prefijos_libres(uuid, text[]) from public, anon;
grant execute on function api.prefijos_libres(uuid, text[]) to authenticated;

select jsonb_build_object('paso', 'core_prefijo_unico',
  'prefijo_de', core.prefijo_de('casamesero12') = 'casa' and core.prefijo_de('cajacaja1') = 'caja' and core.prefijo_de('juan.perez') is null,
  'anon', has_function_privilege('anon', 'api.prefijos_libres(uuid, text[])', 'execute'),
  'authenticated_ocupado', has_function_privilege('authenticated', 'core.prefijo_ocupado(text, uuid)', 'execute'),
  'authenticated_libres', has_function_privilege('authenticated', 'api.prefijos_libres(uuid, text[])', 'execute')) as core_prefijo_unico;
commit;
