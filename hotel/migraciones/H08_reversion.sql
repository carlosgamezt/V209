-- Reversión de H08 (cobro en el check-in). Respalda los movimientos y eventos que usan lo nuevo en hot.respaldo_h08 y vuelve a las funciones de H04.
-- Conserva los datos: las columnas nuevas (boleta, fecha_pago, verificado…) se quedan con su contenido; las restricciones vuelven a la versión de H04 como NOT VALID
-- para que los recibos «Depósito bancario» y los eventos «pago_verificado» ya registrados no se pierdan.
begin;
create table if not exists hot.respaldo_h08 (respaldado_en timestamptz not null default now(), tabla text not null, fila jsonb not null);
alter table hot.respaldo_h08 enable row level security;
revoke all on hot.respaldo_h08 from public, anon, authenticated;
insert into hot.respaldo_h08 (tabla, fila) select 'movimientos', to_jsonb(x) from hot.movimientos x where x.boleta is not null or x.fecha_pago is not null or x.verificado is not null or x.cobro_grupo is not null or x.metodo = 'Depósito bancario';
insert into hot.respaldo_h08 (tabla, fila) select 'eventos', to_jsonb(x) from hot.eventos x where x.tipo = 'pago_verificado';
drop function if exists hot.checkin_con_cobro(bigint, bigint, jsonb, jsonb);
drop function if exists hot.registrar_cobro(bigint, jsonb, jsonb);
revoke update (verificado) on hot.movimientos from authenticated;
alter table hot.movimientos drop constraint if exists movimientos_metodo_check;
alter table hot.movimientos add constraint movimientos_metodo_check check (metodo in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito')) not valid;
alter table hot.eventos drop constraint if exists eventos_tipo_check;
alter table hot.eventos add constraint eventos_tipo_check check (tipo in ('checkin', 'checkout', 'traslado', 'consumo', 'consumo_anulado', 'caja_abierta', 'caja_cerrada', 'movimiento', 'movimiento_anulado')) not valid;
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
create or replace function hot.evento_caja() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'cajas' then
    if tg_op = 'INSERT' then insert into hot.eventos (empresa_id, tipo, detalle) values (new.empresa_id, 'caja_abierta', jsonb_build_object('caja', new.id, 'hotel', new.hotel_id, 'fondo', new.fondo));
    elsif new.cerrada_en is not null and old.cerrada_en is null then insert into hot.eventos (empresa_id, tipo, detalle) values (new.empresa_id, 'caja_cerrada', jsonb_build_object('caja', new.id, 'esperado', new.esperado, 'contado', new.contado, 'diferencia', new.diferencia)); end if;
  elsif tg_op = 'INSERT' then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'movimiento', jsonb_build_object('recibo', new.recibo, 'tipo', new.tipo, 'metodo', new.metodo, 'monto', new.monto));
  elsif new.anulado and not old.anulado then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'movimiento_anulado', jsonb_build_object('recibo', new.recibo, 'monto', new.monto, 'motivo', new.motivo_anulacion)); end if;
  return null;
end $$;
commit;
