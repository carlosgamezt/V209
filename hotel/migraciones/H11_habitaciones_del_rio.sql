-- NEXA HOTEL · H11: carga inicial de habitaciones de «HOTEL 2» (empresa «Hotel Del Río PR»), pedida por Carlos el 2026-12-03.
-- 3 niveles × 4 habitaciones (101–104, 201–204, 301–304) en el módulo «Edificio principal»: 8 Individual (1 persona, Q125) y 4 Doble (2 personas, Q250, nivel 3).
-- Solo datos; no cambia tablas (el disparador de protección se suspende y se reactiva dentro de la misma transacción), políticas ni permisos. No borra nada: las habitaciones 101 y 201 (con reservas) se conservan y se reubican;
-- los tipos y módulos de prueba que quedan sin uso pasan a inactivos. Respaldo previo en hot.respaldo_h11. Se aplica UNA sola vez:
-- si el respaldo ya existe no vuelve a tocar nada (así no deshace cambios que el hotel haga después). Si la empresa u hotel no existen, no hace nada.
-- Reversión: hotel/migraciones/H11_reversion.sql.
begin;
create table if not exists hot.respaldo_h11 (respaldado_en timestamptz not null default now(), tabla text not null, fila jsonb not null);
alter table hot.respaldo_h11 enable row level security;
revoke all on hot.respaldo_h11 from public, anon, authenticated;
do $h11$
declare e uuid; h bigint; m bigint; ti bigint; td bigint; n int; i int; cod text; ya int;
begin
  select id into e from core.empresas where nombre_comercial = 'Hotel Del Río PR' and estado <> 'baja' limit 1;
  if e is null then raise notice 'H11: no existe la empresa Hotel Del Río PR; no se cargan habitaciones'; return; end if;
  select id into h from hot.hoteles where empresa_id = e and nombre = 'HOTEL 2' limit 1;
  if h is null then raise notice 'H11: no existe HOTEL 2; no se cargan habitaciones'; return; end if;
  if exists (select 1 from hot.respaldo_h11) then raise notice 'H11: ya se aplicó antes; no se vuelve a tocar'; return; end if;
  insert into hot.respaldo_h11 (tabla, fila) select 'habitaciones', to_jsonb(x) from hot.habitaciones x where x.empresa_id = e;
  insert into hot.respaldo_h11 (tabla, fila) select 'tipos_habitacion', to_jsonb(x) from hot.tipos_habitacion x where x.hotel_id = h;
  insert into hot.respaldo_h11 (tabla, fila) select 'modulos', to_jsonb(x) from hot.modulos x where x.hotel_id = h;
  insert into hot.respaldo_h11 (tabla, fila) values ('marca', jsonb_build_object('empresa_id', e, 'hotel_id', h));
  -- tipos
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base, activo) values (e, h, 'individual', 'Individual', 1, 125, true)
    on conflict (hotel_id, codigo) do update set nombre = 'Individual', capacidad = 1, precio_base = 125, activo = true returning id into ti;
  insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base, activo) values (e, h, 'doble', 'Doble', 2, 250, true)
    on conflict (hotel_id, codigo) do update set nombre = 'Doble', capacidad = 2, precio_base = 250, activo = true returning id into td;
  -- módulo
  insert into hot.modulos (empresa_id, hotel_id, nombre, niveles, orden, activo) values (e, h, 'Edificio principal', 3, 0, true)
    on conflict (hotel_id, nombre) do update set niveles = greatest(hot.modulos.niveles, 3), activo = true returning id into m;
  -- habitaciones (la migración corre sin sesión de usuario: el disparador que exige «habitaciones.gestionar» a las sesiones se suspende solo dentro de esta transacción)
  alter table hot.habitaciones disable trigger habitaciones_proteger;
  for n in 1..3 loop for i in 1..4 loop
    cod := n::text || lpad(i::text, 2, '0');
    update hot.habitaciones set modulo_id = m, nivel = n, tipo_id = case when n = 3 then td else ti end, tipo = case when n = 3 then 'doble' else 'individual' end, capacidad = case when n = 3 then 2 else 1 end, activo = true
      where empresa_id = e and hotel_id = h and codigo = cod;
    get diagnostics ya = row_count;
    if ya = 0 then
      insert into hot.habitaciones (empresa_id, hotel_id, modulo_id, nivel, codigo, tipo_id, tipo, capacidad, activo)
        values (e, h, m, n, cod, case when n = 3 then td else ti end, case when n = 3 then 'doble' else 'individual' end, case when n = 3 then 2 else 1 end, true);
    end if;
  end loop; end loop;
  alter table hot.habitaciones enable trigger habitaciones_proteger;
  -- lo de prueba que quedó sin uso pasa a inactivo (no se borra)
  update hot.tipos_habitacion t set activo = false where t.hotel_id = h and t.activo and t.id not in (ti, td) and not exists (select 1 from hot.habitaciones x where x.tipo_id = t.id and x.activo);
  update hot.modulos o set activo = false where o.hotel_id = h and o.activo and o.id <> m and not exists (select 1 from hot.habitaciones x where x.modulo_id = o.id and x.activo);
  raise notice 'H11: HOTEL 2 queda con % habitaciones activas', (select count(*) from hot.habitaciones where hotel_id = h and activo);
end $h11$;
commit;
