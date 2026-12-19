-- NEXA CORE C26 (12-dic-2026): el GERENTE de un restaurante crea y administra los usuarios de SU restaurante (Carlos: «sí prepáralo, para que lo adecúen a sus necesidades»).
-- Gerente = miembro ACTIVO de la empresa con rol core.propietario o restaurante.administrador. Solo puede:
--   · crear cuentas NUEVAS (nunca dar acceso a una cuenta que ya existe) con roles de restaurante de operación: mesero, cocina, bartender, cajero, encargado, lector;
--   · listar a las personas de su empresa;
--   · poner nueva contraseña a quien SOLO tiene esos roles en su empresa y en ninguna otra empresa (nunca a propietarios, gerentes, cuentas de plataforma o de Sistegua).
-- Las funciones nuevas son SECURITY DEFINER (como core.acceso_* de C19): las tablas de CORE no tienen políticas de escritura para authenticated y no se amplía RLS. Todo queda en core.auditoria.
-- Aditivo e idempotente: no modifica funciones, políticas ni datos existentes. Reversión: drop de las 5 funciones de este archivo.
begin;
set local lock_timeout = '5s';

create or replace function core.gerente_puede(p_actor uuid, p_empresa uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from core.empresas e where e.id = p_empresa and e.estado = 'activa')
     and core.modulo_vigente(p_empresa, 'restaurante')
     and exists (select 1 from core.membresias m join core.membresia_roles mr on mr.empresa_id = m.empresa_id and mr.user_id = m.user_id join core.roles r on r.id = mr.rol_id
                 where m.empresa_id = p_empresa and m.user_id = p_actor and m.estado = 'activa'
                   and ((r.modulo = 'core' and r.codigo = 'propietario') or (r.modulo = 'restaurante' and r.codigo = 'administrador')))
$$;

create or replace function core.gerente_roles_ok(p_roles jsonb) returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_roles) = 'array' and jsonb_array_length(p_roles) between 1 and 4
     and not exists (select 1 from jsonb_array_elements(p_roles) x where x ->> 'modulo' is distinct from 'restaurante' or (x ->> 'codigo') not in ('mesero', 'cocina', 'bartender', 'cajero', 'encargado', 'lector'))
$$;

-- La función core-accesos la llama CON LA SESIÓN de quien pide: devuelve su id si es gerente de esa empresa y los roles son de operación.
create or replace function api.gerente_acceso_validar(p_empresa uuid, p_roles jsonb) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from core.ctx();
  if not core.gerente_puede(c.o_user, p_empresa) then raise exception 'CORE_GERENTE_REQUERIDO: solo el gerente o el dueño del restaurante' using errcode = '42501'; end if;
  if p_roles is not null and not core.gerente_roles_ok(p_roles) then raise exception 'CORE_ROL_NO_PERMITIDO: el gerente solo crea meseros, cocina, barra, caja, encargado o lector' using errcode = '42501'; end if;
  if p_roles is not null then perform core.resolver_roles(p_empresa, p_roles); end if;
  return c.o_user;
end $$;

create or replace function api.gerente_miembros(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from core.ctx();
  if not core.gerente_puede(c.o_user, p_empresa) then raise exception 'CORE_GERENTE_REQUERIDO: solo el gerente o el dueño del restaurante' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.email) from (
    select m.user_id, pf.nombre, lower(u.email) as email, m.estado,
      coalesce((select jsonb_agg(r.modulo || '.' || r.codigo order by r.modulo, r.codigo) from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = m.empresa_id and mr.user_id = m.user_id), '[]'::jsonb) as roles
    from core.membresias m join core.perfiles pf on pf.user_id = m.user_id join auth.users u on u.id = m.user_id
    where m.empresa_id = p_empresa limit 300) x), '[]'::jsonb);
end $$;

