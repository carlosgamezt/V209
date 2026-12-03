-- NEXA HOTEL · H14: el hotel de «Hotel Del Río» (el que cargó H11, hoy «HOTEL DEL RÍO») sube un nivel: sus habitaciones pasan de los niveles 1, 2 y 3 a 2, 3 y 4
-- (el nivel 1 no tiene habitaciones). Pedido de Carlos el 2026-12-03. Los códigos (101…304), tipos, precios y reservas no cambian.
-- Solo datos; no cambia tablas (el disparador de protección se suspende y se reactiva dentro de la misma transacción), políticas ni permisos. No borra nada.
-- Respaldo previo en hot.respaldo_h14. Se aplica UNA sola vez y solo si el módulo sigue con sus habitaciones en los niveles 1–3; si no, no toca nada.
-- Reversión: hotel/migraciones/H14_reversion.sql.
begin;
create table if not exists hot.respaldo_h14 (respaldado_en timestamptz not null default now(), tabla text not null, fila jsonb not null);
alter table hot.respaldo_h14 enable row level security;
revoke all on hot.respaldo_h14 from public, anon, authenticated;
do $h14$
declare h bigint; m bigint; mn int; mx int;
begin
  if to_regclass('hot.respaldo_h11') is null then raise notice 'H14: H11 no se aplicó; nada que hacer'; return; end if;
  select (fila->>'hotel_id')::bigint into h from hot.respaldo_h11 where tabla = 'marca' order by respaldado_en desc limit 1;
  if h is null then raise notice 'H14: no hay hotel de H11; nada que hacer'; return; end if;
  if exists (select 1 from hot.respaldo_h14) then raise notice 'H14: ya se aplicó antes; no se vuelve a tocar'; return; end if;
  select id into m from hot.modulos where hotel_id = h and nombre = 'Edificio principal' and activo limit 1;
  if m is null then raise notice 'H14: no existe el módulo Edificio principal; nada que hacer'; return; end if;
  select min(nivel), max(nivel) into mn, mx from hot.habitaciones where modulo_id = m and activo;
  if mn is distinct from 1 or mx is distinct from 3 then raise notice 'H14: las habitaciones ya no están en los niveles 1–3 (% a %); no se toca nada', mn, mx; return; end if;
  insert into hot.respaldo_h14 (tabla, fila) select 'habitaciones', to_jsonb(x) from hot.habitaciones x where x.modulo_id = m;
  insert into hot.respaldo_h14 (tabla, fila) select 'modulos', to_jsonb(x) from hot.modulos x where x.id = m;
  insert into hot.respaldo_h14 (tabla, fila) values ('marca', jsonb_build_object('hotel_id', h, 'modulo_id', m));
  update hot.modulos set niveles = greatest(niveles, 4) where id = m;
  alter table hot.habitaciones disable trigger habitaciones_proteger;
  update hot.habitaciones set nivel = nivel + 1 where modulo_id = m and nivel is not null;
  alter table hot.habitaciones enable trigger habitaciones_proteger;
  raise notice 'H14: habitaciones ahora en los niveles % a %', (select min(nivel) from hot.habitaciones where modulo_id = m and activo), (select max(nivel) from hot.habitaciones where modulo_id = m and activo);
end $h14$;
commit;
