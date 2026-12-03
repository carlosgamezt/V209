-- NEXA CORE · ACCESOS CON USUARIO Y CONTRASEÑA TEMPORAL (C19): el creador da de alta a la persona y la primera vez debe cambiar su contraseña. GENERADO por core/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Agrega la columna core.perfiles.debe_cambiar (falso por omisión), api.pla_acceso_validar, api.mi_debe_cambiar y funciones internas core.* que solo usa la función core-accesos; no toca políticas, pa_profiles ni el esquema public. Reversión: drop de las funciones de C19 (la columna puede quedarse).
-- Revisión 3 (29-nov: la verificación de funciones compara antes y después, sin exigir permisos que NEXA restringe a propósito). Una transacción; lock_timeout 5 s; si cualquier comprobación falla, todo se deshace. No toca RLS, políticas, datos ni funciones de NEXA.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q);
do $g$ begin if to_regclass('core.parametros') is null then raise exception 'Detenido: CORE no está instalado (fase 0)'; end if; end $g$;
do $g2$ begin if to_regprocedure('core.exigir_plataforma(boolean)') is null or to_regprocedure('core.resolver_roles(uuid,jsonb)') is null then raise exception 'Detenido: falta la API de CORE'; end if; end $g2$;
-- ====== C19 ======
-- NEXA CORE · C19 · accesos con USUARIO y CONTRASEÑA TEMPORAL (como NEXA Sistegua): el creador da de alta a la persona, CORE le asigna empresa y roles,
-- y la primera vez que entra debe cambiar la contraseña. La cuenta (auth.users) la crea la Edge Function core-accesos con la clave de servicio; aquí solo vive la autorización y el registro.
-- Aditivo e idempotente: una columna nula-por-omisión en core.perfiles y funciones nuevas. No toca políticas, pa_profiles ni el esquema public.
-- Seguridad: api.pla_acceso_validar se ejecuta con la sesión de QUIEN LLAMA (exige plataforma maestro + aal2). Las core.* internas solo las ejecuta la función por su conexión directa (dueño), vuelven a comprobar
-- que el actor sea maestro activo y nunca tocan cuentas de NEXA Sistegua (con pa_profiles) ni de administradores de plataforma. SECURITY DEFINER justificado: core.* no es legible por authenticated ni por la función.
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
create temp table _core_v on commit drop as
with
 esq as (select nspname, oid from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls')),
 fn as (select p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig from pg_proc p join esq n on n.oid = p.pronamespace where p.prokind = 'f'),
 rel as (select c.oid, c.relname, n.nspname, c.relkind, c.relrowsecurity, c.relacl from pg_class c join esq n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'S', 'f', 'p')),
 anon_o as (select oid from pg_roles where rolname = 'anon'), auth_o as (select oid from pg_roles where rolname = 'authenticated'),
 m as (select
   (select count(*) from esq) as esquemas,
   (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p') and not relrowsecurity) as malos_tablas_sin_rls,
   (select count(*) from rel r, lateral aclexplode(r.relacl) a where a.grantee in (0, (select oid from anon_o), (select oid from auth_o))) as malos_tablas_con_permisos_para_anon_authenticated_o_publico,
   (select count(*) from rel where nspname = 'api') as malos_objetos_de_datos_en_api,
   (select count(*) from fn where not prosecdef or proconfig is null or not exists (select 1 from unnest(proconfig) c where c like 'search_path=%')) as malos_funciones_sin_definer_o_search_path,
   (select count(*) from fn where has_function_privilege('anon', oid, 'execute')) as malos_funciones_ejecutables_por_anon_o_publico,
   (select count(*) from fn where nspname in ('core', 'core_sys') and has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_internas_ejecutables_por_authenticated,
   (select count(*) from fn where nspname in ('api', 'core_rls') and not has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_api_no_ejecutables_por_authenticated,
   (select count(*) from fn where nspname <> 'core_sys' and has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_ejecutables_por_modulos_fuera_de_core_sys,
   (select count(*) from fn where nspname = 'core_sys' and not has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_core_sys_no_ejecutables_por_modulos,
   (select count(*) from esq where has_schema_privilege('anon', nspname, 'usage')) as malos_esquemas_con_uso_para_anon_o_publico,
   (select count(*) from esq where nspname in ('core', 'core_sys') and has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_internos_con_uso_para_authenticated,
   (select count(*) from esq where nspname in ('api', 'core_rls') and not has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_api_sin_uso_para_authenticated,
   (select count(*) from esq where nspname <> 'core_sys' and has_schema_privilege('core_worker', nspname, 'usage')) as malos_esquemas_con_uso_para_modulos,
   exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'core_perfil_nuevo' and not tgisinternal) as trigger_de_perfiles
 )
select jsonb_pretty(jsonb_build_object(
  'ok', (m.esquemas = 4 and m.trigger_de_perfiles and m.malos_tablas_sin_rls + m.malos_tablas_con_permisos_para_anon_authenticated_o_publico + m.malos_objetos_de_datos_en_api + m.malos_funciones_sin_definer_o_search_path + m.malos_funciones_ejecutables_por_anon_o_publico
          + m.malos_funciones_internas_ejecutables_por_authenticated + m.malos_funciones_api_no_ejecutables_por_authenticated + m.malos_funciones_ejecutables_por_modulos_fuera_de_core_sys + m.malos_funciones_core_sys_no_ejecutables_por_modulos
          + m.malos_esquemas_con_uso_para_anon_o_publico + m.malos_esquemas_internos_con_uso_para_authenticated + m.malos_esquemas_api_sin_uso_para_authenticated + m.malos_esquemas_con_uso_para_modulos = 0),
  'comprobaciones', to_jsonb(m),
  'funciones_por_esquema', (select jsonb_object_agg(nspname, n) from (select nspname, count(*) n from fn group by nspname) x),
  'tablas_core', (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p')),
  'huella_estructura_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q),
  'estado_de_datos_de_core', jsonb_build_object('empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias), 'empresa_modulos', (select count(*) from core.empresa_modulos), 'plataforma_admins', (select count(*) from core.plataforma_admins), 'integraciones', (select count(*) from core.integraciones), 'perfiles', (select count(*) from core.perfiles), 'modulos_en_catalogo', (select jsonb_agg(codigo order by codigo) from core.modulos))
)) as core_verificar_fase0 from m;
do $v$ begin
  if (select core_verificar_fase0::jsonb ->> 'ok' from _core_v) is distinct from 'true' then raise exception 'DESHECHO: la verificación de seguridad de CORE falló'; end if;
end $v$;
do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
  if has_function_privilege('anon', 'api.pla_acceso_validar(uuid,jsonb)', 'execute') or has_function_privilege('anon', 'api.mi_debe_cambiar()', 'execute') then raise exception 'DESHECHO: anon puede ejecutar una función de C19'; end if;
  if has_function_privilege('authenticated', 'core.acceso_otorgar(uuid,uuid,uuid,jsonb,boolean)', 'execute') or has_function_privilege('authenticated', 'core.usuario_por_correo(text)', 'execute') or has_function_privilege('service_role', 'core.acceso_otorgar(uuid,uuid,uuid,jsonb,boolean)', 'execute') then raise exception 'DESHECHO: una función interna de C19 quedó expuesta'; end if;
  if exists (select 1 from core.perfiles where debe_cambiar) then raise exception 'DESHECHO: la columna nueva marcó cuentas existentes'; end if;
end $h$;
-- ====== prueba con una sesión REAL (se deshace siempre): una persona sin plataforma no valida altas y nadie existente debe cambiar contraseña ======
create function pg_temp.g_como(p_user uuid, p_ses uuid, p_rol text default 'authenticated') returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_ses, 'aal', 'aal2', 'role', p_rol)::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  execute format('set local role %I', p_rol);
end $f$;
do $s$
declare u1 uuid; s1 uuid := gen_random_uuid(); e uuid;
begin
  select p.auth_id into u1 from public.pa_profiles p join core.perfiles c on c.user_id = p.auth_id and c.activo
    where not exists (select 1 from core.plataforma_admins a where a.user_id = p.auth_id) order by p.auth_id limit 1;
  select id into e from core.empresas order by creado_en limit 1;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', s1, u1, 'aal1');
    perform pg_temp.g_como(u1, s1);
    if api.mi_debe_cambiar() then raise exception 'CORE_HUMO_MAL: una cuenta existente debe cambiar contraseña'; end if;
    if e is not null then
      begin perform api.pla_acceso_validar(e, '[]'::jsonb); raise exception 'CORE_HUMO_MAL: validó un alta sin ser plataforma';
      exception when others then if sqlerrm !~ 'CORE_PLATAFORMA_REQUERIDA' then raise; end if; end;
    end if;
    execute 'reset role';
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then raise exception 'DESHECHO: la prueba con sesión real falló: %', sqlerrm; end if;
  end;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'core_accesos_con_clave', 'funcion', to_regprocedure('api.pla_acceso_validar(uuid,jsonb)') is not null,
  'anon_ejecuta', has_function_privilege('anon', 'api.pla_acceso_validar(uuid,jsonb)', 'execute'),
  'deben_cambiar', (select count(*) from core.perfiles where debe_cambiar),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (with
 esq as (select nspname, oid from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls')),
 fn as (select p.oid, p.proname, n.nspname, p.prosecdef, p.proconfig from pg_proc p join esq n on n.oid = p.pronamespace where p.prokind = 'f'),
 rel as (select c.oid, c.relname, n.nspname, c.relkind, c.relrowsecurity, c.relacl from pg_class c join esq n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'S', 'f', 'p')),
 anon_o as (select oid from pg_roles where rolname = 'anon'), auth_o as (select oid from pg_roles where rolname = 'authenticated'),
 m as (select
   (select count(*) from esq) as esquemas,
   (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p') and not relrowsecurity) as malos_tablas_sin_rls,
   (select count(*) from rel r, lateral aclexplode(r.relacl) a where a.grantee in (0, (select oid from anon_o), (select oid from auth_o))) as malos_tablas_con_permisos_para_anon_authenticated_o_publico,
   (select count(*) from rel where nspname = 'api') as malos_objetos_de_datos_en_api,
   (select count(*) from fn where not prosecdef or proconfig is null or not exists (select 1 from unnest(proconfig) c where c like 'search_path=%')) as malos_funciones_sin_definer_o_search_path,
   (select count(*) from fn where has_function_privilege('anon', oid, 'execute')) as malos_funciones_ejecutables_por_anon_o_publico,
   (select count(*) from fn where nspname in ('core', 'core_sys') and has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_internas_ejecutables_por_authenticated,
   (select count(*) from fn where nspname in ('api', 'core_rls') and not has_function_privilege('authenticated', oid, 'execute')) as malos_funciones_api_no_ejecutables_por_authenticated,
   (select count(*) from fn where nspname <> 'core_sys' and has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_ejecutables_por_modulos_fuera_de_core_sys,
   (select count(*) from fn where nspname = 'core_sys' and not has_function_privilege('core_worker', oid, 'execute')) as malos_funciones_core_sys_no_ejecutables_por_modulos,
   (select count(*) from esq where has_schema_privilege('anon', nspname, 'usage')) as malos_esquemas_con_uso_para_anon_o_publico,
   (select count(*) from esq where nspname in ('core', 'core_sys') and has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_internos_con_uso_para_authenticated,
   (select count(*) from esq where nspname in ('api', 'core_rls') and not has_schema_privilege('authenticated', nspname, 'usage')) as malos_esquemas_api_sin_uso_para_authenticated,
   (select count(*) from esq where nspname <> 'core_sys' and has_schema_privilege('core_worker', nspname, 'usage')) as malos_esquemas_con_uso_para_modulos,
   exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'core_perfil_nuevo' and not tgisinternal) as trigger_de_perfiles
 )
select jsonb_pretty(jsonb_build_object(
  'ok', (m.esquemas = 4 and m.trigger_de_perfiles and m.malos_tablas_sin_rls + m.malos_tablas_con_permisos_para_anon_authenticated_o_publico + m.malos_objetos_de_datos_en_api + m.malos_funciones_sin_definer_o_search_path + m.malos_funciones_ejecutables_por_anon_o_publico
          + m.malos_funciones_internas_ejecutables_por_authenticated + m.malos_funciones_api_no_ejecutables_por_authenticated + m.malos_funciones_ejecutables_por_modulos_fuera_de_core_sys + m.malos_funciones_core_sys_no_ejecutables_por_modulos
          + m.malos_esquemas_con_uso_para_anon_o_publico + m.malos_esquemas_internos_con_uso_para_authenticated + m.malos_esquemas_api_sin_uso_para_authenticated + m.malos_esquemas_con_uso_para_modulos = 0),
  'comprobaciones', to_jsonb(m),
  'funciones_por_esquema', (select jsonb_object_agg(nspname, n) from (select nspname, count(*) n from fn group by nspname) x),
  'tablas_core', (select count(*) from rel where nspname = 'core' and relkind in ('r', 'p')),
  'huella_estructura_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q),
  'estado_de_datos_de_core', jsonb_build_object('empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias), 'empresa_modulos', (select count(*) from core.empresa_modulos), 'plataforma_admins', (select count(*) from core.plataforma_admins), 'integraciones', (select count(*) from core.integraciones), 'perfiles', (select count(*) from core.perfiles), 'modulos_en_catalogo', (select jsonb_agg(codigo order by codigo) from core.modulos))
)) as core_verificar_fase0 from m) z)) as core_accesos_con_clave;
