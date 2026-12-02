-- NEXA HOTEL · H04 · caja: turnos (apertura y cierre con arqueo), movimientos con recibo interno (anticipos, pagos, depósitos, aplicación y devolución), anulación con motivo y check-out con saldo cero.
-- Sin pagos reales: son registros internos; la factura FEL llegará por CORE (V10). Aditiva e idempotente sobre H03.
-- Las reglas viven en disparadores (valen aunque alguien escriba directo en la tabla); las funciones son SECURITY INVOKER salvo hot.huespedes_nombres (justificada abajo).
begin;

create table if not exists hot.cajas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  fondo numeric(12,2) not null default 0 check (fondo >= 0), abierta_por uuid default auth.uid(), abierta_en timestamptz not null default now(),
  cerrada_por uuid, cerrada_en timestamptz, contado numeric(12,2) check (contado is null or contado >= 0), esperado numeric(12,2), diferencia numeric(12,2),
  notas text check (notas is null or length(notas) <= 300), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, id), foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
create unique index if not exists cajas_una_abierta on hot.cajas (hotel_id) where cerrada_en is null;
create table if not exists hot.movimientos (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null, caja_id bigint, reserva_id bigint,
  tipo text not null check (tipo in ('anticipo', 'pago', 'deposito', 'aplica_deposito', 'devolucion_deposito', 'devolucion')),
  metodo text not null default 'Efectivo' check (metodo in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito')),
  monto numeric(12,2) not null check (monto > 0 and monto < 1000000), concepto text check (concepto is null or length(concepto) <= 160),
  recibo text, anulado boolean not null default false, motivo_anulacion text check (motivo_anulacion is null or length(motivo_anulacion) <= 300),
  creado_por uuid default auth.uid(), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, recibo),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id), foreign key (empresa_id, caja_id) references hot.cajas (empresa_id, id),
  foreign key (empresa_id, reserva_id) references hot.reservas (empresa_id, id)
);
create index if not exists movimientos_reserva_idx on hot.movimientos (reserva_id);
create index if not exists movimientos_caja_idx on hot.movimientos (caja_id);
create index if not exists movimientos_empresa_idx on hot.movimientos (empresa_id, actualizado_en desc);
create index if not exists cajas_empresa_idx on hot.cajas (empresa_id, actualizado_en desc);
do $$ begin alter table hot.eventos drop constraint if exists eventos_tipo_check; alter table hot.eventos add constraint eventos_tipo_check check (tipo in ('checkin', 'checkout', 'traslado', 'consumo', 'consumo_anulado', 'caja_abierta', 'caja_cerrada', 'movimiento', 'movimiento_anulado')); end $$;

-- estado de cuenta de una reserva (lo que ve quien la consulta, por RLS)
create or replace function hot.cuenta(p_reserva bigint) returns table (cargos numeric, pagado numeric, saldo numeric, deposito_disponible numeric)
language sql stable security invoker set search_path = '' as $$
  with r as (select total_hospedaje from hot.reservas where id = p_reserva),
  c as (select coalesce(sum(monto), 0) s from hot.consumos where reserva_id = p_reserva and not anulado),
  m as (select coalesce(sum(case when tipo in ('anticipo', 'pago', 'aplica_deposito') then monto when tipo = 'devolucion' then -monto else 0 end), 0) pag,
               coalesce(sum(case when tipo = 'deposito' then monto when tipo in ('aplica_deposito', 'devolucion_deposito') then -monto else 0 end), 0) dep
        from hot.movimientos where reserva_id = p_reserva and not anulado)
  select (select total_hospedaje from r) + c.s, m.pag, (select total_hospedaje from r) + c.s - m.pag, m.dep from c, m
$$;

