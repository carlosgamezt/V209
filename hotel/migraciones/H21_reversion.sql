-- Reversión de H21. Quita los permisos nuevos (editar hora de llegada, leer/crear cierres); columnas, cierres guardados y canales se conservan (no se borra información).
-- El canal vuelve a la regla anterior solo si ninguna reserva usa un canal nuevo; si alguna lo usa, se deja la regla ampliada para no perder datos.
begin;
do $r$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name = 'hora_llegada') then
    revoke update (hora_llegada) on hot.reservas from authenticated;
  end if;
  if to_regclass('hot.cierres_dia') is not null then
    revoke select, insert on hot.cierres_dia from authenticated;
  end if;
  if exists (select 1 from pg_constraint where conrelid = 'hot.reservas'::regclass and conname = 'reservas_origen_ck')
     and not exists (select 1 from hot.reservas where origen not in ('directa', 'telefono', 'correo', 'mostrador')) then
    alter table hot.reservas drop constraint reservas_origen_ck;
    alter table hot.reservas add constraint reservas_origen_check check (origen in ('directa', 'telefono', 'correo', 'mostrador'));
  end if;
end $r$;
commit;
