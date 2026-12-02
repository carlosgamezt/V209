-- NEXA HOTEL · H05 · tarifas por temporada, políticas del hotel (fin de semana, estadía larga, anticipo, cancelación) y reportes en PostgreSQL.
-- Aditiva e idempotente sobre H04. No borra datos: las temporadas se desactivan; una tarifa se cambia de precio (las reservas guardan su total, el historial no cambia).
-- Permisos: ver tarifas y políticas = reservas.ver, checkin.operar o habitaciones.gestionar; modificarlas = habitaciones.gestionar.
-- Reportes de ocupación, ADR, RevPAR e ingresos por tipo = reportes.ver; reporte de caja = reportes.caja. Todas las funciones son SECURITY INVOKER (respetan RLS).
begin;

create table if not exists hot.politicas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  hora_checkin time not null default '15:00', hora_checkout time not null default '12:00',
  iva numeric(5,2) not null default 12 check (iva between 0 and 50), turismo numeric(5,2) not null default 10 check (turismo between 0 and 50),
  anticipo_pct numeric(5,2) not null default 30 check (anticipo_pct between 0 and 100),
  finde_pct numeric(5,2) not null default 0 check (finde_pct between 0 and 100),
  larga_noches int not null default 7 check (larga_noches between 2 and 60), larga_pct numeric(5,2) not null default 0 check (larga_pct between 0 and 80),
  cancel_horas int not null default 48 check (cancel_horas between 0 and 720),
  texto_cancelacion text check (texto_cancelacion is null or length(texto_cancelacion) <= 500),
  zona text not null default 'America/Guatemala' check (length(zona) <= 60),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (hotel_id), foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
create table if not exists hot.temporadas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null,
  nombre text not null check (length(btrim(nombre)) between 1 and 80), tipo text not null check (tipo in ('alta', 'feriado')),
  desde date not null, hasta date not null, activo boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  check (hasta >= desde and hasta - desde < 366),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'temporadas_sin_traslape') then
    alter table hot.temporadas add constraint temporadas_sin_traslape exclude using gist (hotel_id with =, daterange(desde, hasta, '[]') with &&) where (activo);
  end if;
end $$;
create table if not exists hot.tarifas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null, tipo_id bigint not null,
  temporada text not null check (temporada in ('baja', 'alta', 'feriado')), precio numeric(12,2) not null check (precio >= 0 and precio < 1000000),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (tipo_id, temporada),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id), foreign key (empresa_id, tipo_id) references hot.tipos_habitacion (empresa_id, id)
);
create index if not exists politicas_empresa_idx on hot.politicas (empresa_id, actualizado_en desc);
create index if not exists temporadas_hotel_idx on hot.temporadas (hotel_id, desde);
create index if not exists tarifas_hotel_idx on hot.tarifas (hotel_id);
create index if not exists movimientos_hotel_fecha_idx on hot.movimientos (hotel_id, creado_en);

-- coherencia: la tarifa es del mismo hotel que su tipo; hotel y tipo no cambian; la zona horaria existe
create or replace function hot.validar_tarifa() returns trigger language plpgsql set search_path = '' as $$
declare th bigint;
begin
  if tg_op = 'UPDATE' and (new.hotel_id is distinct from old.hotel_id or new.tipo_id is distinct from old.tipo_id or new.temporada is distinct from old.temporada) then
    raise exception 'HOTEL_INMUTABLE: hotel, tipo y temporada de una tarifa no cambian' using errcode = '23514';
  end if;
  select hotel_id into th from hot.tipos_habitacion where id = new.tipo_id and empresa_id = new.empresa_id;
  if th is distinct from new.hotel_id then raise exception 'HOTEL_JERARQUIA: el tipo de habitación no pertenece al hotel' using errcode = '23514'; end if;
  return new;
