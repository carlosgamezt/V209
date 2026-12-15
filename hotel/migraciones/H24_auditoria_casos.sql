-- NEXA HOTEL · H24 · auditoría por casos (Carlos, 15-dic-2026).
-- 1) hot.hoy(hotel): la fecha de HOY en la zona del hotel (hot.politicas.zona, por omisión America/Guatemala). El servidor corre en UTC: desde las 18:00 de Guatemala
--    current_date ya era «mañana» (rechazaba el check-in de una estadía de 1 noche, dejaba hacer el de mañana y fechaba los consumos al día siguiente).
-- 2) hot.hacer_checkin usa hot.hoy y, si el huésped llega tarde, las noches que no durmió se anulan y no se cobran (precio proporcional; queda en la bitácora).
-- 3) hot.validar_consumo fecha el consumo con hot.hoy del hotel.
-- 4) hot.validar_reserva: a quien ya está en casa no se le cancela ni se marca no show (se cierra con check-out).
-- Aditiva e idempotente; no cambia datos ni políticas. Funciones SECURITY INVOKER (respetan RLS). Reversión: hotel/migraciones/H24_reversion.sql.
begin;
create or replace function hot.hoy(p_hotel bigint) returns date language sql stable security invoker set search_path = '' as $$
  select (now() at time zone coalesce((select p.zona from hot.politicas p where p.hotel_id = p_hotel), 'America/Guatemala'))::date
$$;
revoke all on function hot.hoy(bigint) from public, anon;
grant execute on function hot.hoy(bigint) to authenticated;

create or replace function hot.hacer_checkin(p_reserva bigint, p_habitacion bigint default null) returns void language plpgsql security invoker set search_path = '' as $$
declare r hot.reservas; nueva bigint; est text; hoy date; n_tot int; n_perd int;
begin
  select * into r from hot.reservas where id = p_reserva for update;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  if not core_rls.puede(r.empresa_id, 'hotel', 'checkin.operar') then raise exception 'HOTEL_SIN_PERMISO: el check-in requiere checkin.operar' using errcode = '42501'; end if;
  hoy := hot.hoy(r.hotel_id);
  if r.estado not in ('tentativa', 'confirmada') then raise exception 'HOTEL_ESTADO: la reserva está %', r.estado using errcode = '23514'; end if;
  if r.primera_noche > hoy then raise exception 'HOTEL_FECHA: la llegada es el %; no se puede hacer el check-in antes', to_char(r.primera_noche, 'DD/MM/YYYY') using errcode = '23514'; end if;
  if r.ultima_noche < hoy then raise exception 'HOTEL_FECHA: la reserva ya terminó; márcala como no presentada' using errcode = '23514'; end if;
  nueva := coalesce(p_habitacion, r.habitacion_id);
  select estado into est from hot.habitaciones where id = nueva and empresa_id = r.empresa_id;
  if est is distinct from 'disponible' then raise exception 'HOTEL_HABITACION_NO_LISTA: la habitación no está lista (%); asigna otra', coalesce(est, 'no existe') using errcode = '23514'; end if;
  -- llegada tardía (decisión de Carlos 15-dic-2026): recepción confirma la llegada; las noches que no durmió se anulan y no se cobran (precio proporcional)
  n_perd := greatest(hoy - r.primera_noche, 0); n_tot := r.ultima_noche - r.primera_noche + 1;
  if n_perd > 0 and core_rls.puede(r.empresa_id, 'hotel', 'reservas.gestionar') then
    update hot.reservas set primera_noche = hoy, total_hospedaje = round(r.total_hospedaje * (n_tot - n_perd) / n_tot, 2) where id = p_reserva;
  end if;
  update hot.reservas set habitacion_id = nueva, estado = 'en_casa', checkin_en = now() where id = p_reserva;
  update hot.habitaciones set estado = 'ocupada' where id = nueva;
  insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (r.empresa_id, r.id, 'checkin', jsonb_build_object('habitacion', nueva, 'asignada', r.habitacion_id) || case when n_perd > 0 and core_rls.puede(r.empresa_id, 'hotel', 'reservas.gestionar') then jsonb_build_object('noches_anuladas', n_perd, 'llegada_reservada', r.primera_noche, 'total_antes', r.total_hospedaje) else '{}'::jsonb end);
end $$;

create or replace function hot.validar_consumo() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.creado_por := auth.uid(); new.anulado := false; new.motivo_anulacion := null;
    if new.fecha is null or new.fecha = current_date then new.fecha := hot.hoy((select r.hotel_id from hot.reservas r where r.id = new.reserva_id and r.empresa_id = new.empresa_id)); end if;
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
    if old.estado = 'en_casa' and new.estado in ('tentativa', 'confirmada', 'cancelada', 'no_show') then
      raise exception 'HOTEL_ESTADO: el huésped ya está en casa; se cierra con check-out' using errcode = '23514';
    end if;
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
commit;
