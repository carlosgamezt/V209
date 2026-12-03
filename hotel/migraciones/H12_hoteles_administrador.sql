-- NEXA HOTEL · H12: el propietario y el administrador del hotel (permiso «habitaciones.gestionar») dan de alta y renombran hoteles de SU empresa;
-- QUITAR un hotel (desactivarlo, nunca borrarlo) exige un PIN. Dos PIN (decisión de Carlos 2026-12-03): el PIN FIJO del creador (único, él lo configura
-- y lo cambia) para cuando él quita un hotel, y PIN DE UN SOLO USO que el creador genera para un cliente que necesite quitar un hotel.
-- · hoteles_ins: ya no exige ser el creador (sí el permiso en esa empresa).
-- · hot.proteger_hotel(): una sesión normal no puede cambiar «activo» de un hotel; solo el creador o la función hot.hotel_quitar (con PIN válido).
-- · hot.pines_quitar: PIN de 6 dígitos guardado solo como huella sha256 con sal; vence en 30 min; 1 uso; 5 intentos fallidos lo anulan. Sin acceso directo (RLS sin políticas).
-- · hot.pin_creador: huella del PIN fijo del creador (6 a 8 dígitos, sha256 con sal; 5 fallos lo bloquean 15 min). hot.pin_creador_fijar(nuevo, actual): solo el creador;
--   para cambiarlo pide el actual. hot.pin_creador_estado(): dice si ya lo configuró.
-- · hot.pin_quitar_generar(hotel, pin_creador) SECURITY DEFINER: solo el creador y con su PIN fijo; devuelve el PIN una vez. hot.hotel_quitar(hotel, pin) SECURITY DEFINER: exige permiso
--   «habitaciones.gestionar» en la empresa del hotel y el PIN de ESE hotel. Justificación de SECURITY DEFINER: la tabla de PIN no es legible por nadie.
-- Aditivo e idempotente. Reversión: hotel/migraciones/H12_reversion.sql (vuelve a la regla de H07; no borra datos).
begin;
drop policy if exists hoteles_ins on hot.hoteles;
create policy hoteles_ins on hot.hoteles for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));

