-- Reversión de H14. No borra: baja un nivel las habitaciones que siguen en el nivel que H14 les puso y devuelve los niveles del módulo
-- (solo si ninguna habitación activa queda por encima). Lo que el hotel cambió después de H14 se conserva.
begin;
do $r$
declare m bigint; r record; nv int;
begin
  if to_regclass('hot.respaldo_h14') is null then raise notice 'H14 reversión: nada que revertir'; return; end if;
  select (fila->>'modulo_id')::bigint into m from hot.respaldo_h14 where tabla = 'marca' order by respaldado_en desc limit 1;
  if m is null then raise notice 'H14 reversión: nada que revertir'; return; end if;
  alter table hot.habitaciones disable trigger habitaciones_proteger;
  for r in select fila from hot.respaldo_h14 where tabla = 'habitaciones' and fila->>'nivel' is not null loop
    update hot.habitaciones set nivel = (r.fila->>'nivel')::int where id = (r.fila->>'id')::bigint and nivel = (r.fila->>'nivel')::int + 1;
  end loop;
  alter table hot.habitaciones enable trigger habitaciones_proteger;
  select (fila->>'niveles')::int into nv from hot.respaldo_h14 where tabla = 'modulos' limit 1;
  if nv is not null and not exists (select 1 from hot.habitaciones where modulo_id = m and activo and nivel > nv) then update hot.modulos set niveles = nv where id = m; end if;
  delete from hot.respaldo_h14;
end $r$;
commit;
