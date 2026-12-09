-- NEXA HOTEL · H22 · registro de uso del ENLACE DE DEMOSTRACIÓN de Hotel (9-dic-2026, pedido de Carlos: saber qué pantallas vio el cliente, qué usó y cuánto tiempo).
-- Guarda SOLO el uso de la demostración (pantallas, acciones, segundos activos y tipo de equipo). Sin IP, sin datos de huéspedes, sin datos de ningún hotel real.
-- hot.demo_visitas: RLS activa SIN políticas y sin permisos para anon ni authenticated. Escribe solo la función hotel-demo (conexión del servidor) mediante hot.demo_registrar.
-- Lectura: api.hotel_demo_visitas(p_dias) solo para administradores de plataforma activos (el creador), igual que Gastos.
-- Aditiva e idempotente; no toca tablas ni políticas existentes, public ni FEL. Reversión: hotel/migraciones/H22_reversion.sql (conserva los datos).
begin;
create table if not exists hot.demo_visitas (
  id uuid primary key,
  enlace text not null check (enlace ~ '^[a-z0-9-]{1,40}$'),
  dispositivo text not null default 'pc' check (dispositivo in ('celular', 'tableta', 'pc')),
  inicio timestamptz not null default now(),
  ultimo timestamptz not null default now(),
  segundos integer not null default 0 check (segundos between 0 and 86400),
  pantallas jsonb not null default '{}'::jsonb check (jsonb_typeof(pantallas) = 'object' and length(pantallas::text) <= 8000),
  acciones jsonb not null default '{}'::jsonb check (jsonb_typeof(acciones) = 'object' and length(acciones::text) <= 8000),
  recorrido jsonb not null default '[]'::jsonb check (jsonb_typeof(recorrido) = 'array' and length(recorrido::text) <= 40000),
  eventos integer not null default 0 check (eventos >= 0)
);
alter table hot.demo_visitas enable row level security;
revoke all on hot.demo_visitas from public, anon, authenticated;
create index if not exists demo_visitas_inicio_idx on hot.demo_visitas (inicio desc);

-- Registra un lote de eventos de una visita. p_eventos = [{"t":"v"|"a","n":"nombre","m":minuto}] (v = pantalla vista, a = acción usada).
-- Topes: 60 eventos por lote, 400 pasos guardados en el recorrido, 3000 eventos por visita y 2000 visitas nuevas por día (evita abuso del enlace público).
-- Los segundos activos nunca superan el tiempo real transcurrido desde el inicio de la visita (+1 min).
create or replace function hot.demo_registrar(p_id uuid, p_enlace text, p_dispositivo text, p_segundos integer, p_eventos jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v hot.demo_visitas; e jsonb; t text; n text; m int; pa jsonb; ac jsonb; rc jsonb; k int := 0;
begin
  if p_id is null or coalesce(p_enlace, '') !~ '^[a-z0-9-]{1,40}$' or coalesce(p_dispositivo, '') not in ('celular', 'tableta', 'pc')
     or p_eventos is null or jsonb_typeof(p_eventos) <> 'array' or jsonb_array_length(p_eventos) > 60 then
    return jsonb_build_object('ok', false, 'error', 'datos');
  end if;
  select * into v from hot.demo_visitas where id = p_id for update;
  if not found then
    if (select count(*) from hot.demo_visitas where inicio > now() - interval '1 day') >= 2000 then return jsonb_build_object('ok', false, 'error', 'limite'); end if;
    insert into hot.demo_visitas (id, enlace, dispositivo) values (p_id, p_enlace, p_dispositivo) on conflict (id) do nothing;
    select * into v from hot.demo_visitas where id = p_id for update;
  end if;
  if v.eventos >= 3000 then return jsonb_build_object('ok', false, 'error', 'limite'); end if;
  pa := v.pantallas; ac := v.acciones; rc := v.recorrido;
  for e in select x from jsonb_array_elements(p_eventos) x loop
    if jsonb_typeof(e) <> 'object' then continue; end if;
    t := e ->> 't'; n := left(btrim(coalesce(e ->> 'n', '')), 60);
    if t not in ('v', 'a') or n = '' or n !~ '^[[:alnum:] _:·.,/()+-]+$' then continue; end if;
    m := least(greatest(coalesce(case when (e ->> 'm') ~ '^[0-9]{1,5}$' then (e ->> 'm')::int end, 0), 0), 1440);
    if t = 'v' then
      if not pa ? n and (select count(*) from jsonb_object_keys(pa)) >= 120 then continue; end if;
      pa := jsonb_set(pa, array[n], to_jsonb(coalesce((pa ->> n)::int, 0) + 1));
    else
      if not ac ? n and (select count(*) from jsonb_object_keys(ac)) >= 200 then continue; end if;
      ac := jsonb_set(ac, array[n], to_jsonb(coalesce((ac ->> n)::int, 0) + 1));
    end if;
    if jsonb_array_length(rc) < 400 then rc := rc || jsonb_build_array(jsonb_build_object('t', t, 'n', n, 'm', m)); end if;
    k := k + 1;
  end loop;
  update hot.demo_visitas set
    ultimo = now(),
    segundos = least(greatest(segundos, least(coalesce(p_segundos, 0), 86400)), (extract(epoch from now() - inicio))::int + 60, 86400),
    pantallas = case when length(pa::text) <= 8000 then pa else pantallas end,
    acciones = case when length(ac::text) <= 8000 then ac else acciones end,
    recorrido = case when length(rc::text) <= 40000 then rc else recorrido end,
    eventos = eventos + k
  where id = p_id;
  return jsonb_build_object('ok', true, 'eventos', k);
end $$;
revoke all on function hot.demo_registrar(uuid, text, text, integer, jsonb) from public, anon, authenticated;

-- Lista para el creador: visitas de los últimos p_dias días (máx. 90), más recientes primero, con su recorrido.
create or replace function api.hotel_demo_visitas(p_dias integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from core.plataforma_admins a where a.user_id = u and a.activo) then
    raise exception 'HOTEL_DEMO_SOLO_CREADOR' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'enlace', d.enlace, 'dispositivo', d.dispositivo, 'inicio', d.inicio, 'ultimo', d.ultimo, 'segundos', d.segundos,
      'pantallas', d.pantallas, 'acciones', d.acciones, 'recorrido', d.recorrido, 'eventos', d.eventos) order by d.inicio desc)
    from (select * from hot.demo_visitas where inicio > now() - make_interval(days => least(greatest(coalesce(p_dias, 30), 1), 90)) order by inicio desc limit 500) d), '[]'::jsonb);
end $$;
revoke all on function api.hotel_demo_visitas(integer) from public, anon;
grant execute on function api.hotel_demo_visitas(integer) to authenticated;
commit;