create table if not exists hot.pines_quitar (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  sal text not null, huella text not null, creado_por uuid, creado_en timestamptz not null default now(), vence_en timestamptz not null,
  intentos int not null default 0, usado_en timestamptz, usado_por uuid,
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
alter table hot.pines_quitar enable row level security;
revoke all on hot.pines_quitar from public, anon, authenticated;

create or replace function hot.proteger_hotel() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.activo is distinct from old.activo and current_user in ('authenticated', 'anon') and not hot.es_creador() then
    raise exception 'HOTEL_PIN: para quitar o reactivar un hotel se necesita el PIN que genera el creador' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function hot.proteger_hotel() from public, anon, authenticated;
drop trigger if exists hoteles_proteger on hot.hoteles; create trigger hoteles_proteger before update on hot.hoteles for each row execute function hot.proteger_hotel();

create table if not exists hot.pin_creador (
  user_id uuid primary key, sal text not null, huella text not null, intentos int not null default 0, bloqueado_hasta timestamptz,
  actualizado_en timestamptz not null default now()
);
alter table hot.pin_creador enable row level security;
revoke all on hot.pin_creador from public, anon, authenticated;

-- comprueba el PIN fijo del creador de la sesión; cuenta fallos y bloquea 15 min al quinto
create or replace function hot.pin_creador_ok(p_pin text) returns boolean language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from hot.pin_creador where user_id = auth.uid() for update;
  if r.user_id is null then raise exception 'HOTEL_PIN: primero configura tu PIN de creador' using errcode = '42501'; end if;
  if r.bloqueado_hasta is not null and r.bloqueado_hasta > now() then raise exception 'HOTEL_PIN: PIN de creador bloqueado por intentos fallidos; espera 15 minutos' using errcode = '42501'; end if;
  if coalesce(p_pin, '') ~ '^[0-9]{6,8}$' and encode(sha256(convert_to(r.sal || p_pin, 'UTF8')), 'hex') = r.huella then
    update hot.pin_creador set intentos = 0, bloqueado_hasta = null where user_id = r.user_id; return true;
  end if;
  update hot.pin_creador set intentos = intentos + 1, bloqueado_hasta = case when intentos + 1 >= 5 then now() + interval '15 minutes' end where user_id = r.user_id;
  return false;
end $$;
revoke all on function hot.pin_creador_ok(text) from public, anon, authenticated;

create or replace function hot.pin_creador_estado() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('creador', hot.es_creador(), 'configurado', hot.es_creador() and exists (select 1 from hot.pin_creador where user_id = auth.uid()))
$$;
revoke all on function hot.pin_creador_estado() from public, anon;
grant execute on function hot.pin_creador_estado() to authenticated;

create or replace function hot.pin_creador_fijar(p_nuevo text, p_actual text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s text := replace(gen_random_uuid()::text, '-', '');
begin
  if not hot.es_creador() then raise exception 'HOTEL_PIN: solo el creador tiene PIN de creador' using errcode = '42501'; end if;
  if coalesce(p_nuevo, '') !~ '^[0-9]{6,8}$' then raise exception 'HOTEL_PIN: el PIN debe tener de 6 a 8 dígitos' using errcode = '22023'; end if;
  if p_nuevo ~ '^(.)\1+$' or position(p_nuevo in '0123456789012345678909876543210') > 0 then raise exception 'HOTEL_PIN: elige un PIN menos obvio (sin repetidos ni consecutivos)' using errcode = '22023'; end if;
  if exists (select 1 from hot.pin_creador where user_id = auth.uid()) and not hot.pin_creador_ok(p_actual) then
    return jsonb_build_object('ok', false, 'error', 'El PIN actual no es correcto');
  end if;
  insert into hot.pin_creador (user_id, sal, huella) values (auth.uid(), s, encode(sha256(convert_to(s || p_nuevo, 'UTF8')), 'hex'))
    on conflict (user_id) do update set sal = excluded.sal, huella = excluded.huella, intentos = 0, bloqueado_hasta = null, actualizado_en = now();
  return jsonb_build_object('ok', true);
end $$;
revoke all on function hot.pin_creador_fijar(text, text) from public, anon;
grant execute on function hot.pin_creador_fijar(text, text) to authenticated;

create or replace function hot.pin_quitar_generar(p_hotel bigint, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e uuid; pin text; s text; v timestamptz := now() + interval '30 minutes';
begin
  if not hot.es_creador() then raise exception 'HOTEL_PIN: solo el creador genera el PIN para quitar hoteles' using errcode = '42501'; end if;
  select empresa_id into e from hot.hoteles where id = p_hotel and activo;
  if e is null then raise exception 'HOTEL_PIN: el hotel no existe o ya está quitado' using errcode = 'P0002'; end if;
  if not hot.pin_creador_ok(p_pin) then return jsonb_build_object('ok', false, 'error', 'PIN de creador incorrecto'); end if;
  update hot.pines_quitar set vence_en = now() where hotel_id = p_hotel and usado_en is null and vence_en > now();
  pin := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 1000000)::text, 6, '0');
  s := replace(gen_random_uuid()::text, '-', '');
  insert into hot.pines_quitar (empresa_id, hotel_id, sal, huella, creado_por, vence_en) values (e, p_hotel, s, encode(sha256(convert_to(s || pin, 'UTF8')), 'hex'), auth.uid(), v);
  return jsonb_build_object('ok', true, 'pin', pin, 'vence_en', v);
end $$;
revoke all on function hot.pin_quitar_generar(bigint, text) from public, anon;
grant execute on function hot.pin_quitar_generar(bigint, text) to authenticated;

create or replace function hot.hotel_quitar(p_hotel bigint, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e uuid; r record;
begin
  select empresa_id into e from hot.hoteles where id = p_hotel and activo;
  if e is null then raise exception 'HOTEL_PIN: el hotel no existe o ya está quitado' using errcode = 'P0002'; end if;
  if hot.es_creador() then
    if not hot.pin_creador_ok(p_pin) then return jsonb_build_object('ok', false, 'error', 'PIN de creador incorrecto'); end if;
    update hot.hoteles set activo = false where id = p_hotel;
    return jsonb_build_object('ok', true, 'con', 'pin_creador');
  end if;
  if not core_rls.puede(e, 'hotel', 'habitaciones.gestionar') then raise exception 'HOTEL_SIN_PERMISO: no administras este hotel' using errcode = '42501'; end if;
  select * into r from hot.pines_quitar where hotel_id = p_hotel and usado_en is null and vence_en > now() and intentos < 5 order by id desc limit 1 for update;
  if r.id is null then raise exception 'HOTEL_PIN: no hay un PIN vigente para este hotel; pídeselo al creador' using errcode = '42501'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{6}$' or encode(sha256(convert_to(r.sal || p_pin, 'UTF8')), 'hex') <> r.huella then
    update hot.pines_quitar set intentos = intentos + 1 where id = r.id;
    return jsonb_build_object('ok', false, 'error', 'PIN incorrecto', 'intentos_restantes', greatest(0, 4 - r.intentos));
  end if;
  update hot.pines_quitar set usado_en = now(), usado_por = auth.uid() where id = r.id;
  update hot.hoteles set activo = false where id = p_hotel;
  return jsonb_build_object('ok', true, 'con', 'pin_un_uso');
end $$;
revoke all on function hot.hotel_quitar(bigint, text) from public, anon;
grant execute on function hot.hotel_quitar(bigint, text) to authenticated;
commit;