-- caja: una abierta por hotel; al cerrar se calcula el efectivo esperado y la diferencia; un turno cerrado no cambia
create or replace function hot.validar_caja() returns trigger language plpgsql set search_path = '' as $$
declare esp numeric;
begin
  if tg_op = 'INSERT' then
    if not core_rls.puede(new.empresa_id, 'hotel', 'caja.operar') then raise exception 'HOTEL_SIN_PERMISO: abrir caja requiere caja.operar' using errcode = '42501'; end if;
    new.abierta_por := auth.uid(); new.abierta_en := now(); new.cerrada_por := null; new.cerrada_en := null; new.contado := null; new.esperado := null; new.diferencia := null;
    return new;
  end if;
  if old.cerrada_en is not null then raise exception 'HOTEL_HISTORIAL: un turno de caja cerrado no se modifica' using errcode = '23514'; end if;
  if new.fondo is distinct from old.fondo or new.hotel_id is distinct from old.hotel_id or new.abierta_por is distinct from old.abierta_por or new.abierta_en is distinct from old.abierta_en then
    raise exception 'HOTEL_HISTORIAL: el fondo y la apertura no cambian' using errcode = '23514';
  end if;
  if not core_rls.puede(old.empresa_id, 'hotel', 'caja.operar') then raise exception 'HOTEL_SIN_PERMISO: cerrar caja requiere caja.operar' using errcode = '42501'; end if;
  if new.contado is null then raise exception 'HOTEL_ARQUEO: escribe el efectivo contado para cerrar' using errcode = '23514'; end if;
  select old.fondo + coalesce(sum(case when tipo in ('anticipo', 'pago', 'deposito') then monto when tipo in ('devolucion', 'devolucion_deposito') then -monto else 0 end), 0) into esp
    from hot.movimientos where caja_id = old.id and not anulado and metodo = 'Efectivo';
  new.cerrada_en := now(); new.cerrada_por := auth.uid(); new.esperado := esp; new.diferencia := new.contado - esp;
  return new;
end $$;
drop trigger if exists cajas_validar on hot.cajas; create trigger cajas_validar before insert or update on hot.cajas for each row execute function hot.validar_caja();
drop trigger if exists cajas_tocar on hot.cajas; create trigger cajas_tocar before update on hot.cajas for each row execute function hot.tocar_actualizado();

-- movimientos: caja abierta del hotel, reglas por tipo, recibo automático; solo se anulan (con motivo, con la caja aún abierta)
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
drop trigger if exists movimientos_validar on hot.movimientos; create trigger movimientos_validar before insert or update on hot.movimientos for each row execute function hot.validar_movimiento();
drop trigger if exists movimientos_tocar on hot.movimientos; create trigger movimientos_tocar before update on hot.movimientos for each row execute function hot.tocar_actualizado();
create or replace function hot.evento_caja() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'cajas' then
    if tg_op = 'INSERT' then insert into hot.eventos (empresa_id, tipo, detalle) values (new.empresa_id, 'caja_abierta', jsonb_build_object('caja', new.id, 'hotel', new.hotel_id, 'fondo', new.fondo));
    elsif new.cerrada_en is not null and old.cerrada_en is null then insert into hot.eventos (empresa_id, tipo, detalle) values (new.empresa_id, 'caja_cerrada', jsonb_build_object('caja', new.id, 'esperado', new.esperado, 'contado', new.contado, 'diferencia', new.diferencia)); end if;
  elsif tg_op = 'INSERT' then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'movimiento', jsonb_build_object('recibo', new.recibo, 'tipo', new.tipo, 'metodo', new.metodo, 'monto', new.monto));
  elsif new.anulado and not old.anulado then insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (new.empresa_id, new.reserva_id, 'movimiento_anulado', jsonb_build_object('recibo', new.recibo, 'monto', new.monto, 'motivo', new.motivo_anulacion)); end if;
  return null;
end $$;
drop trigger if exists cajas_evento on hot.cajas; create trigger cajas_evento after insert or update on hot.cajas for each row execute function hot.evento_caja();
drop trigger if exists movimientos_evento on hot.movimientos; create trigger movimientos_evento after insert or update on hot.movimientos for each row execute function hot.evento_caja();

