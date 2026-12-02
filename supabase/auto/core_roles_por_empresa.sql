-- NEXA CORE · ROLES PERSONALIZADOS POR EMPRESA (C18): el creador prende o apaga permisos de un rol de módulo para una sola empresa. GENERADO por core/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Agrega api.pla_roles_empresa, api.pla_rol_personalizar y api.pla_rol_restaurar (solo plataforma maestro + aal2); sin tablas nuevas; no toca políticas ni el esquema public. Reversión: drop de las 3 funciones (antes, restaurar los roles personalizados).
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
do $g2$ begin if to_regprocedure('core.exigir_plataforma(boolean)') is null or to_regprocedure('core.revocar_concesiones(uuid,uuid,text,text)') is null then raise exception 'Detenido: falta el panel maestro (C13) o el pase de módulo (C09)'; end if; end $g2$;
-- ====== C18 ======
-- NEXA CORE · C18 · roles PERSONALIZADOS por empresa: el creador (plataforma maestro + aal2) prende o apaga permisos de un rol de módulo (p. ej. Hotel · Recepción) solo para UNA empresa,
-- y puede restaurar los valores de fábrica. Decisión de Carlos (2026-12-02): solo él edita; los clientes le piden el cambio. Aditivo e idempotente: sin tablas nuevas (core.roles ya admite empresa_id).
-- Mecánica: la primera vez se crea la copia del rol para esa empresa (mismo código y nombre) y sus miembros pasan de la plantilla global a la copia; core.resolver_roles (C05) ya prefiere la copia
-- para invitaciones y asignaciones nuevas. Restaurar devuelve a los miembros a la plantilla y borra la copia. Los roles de CORE (propietario, administrador, lector) no se personalizan.
-- SECURITY DEFINER justificado: core.* no es legible ni escribible por authenticated (mismo patrón que el panel C13/C15); cada función exige core.exigir_plataforma(true), valida y audita.
create or replace function api.pla_roles_empresa(p_empresa uuid, p_modulo text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' then raise exception 'CORE_ROL_NO_EDITABLE' using errcode = '22023'; end if;
  if not exists (select 1 from core.empresas where id = p_empresa) then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  return jsonb_build_object('modulo', p_modulo, 'vigente', core.modulo_vigente(p_empresa, p_modulo),
    'permisos', coalesce((select jsonb_agg(jsonb_build_object('codigo', p.codigo, 'descripcion', p.descripcion, 'sensible', p.sensible) order by p.codigo)
                          from core.permisos p where p.modulo = p_modulo and not p.solo_plataforma), '[]'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('codigo', g.codigo, 'nombre', g.nombre, 'personalizado', e.id is not null,
        'fabrica', coalesce((select jsonb_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp where rp.rol_id = g.id), '[]'::jsonb),
        'permisos', coalesce((select jsonb_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp where rp.rol_id = coalesce(e.id, g.id)), '[]'::jsonb),
        'personas', (select count(*) from core.membresia_roles mr where mr.empresa_id = p_empresa and mr.rol_id = coalesce(e.id, g.id))) order by g.creado_en, g.codigo)
      from core.roles g left join core.roles e on e.empresa_id = p_empresa and e.modulo = g.modulo and e.codigo = g.codigo
      where g.empresa_id is null and g.modulo = p_modulo), '[]'::jsonb));
end $$;

