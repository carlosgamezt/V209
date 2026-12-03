-- Reversión de H16. Quita los permisos nuevos y la función del código de grupo; las columnas y sus valores se conservan (no se borra información).
-- La app (v555) deja de ofrecer la reservación de grupo si la función no existe; las reservas ya hechas siguen siendo reservas normales.
begin;
do $r$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name = 'ocupante') then
    revoke update (ocupante, ocupante_doc) on hot.reservas from authenticated;
  end if;
  if to_regclass('hot.grupos_seq') is not null then revoke usage on sequence hot.grupos_seq from authenticated; end if;
end $r$;
drop function if exists hot.nuevo_grupo();
commit;
