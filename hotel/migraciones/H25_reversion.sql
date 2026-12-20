-- Reversión de H25: retira el permiso de cambiar el interruptor. La columna se conserva (no se borra información); volver a aplicar H25 restaura el permiso.
begin;
do $r$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'aviso_simultaneo') then
    revoke update (aviso_simultaneo) on hot.politicas from authenticated;
  end if;
end $r$;
commit;