create or replace function api.pla_rol_personalizar(p_empresa uuid, p_modulo text, p_codigo text, p_permisos text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare g core.roles%rowtype; eid uuid; p text; antes jsonb; despues jsonb;
begin
  perform core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' then raise exception 'CORE_ROL_NO_EDITABLE' using errcode = '22023'; end if;
  if not core.modulo_vigente(p_empresa, p_modulo) then raise exception 'CORE_MODULO_NO_VIGENTE' using errcode = '22023'; end if;
  select * into g from core.roles where empresa_id is null and modulo = p_modulo and codigo = p_codigo;
  if g.id is null then raise exception 'CORE_ROL_INEXISTENTE: %.%', p_modulo, p_codigo using errcode = '22023'; end if;
  foreach p in array coalesce(p_permisos, '{}') loop
    if not exists (select 1 from core.permisos where modulo = p_modulo and codigo = p and not solo_plataforma) then raise exception 'CORE_PERMISO_INEXISTENTE: %', p using errcode = '22023'; end if;
  end loop;
  select id into eid from core.roles where empresa_id = p_empresa and modulo = p_modulo and codigo = p_codigo;
  select coalesce(jsonb_agg(permiso_codigo order by permiso_codigo), '[]'::jsonb) into antes from core.rol_permisos where rol_id = coalesce(eid, g.id);
  if eid is null then
    insert into core.roles (empresa_id, modulo, codigo, nombre, sistema) values (p_empresa, p_modulo, p_codigo, g.nombre, false) returning id into eid;
    insert into core.membresia_roles (empresa_id, user_id, rol_id) select empresa_id, user_id, eid from core.membresia_roles where empresa_id = p_empresa and rol_id = g.id on conflict do nothing;
    delete from core.membresia_roles where empresa_id = p_empresa and rol_id = g.id;
  end if;
  delete from core.rol_permisos where rol_id = eid;
  insert into core.rol_permisos (rol_id, permiso_modulo, permiso_codigo) select distinct eid, p_modulo, x from unnest(coalesce(p_permisos, '{}')) x;
  select coalesce(jsonb_agg(permiso_codigo order by permiso_codigo), '[]'::jsonb) into despues from core.rol_permisos where rol_id = eid;
  perform core.auditar(p_empresa, 'rol_personalizado', 'rol', p_modulo || '.' || p_codigo, jsonb_build_object('permisos', antes), jsonb_build_object('permisos', despues), 'plataforma');
  perform core.revocar_concesiones(p_empresa, null, p_modulo, 'rol_cambiado');
  return jsonb_build_object('rol', p_modulo || '.' || p_codigo, 'personalizado', true, 'permisos', despues);
end $$;

create or replace function api.pla_rol_restaurar(p_empresa uuid, p_modulo text, p_codigo text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare gid uuid; eid uuid; antes jsonb;
begin
  perform core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' then raise exception 'CORE_ROL_NO_EDITABLE' using errcode = '22023'; end if;
  select id into gid from core.roles where empresa_id is null and modulo = p_modulo and codigo = p_codigo;
  if gid is null then raise exception 'CORE_ROL_INEXISTENTE: %.%', p_modulo, p_codigo using errcode = '22023'; end if;
  select id into eid from core.roles where empresa_id = p_empresa and modulo = p_modulo and codigo = p_codigo;
  if eid is null then return jsonb_build_object('rol', p_modulo || '.' || p_codigo, 'personalizado', false); end if;
  select coalesce(jsonb_agg(permiso_codigo order by permiso_codigo), '[]'::jsonb) into antes from core.rol_permisos where rol_id = eid;
  insert into core.membresia_roles (empresa_id, user_id, rol_id) select empresa_id, user_id, gid from core.membresia_roles where empresa_id = p_empresa and rol_id = eid on conflict do nothing;
  delete from core.roles where id = eid;
  perform core.auditar(p_empresa, 'rol_restaurado', 'rol', p_modulo || '.' || p_codigo, jsonb_build_object('permisos', antes), null, 'plataforma');
  perform core.revocar_concesiones(p_empresa, null, p_modulo, 'rol_cambiado');
  return jsonb_build_object('rol', p_modulo || '.' || p_codigo, 'personalizado', false);
end $$;

revoke all on function api.pla_roles_empresa(uuid, text) from public, anon, authenticated;
revoke all on function api.pla_rol_personalizar(uuid, text, text, text[]) from public, anon, authenticated;
revoke all on function api.pla_rol_restaurar(uuid, text, text) from public, anon, authenticated;
grant execute on function api.pla_roles_empresa(uuid, text) to authenticated;
grant execute on function api.pla_rol_personalizar(uuid, text, text, text[]) to authenticated;
grant execute on function api.pla_rol_restaurar(uuid, text, text) to authenticated;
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
  if has_function_privilege('anon', 'api.pla_roles_empresa(uuid,text)', 'execute') or has_function_privilege('anon', 'api.pla_rol_personalizar(uuid,text,text,text[])', 'execute') or has_function_privilege('anon', 'api.pla_rol_restaurar(uuid,text,text)', 'execute') then raise exception 'DESHECHO: anon puede ejecutar una función de C18'; end if;
  if not has_function_privilege('authenticated', 'api.pla_rol_personalizar(uuid,text,text,text[])', 'execute') then raise exception 'DESHECHO: authenticated no puede ejecutar api.pla_rol_personalizar'; end if;
end $h$;
-- ====== prueba con una sesión REAL (se deshace siempre): una persona sin plataforma no lee ni cambia roles ======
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
    if e is not null then
      begin perform api.pla_roles_empresa(e, 'hotel'); raise exception 'CORE_HUMO_MAL: leyó roles sin ser plataforma';
      exception when others then if sqlerrm !~ 'CORE_PLATAFORMA_REQUERIDA' then raise; end if; end;
      begin perform api.pla_rol_personalizar(e, 'hotel', 'recepcion', '{}'); raise exception 'CORE_HUMO_MAL: cambió un rol sin ser plataforma';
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
select jsonb_build_object('paso', 'core_roles_por_empresa', 'funcion', to_regprocedure('api.pla_rol_personalizar(uuid,text,text,text[])') is not null,
  'anon_ejecuta', has_function_privilege('anon', 'api.pla_rol_personalizar(uuid,text,text,text[])', 'execute'),
  'roles_personalizados', (select count(*) from core.roles where empresa_id is not null),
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
)) as core_verificar_fase0 from m) z)) as core_roles_por_empresa;
