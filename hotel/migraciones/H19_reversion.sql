-- Reversión de H19. Quita el permiso de editar el interruptor; la columna y sus valores se conservan (no se borra información). La pantalla vuelve a pedir el DPI si no puede leerla.
begin;
do $r$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'pedir_dpi_checkin') then
    revoke update (pedir_dpi_checkin) on hot.politicas from authenticated;
  end if;
end $r$;
commit;