end $$;
create or replace function hot.validar_politica() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.hotel_id is distinct from old.hotel_id then raise exception 'HOTEL_INMUTABLE: el hotel de la política no cambia' using errcode = '23514'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.zona) then raise exception 'HOTEL_ZONA: zona horaria desconocida' using errcode = '23514'; end if;
  return new;
end $$;
create or replace function hot.validar_temporada() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.hotel_id is distinct from old.hotel_id then raise exception 'HOTEL_INMUTABLE: el hotel de la temporada no cambia' using errcode = '23514'; end if;
  return new;
end $$;
drop trigger if exists tarifas_validar on hot.tarifas; create trigger tarifas_validar before insert or update on hot.tarifas for each row execute function hot.validar_tarifa();
drop trigger if exists politicas_validar on hot.politicas; create trigger politicas_validar before insert or update on hot.politicas for each row execute function hot.validar_politica();
drop trigger if exists temporadas_validar on hot.temporadas; create trigger temporadas_validar before insert or update on hot.temporadas for each row execute function hot.validar_temporada();

do $$ declare t text; begin
  foreach t in array array['politicas','temporadas','tarifas'] loop
    execute format('drop trigger if exists %1$s_tocar on hot.%1$I; create trigger %1$s_tocar before update on hot.%1$I for each row execute function hot.tocar_actualizado()', t);
    execute format('alter table hot.%I enable row level security', t);
    execute format('drop policy if exists %1$s_sel on hot.%1$I; drop policy if exists %1$s_ins on hot.%1$I; drop policy if exists %1$s_upd on hot.%1$I', t);
    execute format($p$create policy %1$s_sel on hot.%1$I for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'checkin.operar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'habitaciones.gestionar'))::uuid[]))$p$, t);
    execute format($p$create policy %1$s_ins on hot.%1$I for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'))$p$, t);
    execute format($p$create policy %1$s_upd on hot.%1$I for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'habitaciones.gestionar'))::uuid[])) with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'))$p$, t);
    execute format('revoke all on hot.%I from public, anon, authenticated', t);
    execute format('grant select, insert on hot.%I to authenticated', t);
  end loop;
end $$;
grant update (hora_checkin, hora_checkout, iva, turismo, anticipo_pct, finde_pct, larga_noches, larga_pct, cancel_horas, texto_cancelacion, zona) on hot.politicas to authenticated;
grant update (nombre, tipo, desde, hasta, activo) on hot.temporadas to authenticated;
grant update (precio) on hot.tarifas to authenticated;

-- caja y reportes necesitan ver el hotel (y el código de habitación en los recibos) sin ver reservas completas: políticas nuevas, solo lectura
drop policy if exists hoteles_sel_caja on hot.hoteles;
create policy hoteles_sel_caja on hot.hoteles for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reportes.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reportes.caja'))::uuid[]));
drop policy if exists hab_sel_caja on hot.habitaciones;
create policy hab_sel_caja on hot.habitaciones for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]));