-- Interna (solo core-accesos con la conexión del servidor): crea el acceso de una cuenta RECIÉN creada.
create or replace function core.gerente_otorgar(p_actor uuid, p_empresa uuid, p_user uuid, p_roles jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare ids uuid[]; x uuid;
begin
  if not core.gerente_puede(p_actor, p_empresa) then raise exception 'CORE_GERENTE_REQUERIDO' using errcode = '42501'; end if;
  if not core.gerente_roles_ok(p_roles) then raise exception 'CORE_ROL_NO_PERMITIDO' using errcode = '42501'; end if;
  if exists (select 1 from core.membresias where user_id = p_user) or exists (select 1 from core.plataforma_admins where user_id = p_user) or core.es_cuenta_sistegua(p_user)
    then raise exception 'CORE_CUENTA_EXISTENTE: el gerente solo crea cuentas nuevas' using errcode = '42501'; end if;
  ids := core.resolver_roles(p_empresa, p_roles);
  insert into core.perfiles (user_id, nombre) select p_user, split_part(u.email, '@', 1) from auth.users u where u.id = p_user on conflict (user_id) do nothing;
  insert into core.membresias (empresa_id, user_id, invitado_por) values (p_empresa, p_user, p_actor);
  foreach x in array ids loop insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, p_user, x) on conflict do nothing; end loop;
  insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id, antes, despues)
  values (p_empresa, p_actor, 'empresa', 'acceso_otorgado_gerente', 'membresia', p_user::text, null, jsonb_build_object('roles', p_roles, 'cuenta_nueva', true));
  perform core.evento('miembro_agregado', p_empresa, null, jsonb_build_object('user_id', p_user));
  return jsonb_build_object('ok', true);
end $$;

-- Interna: el gerente pone nueva contraseña solo a cuentas de operación de SU restaurante (sin otras empresas ni roles altos).
create or replace function core.gerente_restablecer(p_actor uuid, p_empresa uuid, p_user uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not core.gerente_puede(p_actor, p_empresa) then raise exception 'CORE_GERENTE_REQUERIDO' using errcode = '42501'; end if;
  if p_user = p_actor then raise exception 'CORE_PROPIA: tu contraseña la cambias en «Cambiar mi contraseña»' using errcode = '22023'; end if;
  if not exists (select 1 from core.membresias where empresa_id = p_empresa and user_id = p_user) then raise exception 'CORE_MIEMBRO_INEXISTENTE' using errcode = '22023'; end if;
  if exists (select 1 from core.membresias where user_id = p_user and empresa_id <> p_empresa)
     or exists (select 1 from core.plataforma_admins where user_id = p_user) or core.es_cuenta_sistegua(p_user)
     or exists (select 1 from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.user_id = p_user
                and not (r.modulo = 'restaurante' and r.codigo in ('mesero', 'cocina', 'bartender', 'cajero', 'encargado', 'lector')))
    then raise exception 'CORE_NO_PERMITIDO: a esta persona solo le cambia la contraseña el creador de Nexa' using errcode = '42501'; end if;
  insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id) values (p_empresa, p_actor, 'empresa', 'clave_restablecida_gerente', 'perfil', p_user::text);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function core.gerente_puede(uuid, uuid), core.gerente_roles_ok(jsonb), core.gerente_otorgar(uuid, uuid, uuid, jsonb), core.gerente_restablecer(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function api.gerente_acceso_validar(uuid, jsonb), api.gerente_miembros(uuid) from public, anon, authenticated;
grant execute on function api.gerente_acceso_validar(uuid, jsonb), api.gerente_miembros(uuid) to authenticated;
select jsonb_build_object('paso', 'core_accesos_gerente',
  'funciones', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname, p.proname) in (('core','gerente_puede'),('core','gerente_roles_ok'),('core','gerente_otorgar'),('core','gerente_restablecer'),('api','gerente_acceso_validar'),('api','gerente_miembros'))),
  'anon', has_function_privilege('anon', 'api.gerente_miembros(uuid)', 'execute') or has_function_privilege('anon', 'api.gerente_acceso_validar(uuid, jsonb)', 'execute')) as core_accesos_gerente;
commit;
