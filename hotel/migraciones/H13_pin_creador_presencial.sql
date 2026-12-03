-- NEXA HOTEL · H13: PIN de 4 dígitos (creador y temporales; decisión de Carlos 2026-12-03) con bloqueo progresivo (5 fallos: 15 min por cada fallo; 15 fallos sin acertar: 24 h).
-- Además, el PIN fijo del creador también desbloquea «quitar hotel» cuando lo escribe en la sesión de un cliente (propietario/administrador).
-- Decisión de Carlos 2026-12-03 («mi pin al ser ingresado debe de desbloquear la eliminación; este pin solo yo lo uso»).
-- hot.pin_creador_presencial(pin): compara con el PIN de los creadores activos (maestro); un fallo cuenta contra ese PIN (5 fallos lo bloquean 15 min, igual que H12).
-- hot.hotel_quitar: sigue exigiendo «habitaciones.gestionar» en la empresa del hotel; acepta el PIN de un solo uso vigente o el PIN fijo del creador.
-- Aditivo e idempotente. Reversión: hotel/migraciones/H13_reversion.sql (vuelve al hotel_quitar de H12).
begin;
create or replace function hot.pin_creador_ok(p_pin text) returns boolean language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from hot.pin_creador where user_id = auth.uid() for update;
  if r.user_id is null then raise exception 'HOTEL_PIN: primero configura tu PIN de creador' using errcode = '42501'; end if;
  if r.bloqueado_hasta is not null and r.bloqueado_hasta > now() then raise exception 'HOTEL_PIN: PIN de creador bloqueado por intentos fallidos; intenta más tarde' using errcode = '42501'; end if;
  if coalesce(p_pin, '') ~ '^[0-9]{4,8}$' and encode(sha256(convert_to(r.sal || p_pin, 'UTF8')), 'hex') = r.huella then
    update hot.pin_creador set intentos = 0, bloqueado_hasta = null where user_id = r.user_id; return true;
  end if;
  update hot.pin_creador set intentos = intentos + 1, bloqueado_hasta = case when intentos + 1 >= 15 then now() + interval '24 hours' when intentos + 1 >= 5 then now() + interval '15 minutes' end where user_id = r.user_id;
  return false;
end $$;
create or replace function hot.pin_creador_fijar(p_nuevo text, p_actual text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s text := replace(gen_random_uuid()::text, '-', '');
begin
  if not hot.es_creador() then raise exception 'HOTEL_PIN: solo el creador tiene PIN de creador' using errcode = '42501'; end if;
  if coalesce(p_nuevo, '') !~ '^[0-9]{4}$' then raise exception 'HOTEL_PIN: el PIN debe tener 4 dígitos' using errcode = '22023'; end if;
  if p_nuevo ~ '^(.)\1+$' or position(p_nuevo in '0123456789012345678909876543210') > 0 then raise exception 'HOTEL_PIN: elige un PIN menos obvio (sin repetidos ni consecutivos)' using errcode = '22023'; end if;
  if exists (select 1 from hot.pin_creador where user_id = auth.uid()) and not hot.pin_creador_ok(p_actual) then
    return jsonb_build_object('ok', false, 'error', 'El PIN actual no es correcto');
  end if;
  insert into hot.pin_creador (user_id, sal, huella) values (auth.uid(), s, encode(sha256(convert_to(s || p_nuevo, 'UTF8')), 'hex'))
    on conflict (user_id) do update set sal = excluded.sal, huella = excluded.huella, intentos = 0, bloqueado_hasta = null, actualizado_en = now();
  return jsonb_build_object('ok', true);
end $$;
create or replace function hot.pin_quitar_generar(p_hotel bigint, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e uuid; pin text; s text; v timestamptz := now() + interval '30 minutes';
begin
  if not hot.es_creador() then raise exception 'HOTEL_PIN: solo el creador genera el PIN para quitar hoteles' using errcode = '42501'; end if;
  select empresa_id into e from hot.hoteles where id = p_hotel and activo;
  if e is null then raise exception 'HOTEL_PIN: el hotel no existe o ya está quitado' using errcode = 'P0002'; end if;
  if not hot.pin_creador_ok(p_pin) then return jsonb_build_object('ok', false, 'error', 'PIN de creador incorrecto'); end if;
  update hot.pines_quitar set vence_en = now() where hotel_id = p_hotel and usado_en is null and vence_en > now();
  pin := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 10000)::text, 4, '0');
  s := replace(gen_random_uuid()::text, '-', '');
  insert into hot.pines_quitar (empresa_id, hotel_id, sal, huella, creado_por, vence_en) values (e, p_hotel, s, encode(sha256(convert_to(s || pin, 'UTF8')), 'hex'), auth.uid(), v);
  return jsonb_build_object('ok', true, 'pin', pin, 'vence_en', v);
end $$;
create or replace function hot.pin_creador_presencial(p_pin text) returns boolean language plpgsql security definer set search_path = '' as $$
declare r record; ok boolean := false;
begin
  if coalesce(p_pin, '') !~ '^[0-9]{4,8}$' then return false; end if;
  for r in select p.* from hot.pin_creador p join core.plataforma_admins a on a.user_id = p.user_id and a.activo and a.nivel = 'maestro'
           where p.bloqueado_hasta is null or p.bloqueado_hasta <= now() for update of p loop
    if encode(sha256(convert_to(r.sal || p_pin, 'UTF8')), 'hex') = r.huella then
      update hot.pin_creador set intentos = 0, bloqueado_hasta = null where user_id = r.user_id; ok := true;
    end if;
  end loop;
  if not ok then
    update hot.pin_creador p set intentos = p.intentos + 1, bloqueado_hasta = case when p.intentos + 1 >= 15 then now() + interval '24 hours' when p.intentos + 1 >= 5 then now() + interval '15 minutes' end
      where (p.bloqueado_hasta is null or p.bloqueado_hasta <= now()) and exists (select 1 from core.plataforma_admins a where a.user_id = p.user_id and a.activo and a.nivel = 'maestro');
  end if;
  return ok;
end $$;
revoke all on function hot.pin_creador_presencial(text) from public, anon, authenticated;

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
  if r.id is not null and coalesce(p_pin, '') ~ '^[0-9]{4,6}$' and encode(sha256(convert_to(r.sal || p_pin, 'UTF8')), 'hex') = r.huella then
    update hot.pines_quitar set usado_en = now(), usado_por = auth.uid() where id = r.id;
    update hot.hoteles set activo = false where id = p_hotel;
    return jsonb_build_object('ok', true, 'con', 'pin_un_uso');
  end if;
  if hot.pin_creador_presencial(p_pin) then
    update hot.hoteles set activo = false where id = p_hotel;
    return jsonb_build_object('ok', true, 'con', 'pin_creador_presencial');
  end if;
  if r.id is not null then update hot.pines_quitar set intentos = intentos + 1 where id = r.id; end if;
  return jsonb_build_object('ok', false, 'error', 'PIN incorrecto', 'intentos_restantes', case when r.id is null then null else greatest(0, 4 - r.intentos) end);
end $$;
revoke all on function hot.hotel_quitar(bigint, text) from public, anon;
grant execute on function hot.hotel_quitar(bigint, text) to authenticated;
commit;
