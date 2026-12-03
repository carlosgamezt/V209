-- Reversión de H11. No borra: devuelve 101/201, tipos y módulos a como estaban (según hot.respaldo_h11) y deja inactivas las habitaciones nuevas
-- que no tengan reservas. Una habitación o tipo que el hotel modificó después de H11 (actualizado_en posterior) se conserva tal cual.
begin;
do $r$
declare e uuid; h bigint; t0 timestamptz; r record;
begin
  select (fila->>'empresa_id')::uuid, (fila->>'hotel_id')::bigint, respaldado_en into e, h, t0 from hot.respaldo_h11 where tabla = 'marca' order by respaldado_en desc limit 1;
  if h is null then raise notice 'H11 reversión: nada que revertir'; return; end if;
  for r in select fila from hot.respaldo_h11 where tabla = 'tipos_habitacion' loop
    update hot.tipos_habitacion set nombre = r.fila->>'nombre', capacidad = (r.fila->>'capacidad')::int, precio_base = (r.fila->>'precio_base')::numeric, activo = (r.fila->>'activo')::boolean
      where id = (r.fila->>'id')::bigint and actualizado_en < t0 + interval '10 minutes';
  end loop;
  for r in select fila from hot.respaldo_h11 where tabla = 'modulos' loop
    update hot.modulos set niveles = (r.fila->>'niveles')::int, activo = (r.fila->>'activo')::boolean where id = (r.fila->>'id')::bigint;
  end loop;
  alter table hot.habitaciones disable trigger habitaciones_proteger;
  for r in select fila from hot.respaldo_h11 where tabla = 'habitaciones' loop
    update hot.habitaciones set modulo_id = (r.fila->>'modulo_id')::bigint, nivel = (r.fila->>'nivel')::int, tipo_id = (r.fila->>'tipo_id')::bigint, tipo = r.fila->>'tipo', capacidad = (r.fila->>'capacidad')::int, activo = (r.fila->>'activo')::boolean
      where id = (r.fila->>'id')::bigint and actualizado_en < t0 + interval '10 minutes';
  end loop;
  update hot.habitaciones x set activo = false where x.hotel_id = h and x.activo and x.actualizado_en < t0 + interval '10 minutes'
    and not exists (select 1 from hot.respaldo_h11 b where b.tabla = 'habitaciones' and (b.fila->>'id')::bigint = x.id)
    and not exists (select 1 from hot.reservas rv where rv.habitacion_id = x.id);
  alter table hot.habitaciones enable trigger habitaciones_proteger;
end $r$;
commit;
