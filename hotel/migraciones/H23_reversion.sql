-- Reversión de H23. Quita los permisos nuevos (cambiar fac_whatsapp, leer hot.fel_envios). Si ya hay envíos registrados se CONSERVAN (tabla y datos; solo se retira el acceso);
-- si no hay ninguno, se retira la tabla vacía. La columna fac_whatsapp se conserva siempre (no se borra información). Volver a aplicar H23 restaura todo.
begin;
do $r$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name = 'fac_whatsapp') then
    revoke update (fac_whatsapp) on hot.reservas from authenticated;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'limpieza') then
    revoke update (limpieza) on hot.politicas from authenticated;
    drop trigger if exists habitaciones_limpieza_apagada on hot.habitaciones; drop function if exists hot.limpieza_apagada();
    drop trigger if exists politicas_limpieza on hot.politicas; drop function if exists hot.politica_limpieza();
  end if;
  if to_regclass('hot.fel_envios') is not null then
    if exists (select 1 from hot.fel_envios) then
      revoke select on hot.fel_envios from authenticated;
    else
      drop table hot.fel_envios; drop function if exists hot.fel_guardia_envio();
    end if;
  end if;
end $r$;
commit;
