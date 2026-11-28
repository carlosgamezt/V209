-- NEXA CORE · reversión completa (desarrollo/ensayo; en producción solo con autorización): elimina los esquemas de CORE y su disparador sobre auth.users. NO borra auth.users, sesiones ni nada de NEXA (public).
-- En Supabase el rol postgres no es dueño de auth.users: no puede soltar el disparador directamente, pero sí se elimina en cascada al borrar core.perfil_nuevo().
begin;
do $$ begin
  begin execute 'drop trigger if exists core_perfil_nuevo on auth.users'; exception when insufficient_privilege then null; end;
end $$;
drop schema if exists core_rls cascade;
drop schema if exists core_sys cascade;
drop schema if exists api cascade;
drop schema if exists core cascade;
commit;
