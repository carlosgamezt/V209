-- NEXA HOTEL · H26 · factura programada (Carlos 2026-12-15: «publica los cambios»; por omisión al momento de la salida; si hay saldo, esperar a que pague; «cada noche» queda para después).
-- 1) hot.politicas: «Certificación programada» (fac_programada, apagada por omisión), «Enviar por WhatsApp al certificar» (fac_prog_whatsapp) y quién la encendió (fac_prog_por, lo pone el servidor).
-- 2) hot.fel_programadas: una fila por reserva con CUÁNDO se certifica sola. Se crea sola (reserva confirmada o en casa en un hotel con la opción encendida) para el día de salida a la hora
--    de check-out del hotel (en su zona); si el huésped sale antes, pasa a «ahora». Recepción o caja pueden cambiar la fecha y hora (queda «manual»), el teléfono o quitarla.
--    El estado de la certificación (certificando, certificada, revisar…) lo escribe SOLO el servidor (función hotel-fel-programada).
-- 3) hot.fel_programadas_listas(): las que ya tocan (hora pasada, saldo en cero, estadía en casa o con salida, opción encendida). Solo el servidor la ejecuta.
-- 4) hot.fel_programada_contexto(id): lo que necesita el servidor para certificar (cuenta, receptor del huésped, teléfono) y QUIÉN certifica: quien la programó si hoy puede cobrar,
--    si no quien encendió la opción en el hotel; sin ninguno con «caja.cobrar» activo no se certifica. Solo el servidor la ejecuta.
-- 5) Tarea pg_cron «hotel-fel-programada» cada minuto: una consulta barata; SOLO si hay algo listo llama a la función (sin llamadas ni consultas extra desde las pantallas).
-- Aditiva e idempotente; no cambia datos ni políticas existentes. Reversión: hotel/migraciones/H26_reversion.sql (conserva los datos, apaga la tarea).
begin;
alter table hot.politicas add column if not exists fac_programada boolean not null default false;
alter table hot.politicas add column if not exists fac_prog_whatsapp boolean not null default true;
alter table hot.politicas add column if not exists fac_prog_por uuid;
grant update (fac_programada, fac_prog_whatsapp) on hot.politicas to authenticated;

create table if not exists hot.fel_programadas (
  id bigint generated always as identity primary key, empresa_id uuid not null, hotel_id bigint not null, reserva_id bigint not null unique,
  cuando timestamptz not null, manual boolean not null default false,
  whatsapp boolean, telefono text check (telefono is null or length(telefono) <= 40),
  estado text not null default 'programada' check (estado in ('programada', 'certificando', 'certificada', 'ya_facturada', 'revisar', 'quitada')),
  intentos smallint not null default 0, proximo_intento timestamptz, error text check (error is null or length(error) <= 300), resultado jsonb,
  programado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now()
);
create index if not exists fel_programadas_cuando_idx on hot.fel_programadas (cuando) where estado in ('programada', 'certificando');
create index if not exists fel_programadas_hotel_idx on hot.fel_programadas (empresa_id, hotel_id, cuando desc);
alter table hot.fel_programadas enable row level security;
do $p$ begin
  if not exists (select 1 from pg_policies where schemaname = 'hot' and tablename = 'fel_programadas' and policyname = 'fel_prog_sel') then
    create policy fel_prog_sel on hot.fel_programadas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'hot' and tablename = 'fel_programadas' and policyname = 'fel_prog_ins') then
    create policy fel_prog_ins on hot.fel_programadas for insert to authenticated with check (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'hot' and tablename = 'fel_programadas' and policyname = 'fel_prog_upd') then
    create policy fel_prog_upd on hot.fel_programadas for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]))
      with check (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]));
  end if;
end $p$;
revoke all on hot.fel_programadas from public, anon, authenticated;
grant select on hot.fel_programadas to authenticated;
grant insert (empresa_id, hotel_id, reserva_id, cuando, manual, whatsapp, telefono) on hot.fel_programadas to authenticated;
grant update (cuando, manual, whatsapp, telefono, estado) on hot.fel_programadas to authenticated;

-- guardia: una persona solo programa o quita (nunca escribe el resultado), sobre una reserva de la misma empresa y hotel, y no toca una que ya se certificó o se está certificando
create or replace function hot.fel_prog_guardia() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'UPDATE' and old.estado in ('certificando', 'certificada', 'ya_facturada') then raise exception 'HOTEL_FEL: esta factura ya se certificó o se está certificando' using errcode = '42501'; end if;
    if new.estado not in ('programada', 'quitada') then raise exception 'HOTEL_FEL: solo se puede programar o quitar' using errcode = '42501'; end if;
    if tg_op = 'UPDATE' and (new.empresa_id, new.hotel_id, new.reserva_id) is distinct from (old.empresa_id, old.hotel_id, old.reserva_id) then raise exception 'HOTEL_FEL: no se cambia la reserva' using errcode = '42501'; end if;
    if not exists (select 1 from hot.reservas r where r.id = new.reserva_id and r.empresa_id = new.empresa_id and r.hotel_id = new.hotel_id) then raise exception 'HOTEL_FEL: reserva no encontrada' using errcode = '42501'; end if;
    new.programado_por := auth.uid(); new.intentos := 0; new.proximo_intento := null; new.error := null; new.resultado := null;
  end if;
  new.actualizado_en := now();
  return new;