-- cotización: tarifa de la temporada de cada noche (o el precio base del tipo), recargo de viernes y sábado, descuento por estadía larga y anticipo sugerido
create or replace function hot.cotizar(p_tipo bigint, p_primera date, p_ultima date) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare t record; p record; v jsonb;
begin
  if p_ultima < p_primera or p_ultima - p_primera >= 366 then raise exception 'HOTEL_FECHAS: rango de noches inválido' using errcode = '22023'; end if;
  select id, hotel_id, precio_base into t from hot.tipos_habitacion where id = p_tipo;
  if t.id is null then raise exception 'HOTEL_NO_EXISTE: tipo de habitación no encontrado' using errcode = 'P0002'; end if;
  select coalesce(x.finde_pct, 0) finde, coalesce(x.larga_noches, 7) ln, coalesce(x.larga_pct, 0) lp, coalesce(x.anticipo_pct, 30) ap
    into p from (select 1) uno left join hot.politicas x on x.hotel_id = t.hotel_id;
  with n as (
    select d::date noche, coalesce((select s.tipo from hot.temporadas s where s.hotel_id = t.hotel_id and s.activo and d::date between s.desde and s.hasta limit 1), 'baja') temporada,
           extract(isodow from d) in (5, 6) finde
    from generate_series(p_primera, p_ultima, interval '1 day') d),
  q as (select n.*, round(coalesce((select f.precio from hot.tarifas f where f.tipo_id = t.id and f.temporada = n.temporada), t.precio_base) * (case when n.finde then 1 + p.finde / 100 else 1 end)) precio from n),
  s as (select coalesce(sum(precio), 0) sub, count(*) noches from q)
  select jsonb_build_object(
    'noches', (select jsonb_agg(jsonb_build_object('noche', noche, 'temporada', temporada, 'finde', finde, 'precio', precio) order by noche) from q),
    'subtotal', s.sub, 'descuento', case when s.noches >= p.ln then round(s.sub * p.lp / 100) else 0 end,
    'total', s.sub - case when s.noches >= p.ln then round(s.sub * p.lp / 100) else 0 end,
    'anticipo', round((s.sub - case when s.noches >= p.ln then round(s.sub * p.lp / 100) else 0 end) * p.ap / 100, 2)) into v from s;
  return v;
end $$;

-- comprobación común de los reportes: el hotel existe para quien consulta y tiene el permiso de reporte; rango acotado a un año
create or replace function hot.permiso_reporte(p_hotel bigint, p_desde date, p_hasta date, p_perm text) returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare e uuid;
begin
  select empresa_id into e from hot.hoteles where id = p_hotel;
  if e is null or not core_rls.puede(e, 'hotel', p_perm) then raise exception 'HOTEL_SIN_PERMISO: el reporte requiere %', p_perm using errcode = '42501'; end if;
  if p_hasta < p_desde or p_hasta - p_desde >= 366 then raise exception 'HOTEL_FECHAS: el reporte abarca de 1 a 366 días' using errcode = '22023'; end if;
  return e;
end $$;

-- ocupación diaria: habitaciones operativas (activas y no fuera de servicio, estado actual), noches vendidas (confirmadas, en casa o con salida) e ingreso de hospedaje prorrateado por noche
create or replace function hot.reporte_ocupacion(p_hotel bigint, p_desde date, p_hasta date)
returns table (dia date, operativas int, vendidas int, ingreso numeric) language plpgsql stable security invoker set search_path = '' as $$
declare ops int;
begin
  perform hot.permiso_reporte(p_hotel, p_desde, p_hasta, 'reportes.ver');
  select count(*) into ops from hot.habitaciones where hotel_id = p_hotel and activo and estado <> 'fuera_de_servicio';
  return query
    select d::date, ops, count(r.id)::int, coalesce(round(sum(r.total_hospedaje / (r.ultima_noche - r.primera_noche + 1)), 2), 0)
    from generate_series(p_desde, p_hasta, interval '1 day') d
    left join hot.reservas r on r.hotel_id = p_hotel and r.estado in ('confirmada', 'en_casa', 'salida') and d::date between r.primera_noche and r.ultima_noche
    group by d order by d;
end $$;

-- indicadores del periodo: ocupación %, ADR (ingreso por noche vendida), RevPAR (ingreso por habitación disponible), hospedaje y consumos
create or replace function hot.reporte_resumen(p_hotel bigint, p_desde date, p_hasta date)
returns table (noches_vendidas bigint, capacidad bigint, ocupacion numeric, adr numeric, revpar numeric, hospedaje numeric, consumos numeric)
language plpgsql stable security invoker set search_path = '' as $$
begin
  return query
    with o as (select sum(x.vendidas)::bigint nv, sum(x.operativas)::bigint cap, coalesce(sum(x.ingreso), 0) ing from hot.reporte_ocupacion(p_hotel, p_desde, p_hasta) x)
    select o.nv, o.cap, case when o.cap > 0 then round(o.nv * 100.0 / o.cap, 1) else 0 end,
           case when o.nv > 0 then round(o.ing / o.nv, 2) else 0 end, case when o.cap > 0 then round(o.ing / o.cap, 2) else 0 end, o.ing,
           (select coalesce(sum(c.monto), 0) from hot.consumos c join hot.reservas r on r.id = c.reserva_id where r.hotel_id = p_hotel and not c.anulado and c.fecha between p_desde and p_hasta)
    from o;
