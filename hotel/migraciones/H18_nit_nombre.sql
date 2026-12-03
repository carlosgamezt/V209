-- NEXA HOTEL · H18 · nombre registrado del NIT del huésped (lo que devuelve la SAT/Digifact al escribir el NIT), para la factura.
-- Aditivo e idempotente: columna opcional y permiso de editarla. No cambia políticas ni datos. Decisión de Carlos 2026-12-03 («Nombre propio del NIT»).
begin;
alter table hot.huespedes add column if not exists nit_nombre text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'huespedes_nit_nombre_ck') then
    alter table hot.huespedes add constraint huespedes_nit_nombre_ck check (nit_nombre is null or length(btrim(nit_nombre)) between 1 and 200);
  end if;
end $c$;
grant update (nit_nombre) on hot.huespedes to authenticated;
commit;
