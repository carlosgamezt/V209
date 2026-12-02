-- NEXA HOTEL · H03 · estadías: check-in, check-out, traslado de habitación, consumos cargados a la estadía y bitácora de eventos.
-- Aditiva e idempotente sobre H02. Funciones SECURITY INVOKER: todo pasa por las políticas RLS y los permisos de la persona (checkin.operar, caja.cobrar).
-- No hay borrado: un consumo se anula con motivo; la bitácora solo admite altas.
begin;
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
commit;