end $$;

-- ingreso de hospedaje del periodo por tipo de habitación (según la habitación actual de la reserva)
create or replace function hot.reporte_por_tipo(p_hotel bigint, p_desde date, p_hasta date)
returns table (tipo_id bigint, tipo text, noches bigint, ingreso numeric) language plpgsql stable security invoker set search_path = '' as $$
begin
  perform hot.permiso_reporte(p_hotel, p_desde, p_hasta, 'reportes.ver');
  return query
    select t.id, coalesce(t.nombre, 'Sin tipo'), count(*)::bigint, round(sum(r.total_hospedaje / (r.ultima_noche - r.primera_noche + 1)), 2)
    from generate_series(p_desde, p_hasta, interval '1 day') d
    join hot.reservas r on r.hotel_id = p_hotel and r.estado in ('confirmada', 'en_casa', 'salida') and d::date between r.primera_noche and r.ultima_noche
    join hot.habitaciones hb on hb.id = r.habitacion_id left join hot.tipos_habitacion t on t.id = hb.tipo_id
    group by t.id, t.nombre order by 4 desc;
end $$;

-- caja por día (zona horaria del hotel) y método: cobrado (anticipos, pagos, depósitos), devuelto (devoluciones de anticipo y de depósito), neto, recibos vigentes y anulados
create or replace function hot.reporte_caja(p_hotel bigint, p_desde date, p_hasta date)
returns table (dia date, metodo text, cobrado numeric, devuelto numeric, neto numeric, recibos bigint, anulados bigint)
language plpgsql stable security invoker set search_path = '' as $$
declare z text;
begin
  perform hot.permiso_reporte(p_hotel, p_desde, p_hasta, 'reportes.caja');
  select coalesce((select zona from hot.politicas where hotel_id = p_hotel), 'America/Guatemala') into z;
  return query
    select (m.creado_en at time zone z)::date, m.metodo,
           coalesce(sum(m.monto) filter (where not m.anulado and m.tipo in ('anticipo', 'pago', 'deposito')), 0),
           coalesce(sum(m.monto) filter (where not m.anulado and m.tipo in ('devolucion', 'devolucion_deposito')), 0),
           coalesce(sum(case when m.tipo in ('anticipo', 'pago', 'deposito') then m.monto when m.tipo in ('devolucion', 'devolucion_deposito') then -m.monto else 0 end) filter (where not m.anulado), 0),
           count(*) filter (where not m.anulado), count(*) filter (where m.anulado)
    from hot.movimientos m
    where m.hotel_id = p_hotel and m.tipo <> 'aplica_deposito' and m.creado_en >= (p_desde::timestamp at time zone z) and m.creado_en < ((p_hasta + 1)::timestamp at time zone z)
    group by 1, 2 order by 1, 2;
end $$;

revoke all on function hot.validar_tarifa(), hot.validar_politica(), hot.validar_temporada() from public, anon, authenticated;
revoke all on function hot.cotizar(bigint, date, date), hot.permiso_reporte(bigint, date, date, text), hot.reporte_ocupacion(bigint, date, date), hot.reporte_resumen(bigint, date, date), hot.reporte_por_tipo(bigint, date, date), hot.reporte_caja(bigint, date, date) from public, anon;
grant execute on function hot.cotizar(bigint, date, date), hot.permiso_reporte(bigint, date, date, text), hot.reporte_ocupacion(bigint, date, date), hot.reporte_resumen(bigint, date, date), hot.reporte_por_tipo(bigint, date, date), hot.reporte_caja(bigint, date, date) to authenticated;
commit;
