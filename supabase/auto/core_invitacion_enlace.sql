-- NEXA CORE · INVITACIÓN CON ENLACE ÚNICO (C17): invitar a un correo personal con un enlace de un solo uso. GENERADO por core/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Agrega la columna nula core.invitaciones.token_hash (solo la huella SHA-256 del enlace) y las funciones api.pla_invitar_enlace, api.invitacion_por_enlace y api.invitacion_aceptar_enlace; no toca políticas ni el esquema public. Reversión: drop de las 4 funciones de C17 (la columna puede quedarse, es nula).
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
do $g2$ begin if to_regprocedure('api.invitacion_aceptar(uuid)') is null or to_regprocedure('core.exigir_plataforma(boolean)') is null then raise exception 'Detenido: falta la API de CORE (C06) o el panel maestro (C14)'; end if; end $g2$;
-- ====== C17 ======
-- NEXA CORE · C17 · invitación con ENLACE ÚNICO: el creador invita a un correo personal; se genera un enlace de un solo uso (vence según invitacion_dias, 7 por omisión)
-- que la persona abre y acepta con SU cuenta, aunque su correo de acceso sea otro (p. ej. @planes.sistegua.com). Aditivo e idempotente.
-- Seguridad: el enlace lleva un secreto aleatorio de 256 bits; en la base solo se guarda su huella SHA-256 (columna nueva, nula para las invitaciones anteriores).
-- Un solo uso (estado pendiente → aceptada), vence, solo empresas activas, queda auditado quién aceptó. Las funciones son SECURITY DEFINER porque core.* no es legible por authenticated
-- (mismo patrón que api.invitacion_aceptar, C06); cada una exige sesión viva (core.ctx) y la de creación exige plataforma maestro con aal2.
alter table core.invitaciones add column if not exists token_hash text;
create unique index if not exists invitaciones_token_uq on core.invitaciones (token_hash) where token_hash is not null;

