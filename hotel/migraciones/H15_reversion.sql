-- Reversión de H15. Quita el permiso de editar el precio con 1 persona; la columna y sus valores se conservan (no se borra información).
-- La app (v553) deja de ofrecer el campo si no puede guardarlo; sin precio especial, se cobra el precio normal.
begin;
do $r$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'tipos_habitacion' and column_name = 'precio_una_persona') then
    revoke update (precio_una_persona) on hot.tipos_habitacion from authenticated;
  end if;
end $r$;
commit;
