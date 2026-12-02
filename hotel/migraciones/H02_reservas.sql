-- NEXA HOTEL · H02 · huéspedes y reservas por noches inclusivas (primera y última noche cuentan; la salida es la última noche + 1).
-- Dobles reservas imposibles en la base de datos: restricción de exclusión por habitación y rango de noches (btree_gist) mientras la reserva está activa.
-- Historial: no hay borrado; una reserva cancelada, no presentada o cerrada ya no cambia de fechas, habitación ni estado.
-- Permisos: ver = reservas.ver o checkin.operar; crear y modificar = reservas.gestionar; check-in, check-out y traslado (estado y habitación) = checkin.operar.
begin;
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

create table if not exists hot.huespedes (
  id bigint generated always as identity primary key, empresa_id uuid not null,
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  doc_tipo text check (doc_tipo in ('DPI', 'Pasaporte', 'Otro')), doc_num text check (doc_num is null or length(doc_num) <= 40),
  telefono text check (telefono is null or length(telefono) <= 40), correo text check (correo is null or (length(correo) <= 160 and correo like '%_@_%')),
  nit text check (nit is null or length(nit) <= 20), notas text check (notas is null or length(notas) <= 500),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, id)
);
create table if not exists hot.reservas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null, codigo text not null,
  huesped_id bigint not null, habitacion_id bigint not null,
  primera_noche date not null, ultima_noche date not null, adultos int not null default 1 check (adultos between 1 and 20), ninos int not null default 0 check (ninos between 0 and 20),
  estado text not null default 'confirmada' check (estado in ('tentativa', 'confirmada', 'en_casa', 'salida', 'cancelada', 'no_show')),
  total_hospedaje numeric(12,2) not null default 0 check (total_hospedaje >= 0), descuento numeric(12,2) not null default 0 check (descuento >= 0),
  origen text not null default 'directa' check (origen in ('directa', 'telefono', 'correo', 'mostrador')), notas text check (notas is null or length(notas) <= 500),
  motivo text check (motivo is null or length(motivo) <= 300), creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  check (ultima_noche >= primera_noche and ultima_noche - primera_noche < 366),
  unique (empresa_id, codigo), unique (empresa_id, id),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id),
  foreign key (empresa_id, huesped_id) references hot.huespedes (empresa_id, id),
  foreign key (empresa_id, habitacion_id) references hot.habitaciones (empresa_id, id)
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'reservas_sin_traslape') then
    alter table hot.reservas add constraint reservas_sin_traslape exclude using gist (habitacion_id with =, daterange(primera_noche, ultima_noche, '[]') with &&) where (estado in ('tentativa', 'confirmada', 'en_casa'));
  end if;
end $$;
create index if not exists huespedes_empresa_idx on hot.huespedes (empresa_id, actualizado_en desc);
create index if not exists huespedes_nombre_idx on hot.huespedes (empresa_id, lower(nombre));
create index if not exists reservas_empresa_idx on hot.reservas (empresa_id, actualizado_en desc);
create index if not exists reservas_hotel_fechas_idx on hot.reservas (hotel_id, primera_noche, ultima_noche);
create index if not exists reservas_huesped_idx on hot.reservas (huesped_id);

-- coherencia y reglas de negocio de la reserva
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
drop trigger if exists reservas_validar on hot.reservas; create trigger reservas_validar before insert or update on hot.reservas for each row execute function hot.validar_reserva();
drop trigger if exists reservas_tocar on hot.reservas; create trigger reservas_tocar before update on hot.reservas for each row execute function hot.tocar_actualizado();
drop trigger if exists huespedes_tocar on hot.huespedes; create trigger huespedes_tocar before update on hot.huespedes for each row execute function hot.tocar_actualizado();

alter table hot.huespedes enable row level security; alter table hot.reservas enable row level security;
drop policy if exists hue_sel on hot.huespedes; drop policy if exists hue_ins on hot.huespedes; drop policy if exists hue_upd on hot.huespedes;
create policy hue_sel on hot.huespedes for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]));
create policy hue_ins on hot.huespedes for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'reservas.gestionar') or core_rls.puede(empresa_id, 'hotel', 'checkin.operar'));
create policy hue_upd on hot.huespedes for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'reservas.gestionar') or core_rls.puede(empresa_id, 'hotel', 'checkin.operar'));
drop policy if exists res_sel on hot.reservas; drop policy if exists res_ins on hot.reservas; drop policy if exists res_upd on hot.reservas;
create policy res_sel on hot.reservas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]));
create policy res_ins on hot.reservas for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'reservas.gestionar'));
create policy res_upd on hot.reservas for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'reservas.gestionar') or core_rls.puede(empresa_id, 'hotel', 'checkin.operar'));
revoke all on hot.huespedes, hot.reservas from public, anon, authenticated;
grant select, insert on hot.huespedes, hot.reservas to authenticated;
grant update (nombre, doc_tipo, doc_num, telefono, correo, nit, notas) on hot.huespedes to authenticated;
grant update (habitacion_id, primera_noche, ultima_noche, adultos, ninos, estado, total_hospedaje, descuento, origen, notas, motivo) on hot.reservas to authenticated;

-- disponibilidad: habitaciones activas del hotel, libres en TODAS las noches del rango, con cupo para las personas; respeta RLS (security invoker)
create or replace function hot.habitaciones_libres(p_hotel bigint, p_primera date, p_ultima date, p_personas int default 1)
returns table (habitacion_id bigint, codigo text, tipo_id bigint, modulo_id bigint, nivel int, capacidad int, estado text)
language sql stable security invoker set search_path = '' as $$
  select hb.id, hb.codigo, hb.tipo_id, hb.modulo_id, hb.nivel, coalesce(t.capacidad, hb.capacidad), hb.estado
  from hot.habitaciones hb left join hot.tipos_habitacion t on t.id = hb.tipo_id
  where hb.hotel_id = p_hotel and hb.activo and hb.estado not in ('mantenimiento', 'fuera_de_servicio')
    and p_ultima >= p_primera and coalesce(t.capacidad, hb.capacidad) >= greatest(p_personas, 1)
    and not exists (select 1 from hot.reservas r where r.habitacion_id = hb.id and r.estado in ('tentativa', 'confirmada', 'en_casa')
                    and daterange(r.primera_noche, r.ultima_noche, '[]') && daterange(p_primera, p_ultima, '[]'))
  order by hb.modulo_id nulls last, hb.nivel nulls last, hb.codigo
$$;
revoke all on function hot.habitaciones_libres(bigint, date, date, int), hot.validar_reserva() from public, anon;
grant execute on function hot.habitaciones_libres(bigint, date, date, int) to authenticated;
revoke all on function hot.validar_reserva() from authenticated;
commit;