create or replace function api.pla_invitar_enlace(p_empresa uuid, p_email text, p_roles jsonb default '[]'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; iid uuid; tok text; vence timestamptz;
begin
  u := core.exigir_plataforma(true);
  if not exists (select 1 from core.empresas where id = p_empresa and estado = 'activa') then raise exception 'CORE_EMPRESA_INACTIVA' using errcode = '22023'; end if;
  perform core.resolver_roles(p_empresa, p_roles);
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  vence := now() + make_interval(days => core.param('invitacion_dias')::int);
  insert into core.invitaciones (empresa_id, email, roles, invitado_por, expira_en, token_hash)
  values (p_empresa, lower(btrim(p_email)), coalesce(p_roles, '[]'::jsonb), u, vence, encode(sha256(convert_to(tok, 'UTF8')), 'hex')) returning id into iid;
  perform core.auditar(p_empresa, 'invitacion_creada', 'invitacion', iid::text, null, jsonb_build_object('roles', p_roles, 'enlace', true), 'plataforma');
  return jsonb_build_object('id', iid, 'token', tok, 'expira_en', vence);
end $$;

create or replace function core.invitacion_de_enlace(p_token text) returns core.invitaciones language sql stable security definer set search_path = '' as $$
  select i.* from core.invitaciones i join core.empresas e on e.id = i.empresa_id
  where p_token ~ '^[0-9a-f]{64}$' and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and e.estado = 'activa' limit 1
$$;

create or replace function api.invitacion_por_enlace(p_token text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; inv core.invitaciones%rowtype;
begin
  select * into c from core.ctx();
  inv := core.invitacion_de_enlace(p_token);
  if inv.id is null then return jsonb_build_object('estado', 'no_valida'); end if;
  if inv.estado <> 'pendiente' then return jsonb_build_object('estado', 'usada'); end if;
  if inv.expira_en <= now() then return jsonb_build_object('estado', 'vencida'); end if;
  return jsonb_build_object('estado', 'pendiente', 'id', inv.id, 'expira_en', inv.expira_en,
    'empresa', (select nombre_comercial from core.empresas where id = inv.empresa_id),
    'ya_es_miembro', exists (select 1 from core.membresias m where m.empresa_id = inv.empresa_id and m.user_id = c.o_user and m.estado = 'activa'),
    'roles', coalesce((select jsonb_agg(coalesce(r.nombre, x ->> 'codigo') || case when x ->> 'modulo' = 'core' then '' else ' de ' || coalesce(m.nombre, x ->> 'modulo') end)
                       from jsonb_array_elements(inv.roles) x left join core.modulos m on m.codigo = x ->> 'modulo'
                       left join core.roles r on r.modulo = x ->> 'modulo' and r.codigo = x ->> 'codigo' and r.empresa_id is null), '[]'::jsonb));
end $$;

create or replace function api.invitacion_aceptar_enlace(p_token text) returns uuid language plpgsql security definer set search_path = '' as $$
declare c record; inv core.invitaciones%rowtype; ids uuid[]; x uuid;
begin
  select * into c from core.ctx();
  inv := core.invitacion_de_enlace(p_token);
  if inv.id is null then raise exception 'CORE_INVITACION_NO_VALIDA' using errcode = '22023'; end if;
  select * into inv from core.invitaciones where id = inv.id and estado = 'pendiente' for update;
  if not found then raise exception 'CORE_INVITACION_USADA' using errcode = '22023'; end if;
  if inv.expira_en <= now() then update core.invitaciones set estado = 'vencida' where id = inv.id; raise exception 'CORE_INVITACION_VENCIDA' using errcode = '22023'; end if;
  insert into core.membresias (empresa_id, user_id, invitado_por) values (inv.empresa_id, c.o_user, inv.invitado_por)
  on conflict (empresa_id, user_id) do update set estado = 'activa', actualizado_en = now();
  ids := core.resolver_roles(inv.empresa_id, inv.roles);
  foreach x in array ids loop insert into core.membresia_roles (empresa_id, user_id, rol_id) values (inv.empresa_id, c.o_user, x) on conflict do nothing; end loop;
  update core.invitaciones set estado = 'aceptada', user_id = c.o_user, aceptada_en = now() where id = inv.id;
  perform core.auditar(inv.empresa_id, 'invitacion_aceptada', 'invitacion', inv.id::text, null, jsonb_build_object('user_id', c.o_user, 'enlace', true, 'correo_invitado', inv.email));
  perform core.evento('miembro_agregado', inv.empresa_id, null, jsonb_build_object('user_id', c.o_user));
  return inv.empresa_id;
end $$;

revoke all on function api.pla_invitar_enlace(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function api.invitacion_por_enlace(text) from public, anon, authenticated;
revoke all on function api.invitacion_aceptar_enlace(text) from public, anon, authenticated;
revoke all on function core.invitacion_de_enlace(text) from public, anon, authenticated;
grant execute on function api.pla_invitar_enlace(uuid, text, jsonb) to authenticated;
grant execute on function api.invitacion_por_enlace(text) to authenticated;
grant execute on function api.invitacion_aceptar_enlace(text) to authenticated;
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
  if has_function_privilege('anon', 'api.invitacion_aceptar_enlace(text)', 'execute') or has_function_privilege('anon', 'api.invitacion_por_enlace(text)', 'execute') or has_function_privilege('anon', 'api.pla_invitar_enlace(uuid,text,jsonb)', 'execute') then raise exception 'DESHECHO: anon puede ejecutar una función de C17'; end if;
  if has_function_privilege('authenticated', 'core.invitacion_de_enlace(text)', 'execute') then raise exception 'DESHECHO: authenticated puede ejecutar core.invitacion_de_enlace'; end if;
  if not has_function_privilege('authenticated', 'api.invitacion_aceptar_enlace(text)', 'execute') then raise exception 'DESHECHO: authenticated no puede ejecutar api.invitacion_aceptar_enlace'; end if;
end $h$;
-- ====== prueba con una sesión REAL (se deshace siempre): un enlace inventado no es válido y no se puede aceptar; una persona sin plataforma no puede crear enlaces ======
create function pg_temp.g_como(p_user uuid, p_ses uuid, p_rol text default 'authenticated') returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_ses, 'aal', 'aal2', 'role', p_rol)::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  execute format('set local role %I', p_rol);
end $f$;
do $s$
declare u1 uuid; s1 uuid := gen_random_uuid(); r jsonb; e uuid;
begin
  select p.auth_id into u1 from public.pa_profiles p join core.perfiles c on c.user_id = p.auth_id and c.activo
    where not exists (select 1 from core.plataforma_admins a where a.user_id = p.auth_id) order by p.auth_id limit 1;
  select id into e from core.empresas order by creado_en limit 1;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', s1, u1, 'aal1');
    perform pg_temp.g_como(u1, s1);
    r := api.invitacion_por_enlace(repeat('ab', 32));
    if r ->> 'estado' <> 'no_valida' then raise exception 'CORE_HUMO_MAL: %', r; end if;
    begin perform api.invitacion_aceptar_enlace(repeat('ab', 32)); raise exception 'CORE_HUMO_MAL: aceptó un enlace inventado';
    exception when others then if sqlerrm !~ 'CORE_INVITACION_NO_VALIDA' then raise; end if; end;
    if e is not null then
      begin perform api.pla_invitar_enlace(e, 'prueba@ejemplo.com', '[]'::jsonb); raise exception 'CORE_HUMO_MAL: creó un enlace sin ser plataforma';
      exception when others then if sqlerrm ~ 'CORE_HUMO_MAL' then raise; end if; end;
    end if;
    execute 'reset role';
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then raise exception 'DESHECHO: la prueba con sesión real falló: %', sqlerrm; end if;
  end;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'core_invitacion_enlace', 'funcion', to_regprocedure('api.invitacion_aceptar_enlace(text)') is not null,
  'anon_ejecuta', has_function_privilege('anon', 'api.invitacion_aceptar_enlace(text)', 'execute'),
  'enlaces_creados', (select count(*) from core.invitaciones where token_hash is not null),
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
)) as core_verificar_fase0 from m) z)) as core_invitacion_enlace;