-- check-out (reemplaza la versión de H03): exige saldo cero y depósito devuelto o aplicado
create or replace function hot.hacer_checkout(p_reserva bigint) returns void language plpgsql security invoker set search_path = '' as $$
declare r hot.reservas; cu record;
begin
  select * into r from hot.reservas where id = p_reserva for update;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  if not core_rls.puede(r.empresa_id, 'hotel', 'checkin.operar') then raise exception 'HOTEL_SIN_PERMISO: el check-out requiere checkin.operar' using errcode = '42501'; end if;
  if r.estado <> 'en_casa' then raise exception 'HOTEL_ESTADO: la reserva no está en casa' using errcode = '23514'; end if;
  select * into cu from hot.cuenta(r.id);
  if cu.saldo > 0 then raise exception 'HOTEL_SALDO: hay saldo pendiente de % ; cóbralo o aplica el depósito antes de cerrar', cu.saldo using errcode = '23514'; end if;
  if cu.deposito_disponible > 0 then raise exception 'HOTEL_DEPOSITO: devuelve o aplica el depósito (%) antes de cerrar', cu.deposito_disponible using errcode = '23514'; end if;
  update hot.reservas set estado = 'salida', checkout_en = now() where id = p_reserva;
  update hot.habitaciones set estado = 'limpieza' where id = r.habitacion_id;
  insert into hot.eventos (empresa_id, reserva_id, tipo, detalle) values (r.empresa_id, r.id, 'checkout', jsonb_build_object('habitacion', r.habitacion_id, 'ultima_noche', r.ultima_noche, 'cargos', cu.cargos));
end $$;

-- el cajero ve reservas para cobrar, pero del huésped solo el nombre (matriz aprobada el 2-dic-2026).
-- SECURITY DEFINER justificado: el cajero no tiene acceso a hot.huespedes; la función devuelve SOLO id y nombre y solo de empresas donde la persona tiene caja.ver.
create or replace function hot.huespedes_nombres(p_ids bigint[]) returns table (id bigint, nombre text) language sql stable security definer set search_path = '' as $$
  select h.id, h.nombre from hot.huespedes h where h.id = any (p_ids) and h.empresa_id = any (core_rls.empresas_con('hotel', 'caja.ver'))
$$;

alter table hot.cajas enable row level security; alter table hot.movimientos enable row level security;
drop policy if exists caj_sel on hot.cajas; drop policy if exists caj_ins on hot.cajas; drop policy if exists caj_upd on hot.cajas;
create policy caj_sel on hot.cajas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.operar'))::uuid[]));
create policy caj_ins on hot.cajas for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'caja.operar'));
create policy caj_upd on hot.cajas for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.operar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'caja.operar'));
drop policy if exists mov_sel on hot.movimientos; drop policy if exists mov_ins on hot.movimientos; drop policy if exists mov_upd on hot.movimientos;
create policy mov_sel on hot.movimientos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]));
create policy mov_ins on hot.movimientos for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'caja.cobrar'));
create policy mov_upd on hot.movimientos for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.anular'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'caja.anular'));
-- quien cobra necesita ver la reserva (sin datos del huésped: esos siguen en hot.huespedes)
drop policy if exists res_sel_caja on hot.reservas;
create policy res_sel_caja on hot.reservas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]));
revoke all on hot.cajas, hot.movimientos from public, anon, authenticated;
grant select, insert on hot.cajas, hot.movimientos to authenticated;
grant update (contado, notas) on hot.cajas to authenticated;
grant update (anulado, motivo_anulacion) on hot.movimientos to authenticated;
revoke all on function hot.cuenta(bigint), hot.huespedes_nombres(bigint[]), hot.validar_caja(), hot.validar_movimiento(), hot.evento_caja() from public, anon;
revoke all on function hot.validar_caja(), hot.validar_movimiento(), hot.evento_caja() from authenticated;
grant execute on function hot.cuenta(bigint), hot.huespedes_nombres(bigint[]) to authenticated;
-- la bitácora acepta los eventos de caja de quien opera, cobra o anula
drop policy if exists eve_ins on hot.eventos;
create policy eve_ins on hot.eventos for insert to authenticated with check (por = auth.uid() and (core_rls.puede(empresa_id, 'hotel', 'checkin.operar') or core_rls.puede(empresa_id, 'hotel', 'caja.cobrar') or core_rls.puede(empresa_id, 'hotel', 'caja.anular') or core_rls.puede(empresa_id, 'hotel', 'caja.operar')));
commit;
