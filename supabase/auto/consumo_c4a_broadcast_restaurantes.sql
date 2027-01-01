-- C4a (consumo) · Restaurantes: avisos en vivo por Broadcast desde la base, en lugar de Postgres Changes.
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

-- ===== Restaurantes =====
create or replace function res.rt_topicos(p_tabla text, p_emp uuid, p_estacion text, p_estado text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_tabla
    when 'productos' then array['res:' || p_emp || ':carta']
    when 'mesas' then array['res:' || p_emp || ':mesas']
    when 'cuentas' then array['res:' || p_emp || ':sala']
    when 'lineas' then array['res:' || p_emp || ':sala']
      || case when p_estacion in ('cocina', 'barra') and coalesce(p_estado, 'nuevo') <> 'nuevo' then array['res:' || p_emp || ':' || p_estacion] else '{}'::text[] end
    when 'comandas' then array['res:' || p_emp || ':comandas']
      || case when p_estacion in ('cocina', 'barra') then array['res:' || p_emp || ':' || p_estacion] else '{}'::text[] end
    else '{}'::text[] end $$;

-- Disparador: SECURITY DEFINER porque escribe en realtime.messages (el usuario no tiene permiso directo ahí). Solo escribe el aviso.
create or replace function res.rt_avisar() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb; t text; tops text[];
begin
  if tg_op = 'DELETE' then
    r := to_jsonb(old);
    tops := res.rt_topicos(tg_table_name, old.empresa_id, r ->> 'estacion', r ->> 'estado');
    r := jsonb_build_object('id', old.id);  -- al borrar, solo el id (como Postgres Changes con RLS)
  else
    r := to_jsonb(new);
    tops := res.rt_topicos(tg_table_name, new.empresa_id, r ->> 'estacion', r ->> 'estado');
    if tg_op = 'UPDATE' and tg_table_name in ('lineas', 'comandas') then  -- si la fila deja de ser de cocina/barra, ese canal se entera igual
      tops := tops || (select coalesce(array_agg(x), '{}') from unnest(res.rt_topicos(tg_table_name, old.empresa_id, to_jsonb(old) ->> 'estacion', to_jsonb(old) ->> 'estado')) x where not x = any (tops));
    end if;
  end if;
  foreach t in array tops loop
    perform realtime.send(jsonb_build_object('t', tg_table_name, 'e', tg_op, 'r', r), 'cambio', t, true);
  end loop;
  return null;
end $$;
revoke all on function res.rt_avisar() from public, anon, authenticated;

-- ¿Puede quien llama unirse a este canal? Mismos permisos que la regla de lectura de cada tabla (restaurante_r00_base.sql).
create or replace function res.rt_puede(p_topic text) returns boolean language plpgsql stable set search_path = '' as $$
declare p text[] := string_to_array(p_topic, ':'); e uuid;
begin
  if array_length(p, 1) <> 3 or p[1] <> 'res' or p[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  e := p[2]::uuid;
  return case p[3]
    when 'carta' then res.puede(e, 'salon.ver') or res.puede(e, 'comanda.tomar') or res.puede(e, 'cocina.operar') or res.puede(e, 'barra.operar') or res.puede(e, 'caja.cobrar') or res.puede(e, 'carta.gestionar')
    when 'mesas' then res.puede(e, 'salon.ver') or res.puede(e, 'comanda.tomar') or res.puede(e, 'caja.cobrar') or res.puede(e, 'carta.gestionar')
    when 'sala' then res.puede(e, 'salon.ver') or res.puede(e, 'comanda.tomar') or res.puede(e, 'caja.cobrar') or res.puede(e, 'reportes.ver')
    when 'comandas' then res.puede(e, 'salon.ver') or res.puede(e, 'comanda.tomar')
    when 'cocina' then res.puede(e, 'cocina.operar')
    when 'barra' then res.puede(e, 'barra.operar')
    else false end;
end $$;
grant execute on function res.rt_puede(text) to authenticated;

do $t$ declare x text; begin
  foreach x in array array['productos', 'mesas', 'cuentas', 'lineas', 'comandas'] loop
    execute format('drop trigger if exists rt_avisar on res.%I', x);
    execute format('create trigger rt_avisar after insert or update or delete on res.%I for each row execute function res.rt_avisar()', x);
  end loop;
end $t$;
drop policy if exists res_rt_lee on realtime.messages;
create policy res_rt_lee on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast' and (select realtime.topic()) like 'res:%' and (select res.rt_puede(realtime.topic())));

select json_build_object('paso', 'C4a broadcast restaurantes',
  'disparadores', (select count(*) from pg_trigger where tgname = 'rt_avisar' and tgrelid::regclass::text like 'res.%'),
  'regla_canal', (select count(*) from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'res_rt_lee')) as c4a;
commit;
