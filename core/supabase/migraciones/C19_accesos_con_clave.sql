-- NEXA CORE · C19 · accesos con USUARIO y CONTRASEÑA TEMPORAL (como NEXA Sistegua): el creador da de alta a la persona, CORE le asigna empresa y roles,
-- y la primera vez que entra debe cambiar la contraseña. La cuenta (auth.users) la crea la Edge Function core-accesos con la clave de servicio; aquí solo vive la autorización y el registro.
-- Aditivo e idempotente: una columna nula-por-omisión en core.perfiles y funciones nuevas. No toca políticas, pa_profiles ni el esquema public.
-- Seguridad: api.pla_acceso_validar se ejecuta con la sesión de QUIEN LLAMA (exige plataforma maestro + aal2). Las core.* internas solo las ejecuta la función por su conexión directa (dueño), vuelven a comprobar
-- que el actor sea maestro activo y nunca tocan cuentas de NEXA Sistegua (con pa_profiles) ni de administradores de plataforma. SECURITY DEFINER justificado: core.* no es legible por authenticated ni por la función.
begin;
alter table core.perfiles add column if not exists debe_cambiar boolean not null default false;

create or replace function api.pla_acceso_validar(p_empresa uuid, p_roles jsonb) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid;
begin
  u := core.exigir_plataforma(true);
  if not exists (select 1 from core.empresas where id = p_empresa and estado = 'activa') then raise exception 'CORE_EMPRESA_INACTIVA' using errcode = '22023'; end if;
  perform core.resolver_roles(p_empresa, p_roles);
  return u;
end $$;

create or replace function core.acceso_actor_ok(p_actor uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from core.plataforma_admins a where a.user_id = p_actor and a.activo and a.nivel = 'maestro')
$$;

create or replace function core.es_cuenta_sistegua(p_user uuid) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare r boolean;
begin
  if to_regclass('public.pa_profiles') is null then return false; end if;
  execute 'select exists (select 1 from public.pa_profiles where auth_id = $1)' into r using p_user;
  return r;
end $$;

create or replace function core.usuario_por_correo(p_email text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', u.id, 'sistegua', core.es_cuenta_sistegua(u.id), 'plataforma', exists (select 1 from core.plataforma_admins a where a.user_id = u.id))
  from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1
$$;

create or replace function core.acceso_otorgar(p_actor uuid, p_empresa uuid, p_user uuid, p_roles jsonb, p_nueva boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare ids uuid[]; x uuid;
begin
  if not core.acceso_actor_ok(p_actor) then raise exception 'CORE_PLATAFORMA_REQUERIDA' using errcode = '42501'; end if;
  if not exists (select 1 from core.empresas where id = p_empresa and estado = 'activa') then raise exception 'CORE_EMPRESA_INACTIVA' using errcode = '22023'; end if;
  ids := core.resolver_roles(p_empresa, p_roles);
  insert into core.perfiles (user_id, nombre) select p_user, split_part(u.email, '@', 1) from auth.users u where u.id = p_user on conflict (user_id) do nothing;
  insert into core.membresias (empresa_id, user_id, invitado_por) values (p_empresa, p_user, p_actor)
  on conflict (empresa_id, user_id) do update set estado = 'activa', actualizado_en = now();
  foreach x in array ids loop insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, p_user, x) on conflict do nothing; end loop;
  if p_nueva then update core.perfiles set debe_cambiar = true where user_id = p_user; end if;
  insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id, antes, despues)
  values (p_empresa, p_actor, 'plataforma', 'acceso_otorgado', 'membresia', p_user::text, null, jsonb_build_object('roles', p_roles, 'cuenta_nueva', p_nueva));
  perform core.evento('miembro_agregado', p_empresa, null, jsonb_build_object('user_id', p_user));
  perform core.revocar_concesiones(p_empresa, p_user, null, 'roles_cambiados');
  return jsonb_build_object('ok', true);
end $$;

create or replace function core.acceso_restablecer(p_actor uuid, p_empresa uuid, p_user uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not core.acceso_actor_ok(p_actor) then raise exception 'CORE_PLATAFORMA_REQUERIDA' using errcode = '42501'; end if;
  if not exists (select 1 from core.membresias where empresa_id = p_empresa and user_id = p_user) then raise exception 'CORE_MIEMBRO_INEXISTENTE' using errcode = '22023'; end if;
  if core.es_cuenta_sistegua(p_user) then raise exception 'CORE_CUENTA_SISTEGUA: su contraseña se cambia en NEXA Sistegua' using errcode = '22023'; end if;
  if exists (select 1 from core.plataforma_admins where user_id = p_user) then raise exception 'CORE_CUENTA_PLATAFORMA' using errcode = '22023'; end if;
  update core.perfiles set debe_cambiar = true where user_id = p_user;
  insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id) values (p_empresa, p_actor, 'plataforma', 'clave_restablecida', 'perfil', p_user::text);
  return jsonb_build_object('ok', true);
end $$;

create or replace function core.clave_cambiada(p_user uuid) returns void language sql security definer set search_path = '' as $$
  update core.perfiles set debe_cambiar = false where user_id = p_user
$$;

create or replace function api.mi_debe_cambiar() returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from core.ctx();
  return coalesce((select debe_cambiar from core.perfiles where user_id = c.o_user), false);
end $$;

revoke all on function api.pla_acceso_validar(uuid, jsonb) from public, anon, authenticated;
revoke all on function core.acceso_actor_ok(uuid) from public, anon, authenticated;
revoke all on function core.es_cuenta_sistegua(uuid) from public, anon, authenticated;
revoke all on function core.usuario_por_correo(text) from public, anon, authenticated;
revoke all on function core.acceso_otorgar(uuid, uuid, uuid, jsonb, boolean) from public, anon, authenticated;
revoke all on function core.acceso_restablecer(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function core.clave_cambiada(uuid) from public, anon, authenticated;
revoke all on function api.mi_debe_cambiar() from public, anon, authenticated;
grant execute on function api.pla_acceso_validar(uuid, jsonb) to authenticated;
grant execute on function api.mi_debe_cambiar() to authenticated;
commit;
