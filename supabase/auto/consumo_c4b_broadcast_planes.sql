-- C4b (consumo) · Planes de Acción: avisos en vivo por Broadcast desde la base, en lugar de Postgres Changes.
-- Postgres Changes obliga al servidor de Realtime a revisar el registro de cambios (la consulta «wal->>…») sin parar mientras haya
-- alguien conectado: hoy es el 65–75 % del tiempo de base. Con Broadcast la base solo escribe un aviso cuando algo cambia.
-- ADITIVO: agrega disparadores, funciones y reglas de acceso a los canales. No cambia tablas, datos ni las reglas de pa_docs/res.
-- Las pantallas siguen con Postgres Changes hasta que se enciende el interruptor (por restaurante: res.config.datos.tiempo_real = 'broadcast';
-- en Planes: meta cfg.tiempoReal = 'broadcast'). Reversión: C4_reversion.sql.
--
-- Canales privados (solo quien tiene permiso puede unirse; lo decide la regla «*_rt_lee» sobre realtime.messages):
--   Restaurantes  res:<empresa>:carta     productos                  (los 6 permisos que hoy ven productos)
--                 res:<empresa>:mesas     mesas                      (salon.ver, comanda.tomar, caja.cobrar, carta.gestionar)
--                 res:<empresa>:sala      cuentas y lineas           (salon.ver, comanda.tomar, caja.cobrar, reportes.ver)
--                 res:<empresa>:comandas  comandas                   (salon.ver, comanda.tomar)
--                 res:<empresa>:cocina    comandas y lineas de cocina enviadas (cocina.operar)   · igual para barra (barra.operar)
--   El aviso de Restaurantes lleva la fila completa (como hoy Postgres Changes) solo a quien la regla de la tabla ya deja leerla.
--   Planes        pa:general   users y meta · pa:plans:<región> y pa:plans:todas   planes · pa:u:<usuario>   avisos de ese usuario
--   El aviso de Planes NO lleva datos: solo colección, id y fecha. La pantalla pide la fila con su sesión (la regla de pa_docs decide).
begin;
do $c$ begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null or to_regprocedure('realtime.topic()') is null then
    raise exception 'C4: falta realtime.send/realtime.topic (Broadcast desde la base) en este proyecto';
  end if;
end $c$;

-- ===== Planes de Acción (pa_docs) =====
create or replace function public.pa_rt_topicos(p_col text, p_data jsonb) returns text[] language sql immutable set search_path = '' as $$
  select case
    when p_col in ('users', 'meta') then array['pa:general']
    when p_col = 'plans' then array['pa:plans:' || coalesce(p_data ->> 'region', '-'), 'pa:plans:todas']
    when p_col = 'notifs' then (select coalesce(array_agg('pa:u:' || u), '{}') from jsonb_array_elements_text(case when jsonb_typeof(p_data -> 'to') = 'array' then p_data -> 'to' else '[]'::jsonb end) u)
    else '{}'::text[] end $$;

create or replace function public.pa_rt_avisar() returns trigger language plpgsql security definer set search_path = '' as $$
declare t text; tops text[]; d jsonb;
begin
  if tg_op = 'DELETE' then
    tops := public.pa_rt_topicos(old.col, old.data);
    d := jsonb_build_object('col', old.col, 'id', old.id);
  else
    tops := public.pa_rt_topicos(new.col, new.data);
    if tg_op = 'UPDATE' then  -- si cambió de región o de destinatarios, los anteriores también se enteran
      tops := tops || (select coalesce(array_agg(x), '{}') from unnest(public.pa_rt_topicos(old.col, old.data)) x where not x = any (tops));
    end if;
    d := jsonb_build_object('col', new.col, 'id', new.id, 'updated_at', new.updated_at);  -- sin «data»: la pantalla la pide con su sesión
  end if;
  foreach t in array tops loop
    perform realtime.send(jsonb_build_object('e', tg_op, 'r', d), 'cambio', t, true);
  end loop;
  return null;
end $$;
revoke all on function public.pa_rt_avisar() from public, anon, authenticated;

-- Alcance por rol (como pa_sel): todas = admin, visualizador, analista, gerencia, inventarios y supervisor con acceso a todas las regiones;
-- región = supervisor/comodín/sucursal de esa región o supervisor con acceso a ella; general = cualquier perfil; pa:u:<id> = ese usuario.
create or replace function public.pa_rt_puede(p_topic text) returns boolean language sql stable set search_path = '' as $$
  select public.pa_role() is not null and case
    when p_topic = 'pa:general' then true
    when p_topic = 'pa:plans:todas' then public.pa_role() in ('admin', 'visualizador', 'analista', 'gerencia', 'inventarios')
      or (public.pa_role() = 'supervisor' and (select d.data -> 'access' -> public.pa_uid() ->> 'all' from public.pa_docs d where d.col = 'meta' and d.id = 'cfg') is not null)
    when p_topic like 'pa:plans:%' then public.pa_role() in ('admin', 'visualizador', 'analista', 'gerencia', 'inventarios')
      or (public.pa_role() in ('supervisor', 'comodin', 'sucursal') and substr(p_topic, 10) = public.pa_region())
      or public.pa_xmode(substr(p_topic, 10)) is not null
    when p_topic like 'pa:u:%' then substr(p_topic, 6) = public.pa_uid()
    else false end $$;
grant execute on function public.pa_rt_puede(text) to authenticated;

drop trigger if exists rt_avisar on public.pa_docs;
create trigger rt_avisar after insert or update or delete on public.pa_docs for each row execute function public.pa_rt_avisar();
drop policy if exists pa_rt_lee on realtime.messages;
create policy pa_rt_lee on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast' and (select realtime.topic()) like 'pa:%' and (select public.pa_rt_puede(realtime.topic())));

select json_build_object('paso', 'C4b broadcast planes',
  'disparador', (select count(*) from pg_trigger where tgname = 'rt_avisar' and tgrelid = 'public.pa_docs'::regclass),
  'regla_canal', (select count(*) from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'pa_rt_lee')) as c4b;
commit;