end $$;
revoke all on function hot.fel_prog_guardia() from public, anon, authenticated;
drop trigger if exists fel_programadas_guardia on hot.fel_programadas;
create trigger fel_programadas_guardia before insert or update on hot.fel_programadas for each row execute function hot.fel_prog_guardia();

-- hora de salida de una reserva: el día siguiente a la última noche, a la hora de check-out del hotel, en su zona (por omisión 12:00 y America/Guatemala)
create or replace function hot.fel_prog_salida(p_hotel bigint, p_ultima date) returns timestamptz language sql stable security invoker set search_path = '' as $$
  select ((p_ultima + 1) + coalesce((select p.hora_checkout from hot.politicas p where p.hotel_id = p_hotel), '12:00'::time)) at time zone coalesce((select p.zona from hot.politicas p where p.hotel_id = p_hotel), 'America/Guatemala')
$$;
revoke all on function hot.fel_prog_salida(bigint, date) from public, anon;
grant execute on function hot.fel_prog_salida(bigint, date) to authenticated;

-- programación automática (SECURITY DEFINER acotado: solo escribe la fila de ESTA reserva en hot.fel_programadas, y solo si su hotel tiene la opción encendida; quien hace el check-in puede no tener permiso de caja)
create or replace function hot.fel_prog_auto() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.estado in ('cancelada', 'no_show') then
    update hot.fel_programadas set estado = 'quitada', error = 'Reserva ' || case when new.estado = 'cancelada' then 'cancelada' else 'no presentada' end where reserva_id = new.id and estado = 'programada';
    return null;
  end if;
  if not exists (select 1 from hot.politicas p where p.hotel_id = new.hotel_id and p.fac_programada) then return null; end if;
  if new.estado in ('confirmada', 'en_casa') then
    insert into hot.fel_programadas (empresa_id, hotel_id, reserva_id, cuando, programado_por) values (new.empresa_id, new.hotel_id, new.id, hot.fel_prog_salida(new.hotel_id, new.ultima_noche), auth.uid())
      on conflict (reserva_id) do update set cuando = excluded.cuando, actualizado_en = now() where hot.fel_programadas.estado = 'programada' and not hot.fel_programadas.manual;
  elsif new.estado = 'salida' and old.estado is distinct from 'salida' then
    -- «al momento de la salida»: si sale antes de lo previsto, se certifica ya (si no la cambiaron a mano)
    update hot.fel_programadas set cuando = least(cuando, now()), actualizado_en = now() where reserva_id = new.id and estado = 'programada' and not manual;
    insert into hot.fel_programadas (empresa_id, hotel_id, reserva_id, cuando, programado_por) values (new.empresa_id, new.hotel_id, new.id, now(), auth.uid()) on conflict (reserva_id) do nothing;
  end if;
  return null;
end $$;
revoke all on function hot.fel_prog_auto() from public, anon, authenticated;
drop trigger if exists reservas_fel_prog on hot.reservas;
create trigger reservas_fel_prog after insert or update of estado, ultima_noche on hot.reservas for each row execute function hot.fel_prog_auto();

-- al encender la opción: se anota quién la encendió y se programan las reservas confirmadas o en casa de ese hotel (SECURITY DEFINER acotado al mismo hotel)
create or replace function hot.fel_prog_politica() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.fac_programada and (tg_op = 'INSERT' or not old.fac_programada) then
    new.fac_prog_por := coalesce(auth.uid(), new.fac_prog_por);
  end if;
  return new;
end $$;
revoke all on function hot.fel_prog_politica() from public, anon, authenticated;
drop trigger if exists politicas_fel_prog on hot.politicas;
create trigger politicas_fel_prog before insert or update of fac_programada on hot.politicas for each row execute function hot.fel_prog_politica();
create or replace function hot.fel_prog_politica_despues() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.fac_programada and (tg_op = 'INSERT' or not old.fac_programada) then
    insert into hot.fel_programadas (empresa_id, hotel_id, reserva_id, cuando, programado_por)
      select r.empresa_id, r.hotel_id, r.id, hot.fel_prog_salida(r.hotel_id, r.ultima_noche), auth.uid() from hot.reservas r
       where r.hotel_id = new.hotel_id and r.empresa_id = new.empresa_id and r.estado in ('confirmada', 'en_casa')
      on conflict (reserva_id) do nothing;
  end if;
  return null;
end $$;
revoke all on function hot.fel_prog_politica_despues() from public, anon, authenticated;
drop trigger if exists politicas_fel_prog_despues on hot.politicas;
create trigger politicas_fel_prog_despues after insert or update of fac_programada on hot.politicas for each row execute function hot.fel_prog_politica_despues();

