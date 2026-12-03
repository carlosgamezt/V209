-- Reversión de H18. Quita el permiso de editar el nombre del NIT; la columna y sus valores se conservan (no se borra información).
begin;
do $r$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'huespedes' and column_name = 'nit_nombre') then
    revoke update (nit_nombre) on hot.huespedes from authenticated;
  end if;
end $r$;
commit;
