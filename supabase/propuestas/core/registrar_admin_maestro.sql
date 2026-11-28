-- NEXA CORE · registro del PRIMER administrador maestro de la plataforma (NO es automático: no está en supabase/auto; se ejecuta solo con autorización expresa).
-- Qué hace: da de alta UNA persona (que ya exista en Auth y en NEXA) como administrador «maestro» de CORE. No crea empresas ni activa módulos. Idempotente y reversible (ver el final).
-- Importante: toda operación de plataforma exige sesión aal2 (verificación en dos pasos). Hasta que esa persona tenga un segundo factor inscrito en Supabase Auth, el alta existe pero no puede operar (más seguro por defecto).
begin;
do $r$
declare uid uuid := '4049acab-9e63-4b37-8fa7-ae40d26fbdc3'; login text;
begin
  if to_regclass('core.plataforma_admins') is null then raise exception 'CORE no está instalado (fase 0)'; end if;
  select p.user_id into login from public.pa_profiles p join auth.users u on u.id = p.auth_id where p.auth_id = uid;
  if login is null then raise exception 'La persona % no existe en Auth y en NEXA', uid; end if;
  if login <> 'carlosgamez' then raise exception 'El identificador no corresponde al login esperado (carlosgamez): se detiene'; end if;
  insert into core.perfiles (user_id, nombre) select id, split_part(email, '@', 1) from auth.users where id = uid on conflict (user_id) do nothing;
  insert into core.plataforma_admins (user_id, nivel) values (uid, 'maestro') on conflict (user_id) do update set nivel = 'maestro', activo = true;
  insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id, despues) values (null, null, 'sql', 'plataforma_admin_definido', 'plataforma_admin', uid::text, jsonb_build_object('nivel', 'maestro', 'activo', true, 'via', 'registro_inicial'));
end $r$;
commit;
select jsonb_build_object('administradores_de_plataforma', (select count(*) from core.plataforma_admins where activo), 'maestros', (select count(*) from core.plataforma_admins where activo and nivel = 'maestro')) as registro_admin_maestro;
-- Reversión: update core.plataforma_admins set activo = false where user_id = '4049acab-9e63-4b37-8fa7-ae40d26fbdc3';