-- las que ya tocan (solo el servidor): hora pasada y reintento vencido, opción encendida, estadía en casa o con salida, saldo en cero; y las trabadas en «certificando» más de 15 min (para marcarlas «revisar»)
create or replace function hot.fel_programadas_listas() returns setof bigint language sql stable security invoker set search_path = '' as $$
  select p.id from hot.fel_programadas p join hot.reservas r on r.id = p.reserva_id join hot.politicas pol on pol.hotel_id = p.hotel_id and pol.fac_programada
   where p.estado = 'programada' and p.cuando <= now() and coalesce(p.proximo_intento, p.cuando) <= now() and r.estado in ('en_casa', 'salida')
     and (select c.saldo from hot.cuenta(r.id) c) <= 0
  union all
  select p.id from hot.fel_programadas p where p.estado = 'certificando' and p.actualizado_en < now() - interval '15 minutes'
$$;
revoke all on function hot.fel_programadas_listas() from public, anon, authenticated;

-- contexto para certificar una programada (solo el servidor). Quién certifica: quien la programó si hoy tiene «caja.cobrar» en la empresa, si no quien encendió la opción del hotel.
create or replace function hot.fel_programada_contexto(p_id bigint) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare p record; r record; h record; pol record; ctx jsonb; v_actor uuid; v_nit text; v_rec jsonb; v_tel text; v_wa boolean;
begin
  select * into p from hot.fel_programadas where id = p_id; if p.id is null then raise exception 'HOTEL_FEL: programada no encontrada'; end if;
  select id, empresa_id, hotel_id, huesped_id, fac_whatsapp into r from hot.reservas where id = p.reserva_id;
  select nombre, nit, nit_nombre, correo, telefono into h from hot.huespedes where id = r.huesped_id;
  select fac_prog_whatsapp, fac_prog_por into pol from hot.politicas where hotel_id = p.hotel_id;
  v_actor := case when p.programado_por is not null and 'caja.cobrar' = any (core.permisos_de(p.empresa_id, p.programado_por, 'hotel')) then p.programado_por
                  when pol.fac_prog_por is not null and 'caja.cobrar' = any (core.permisos_de(p.empresa_id, pol.fac_prog_por, 'hotel')) then pol.fac_prog_por end;
  if v_actor is null then raise exception 'HOTEL_FEL: nadie con permiso de cobrar programó esta factura; vuelve a programarla desde caja'; end if;
  ctx := hot.fel_contexto(p.reserva_id) || jsonb_build_object('actor', v_actor, 'puede_certificar', true, 'puede_ver', true);
  v_nit := upper(regexp_replace(coalesce(h.nit, ''), '[\s-]', '', 'g'));
  v_rec := case when v_nit in ('', 'CF', 'C/F') then jsonb_build_object('tipoId', 'CF', 'id', 'CF', 'nombre', 'Consumidor Final')
                when v_nit ~ '^\d{13}$' then jsonb_build_object('tipoId', 'CUI', 'id', v_nit, 'nombre', left(coalesce(nullif(btrim(h.nit_nombre), ''), h.nombre), 120))
                else jsonb_build_object('tipoId', 'NIT', 'id', v_nit, 'nombre', left(coalesce(nullif(btrim(h.nit_nombre), ''), h.nombre), 120)) end;
  v_tel := nullif(btrim(coalesce(p.telefono, h.telefono, '')), '');
  v_wa := coalesce(pol.fac_prog_whatsapp, true) and coalesce(p.whatsapp, r.fac_whatsapp, true) and v_tel is not null;
  return jsonb_build_object('ctx', ctx, 'receptor', v_rec, 'correo', h.correo, 'whatsapp', case when v_wa then v_tel end);
end $$;
revoke all on function hot.fel_programada_contexto(bigint) from public, anon, authenticated;

-- tarea del servidor cada minuto: solo llama a la función si hay algo listo (misma URL base y el mismo secreto de base que las tareas de recordatorios)
do $c$ declare u text; begin
  if to_regclass('cron.job') is null or to_regnamespace('net') is null or to_regclass('public.nexa_cron_secret') is null then raise notice 'sin pg_cron/pg_net/nexa_cron_secret: no se programa la tarea'; return; end if;
  execute $e$select substring(command from 'url\s*:=\s*''(https://[^/'']+)/functions/v1/') from cron.job where command like '%functions/v1/recordatorios-de-nexa%' order by jobid limit 1$e$ into u;
  if u is null then raise exception 'DESHECHO: no se encontró la URL del proyecto en las tareas de recordatorios (no se puede programar la tarea)'; end if;
  execute 'select cron.schedule($1, $2, $3)' using 'hotel-fel-programada', '* * * * *', format($f$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select valor from public.nexa_cron_secret where id = 1)), body := '{}'::jsonb, timeout_milliseconds := 60000) where exists (select 1 from hot.fel_programadas_listas())$f$, u || '/functions/v1/hotel-fel-programada');
end $c$;
commit;
