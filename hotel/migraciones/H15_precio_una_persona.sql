-- NEXA HOTEL · H15: «precio con 1 persona» por tipo de habitación (pedido de Carlos, 2026-12-03). Una doble o triple ocupada por una sola persona
-- se puede cobrar a ese precio. Aditivo e idempotente: una columna opcional (nula = sin precio especial) y el permiso de actualizarla con las mismas
-- políticas que ya protegen los tipos (solo quien gestiona habitaciones). No cambia datos ni otras políticas. Reversión: hotel/migraciones/H15_reversion.sql.
begin;
alter table hot.tipos_habitacion add column if not exists precio_una_persona numeric(12,2);
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'tipos_precio_una_persona_ck') then
    alter table hot.tipos_habitacion add constraint tipos_precio_una_persona_ck check (precio_una_persona is null or precio_una_persona >= 0);
  end if;
end $c$;
grant update (precio_una_persona) on hot.tipos_habitacion to authenticated;
commit;
