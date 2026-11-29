-- NEXA CORE · registro del PRIMER administrador maestro de la plataforma (autorizado por el propietario el 29-nov-2026; idempotente).
-- Solo da de alta a UNA persona que ya existe en Auth y en NEXA como «carlosgamez» con rol «admin» en NEXA; no crea empresas ni activa módulos; no cambia nada de NEXA.
-- Toda operación de plataforma exige sesión aal2 (verificación en dos pasos): hasta inscribir su segundo factor (pantalla «Seguridad de la cuenta» de NEXA v518) el alta existe pero no puede operar.
-- Reversión: update core.plataforma_admins set activo = false where user_id = '4049acab-9e63-4b37-8fa7-ae40d26fbdc3';
begin;
set local lock_timeout = '5s';
do $r$
declare uid uuid := '4049acab-9e63-4b37-8fa7-ae40d26fbdc3'; login text; rol text;
begin
  if to_regclass('core.plataforma_admins') is null then raise exception 'CORE no está instalado (fase 0)'; end if;
  select coalesce(to_jsonb(p) ->> 'login', p.user_id), p.role into login, rol from public.pa_profiles p join auth.users u on u.id = p.auth_id where p.auth_id = uid;   -- «login» es la columna de inicio de sesión de NEXA (user_id es su identificador interno)
  if login is null then raise exception 'La persona % no existe en Auth y en NEXA: se detiene', uid; end if;
  if login <> 'carlosgamez' then raise exception 'El identificador no corresponde al login esperado (carlosgamez): se detiene'; end if;
  if rol <> 'admin' then raise exception 'La persona no conserva el rol administrativo de NEXA (rol actual: %): se detiene', rol; end if;
  insert into core.perfiles (user_id, nombre) select id, split_part(email, '@', 1) from auth.users where id = uid on conflict (user_id) do nothing;
  if not exists (select 1 from core.plataforma_admins where user_id = uid and activo and nivel = 'maestro') then
    insert into core.plataforma_admins (user_id, nivel) values (uid, 'maestro') on conflict (user_id) do update set nivel = 'maestro', activo = true;
    insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id, despues) values (null, null, 'sql', 'plataforma_admin_definido', 'plataforma_admin', uid::text, jsonb_build_object('nivel', 'maestro', 'activo', true, 'via', 'registro_inicial_autorizado'));
  end if;
end $r$;
commit;
select jsonb_build_object('administradores_de_plataforma', (select count(*) from core.plataforma_admins where activo), 'maestros', (select count(*) from core.plataforma_admins where activo and nivel = 'maestro')) as registro_admin_maestro;
