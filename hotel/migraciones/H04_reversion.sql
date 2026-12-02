-- Reversión de H04 (caja). Respalda turnos y movimientos en hot.respaldo_h04 y vuelve a la versión de H03 (check-out sin saldo cero).
begin;
create table if not exists hot.respaldo_h04 (respaldado_en timestamptz not null default now(), tabla text not null, fila jsonb not null);
revoke all on hot.respaldo_h04 from public, anon, authenticated;
insert into hot.respaldo_h04 (tabla, fila) select 'cajas', to_jsonb(x) from hot.cajas x;
insert into hot.respaldo_h04 (tabla, fila) select 'movimientos', to_jsonb(x) from hot.movimientos x;
drop policy if exists res_sel_caja on hot.reservas;
drop function if exists hot.huespedes_nombres(bigint[]);
drop table if exists hot.movimientos; drop table if exists hot.cajas;
drop function if exists hot.validar_movimiento(); drop function if exists hot.validar_caja(); drop function if exists hot.evento_caja(); drop function if exists hot.cuenta(bigint);
-- la bitácora conserva sus filas de caja como respaldo antes de volver a la restricción de H03
insert into hot.respaldo_h04 (tabla, fila) select 'eventos', to_jsonb(x) from hot.eventos x where tipo in ('caja_abierta', 'caja_cerrada', 'movimiento', 'movimiento_anulado');
alter table hot.eventos drop constraint if exists eventos_tipo_check;
alter table hot.eventos add constraint eventos_tipo_check check (tipo in ('checkin', 'checkout', 'traslado', 'consumo', 'consumo_anulado', 'caja_abierta', 'caja_cerrada', 'movimiento', 'movimiento_anulado')) not valid;
drop policy if exists eve_ins on hot.eventos;
create policy eve_ins on hot.eventos for insert to authenticated with check (por = auth.uid() and (core_rls.puede(empresa_id, 'hotel', 'checkin.operar') or core_rls.puede(empresa_id, 'hotel', 'caja.cobrar') or core_rls.puede(empresa_id, 'hotel', 'caja.anular')));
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
commit;
