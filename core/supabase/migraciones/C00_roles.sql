-- NEXA CORE · C00 · rol de los módulos/procesos (sin contraseña, sin herencia, sin inicio de sesión). NO se concede a «authenticator»: la Data API no puede asumirlo; solo la pasarela, por conexión directa, con SET ROLE.
-- Quien instala (p. ej. el rol postgres de Supabase, sin superusuario) queda autorizado a SET ROLE core_worker (PostgreSQL 16+: ADMIN no basta para asumirlo).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'core_worker') then create role core_worker nologin noinherit; end if;
  if not pg_has_role(current_user, 'core_worker', 'set') then execute format('grant core_worker to %I with set true, inherit false', current_user); end if;
end $$;
