-- NEXA CORE · FASE 2 de la integración de OPERACIONES (AUTORIZADA el 29-nov-2026 por el propietario tras superar las verificaciones reales de la fase 0: se aplica sola al llegar a main). GENERADO por core/herramientas/generar_fase2.py. NO EDITAR A MANO.
-- Qué hace: crea la empresa de Operaciones en CORE, activa el módulo «operaciones» SOLO para ella (origen manual) y copia como espejo la identidad de NEXA: una membresía por persona con su rol de fábrica y su alcance (región, sucursal, asignadas).
-- Qué NO hace: no escribe en pa_docs ni pa_profiles ni en ninguna tabla de NEXA; no cambia permisos, roles ni funciones de NEXA; no hace que CORE sea la fuente de verdad (fase 3); excluye el rol propio «ROL NUEVO PRUEBA» (r_muzz98k1), que queda intacto en NEXA.
-- Quién es el propietario de la empresa: la persona cuyo identificador va en este archivo (se comprueba que sea el login indicado). Reversión: select api.pla_revertir_operaciones() o core.revertir_integracion_operaciones() (retira solo el espejo).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _core_f2 (clave text primary key, valor text) on commit drop;
insert into _core_f2 select 'huella_public', (select md5(string_agg(x, '|' order by x)) from (
    select 'T:' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' || coalesce(c.relacl::text, '') as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
    union all select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%') q);
insert into _core_f2 select 'perfiles_nexa', md5(coalesce((select string_agg(p::text, '|' order by p.auth_id) from public.pa_profiles p), ''));
do $g$ declare login text;
begin
  if to_regclass('core.parametros') is null then raise exception 'Fase 2 detenida: CORE no está instalado (fase 0)'; end if;
  if not exists (select 1 from core.modulos where codigo = 'operaciones') then raise exception 'Fase 2 detenida: el módulo operaciones no está en el catálogo'; end if;
  select coalesce(to_jsonb(p) ->> 'login', p.user_id) into login from public.pa_profiles p join auth.users u on u.id = p.auth_id where p.auth_id = '4049acab-9e63-4b37-8fa7-ae40d26fbdc3' and p.role = 'admin';
  if login is distinct from 'carlosgamez' then raise exception 'Fase 2 detenida: el propietario indicado no es la persona esperada (carlosgamez) con rol admin en NEXA'; end if;
  -- respaldo comprobado: archivado continuo de WAL reciente (recuperación a un punto en el tiempo) o la copia de pa_docs/pa_profiles hecha por E0
  if not ((current_setting('archive_mode') = 'on' and exists (select 1 from pg_stat_archiver where last_archived_time > now() - interval '60 minutes')) or to_regclass('public.pa_docs_respaldo_e0') is not null) then
    raise exception 'Fase 2 detenida: no se pudo comprobar un respaldo reciente (archivado de WAL o copia E0)'; end if;
  if exists (select 1 from core.integraciones where modulo = 'operaciones' and estado = 'espejo') then raise notice 'La integración ya estaba en espejo: se actualiza (idempotente)'; end if;
end $g$;
-- ====== C12 (exclusiones) ======
-- NEXA CORE · C12 · exclusiones explícitas de la integración de Operaciones (p. ej. un rol propio de NEXA que se conserva intacto y no se sincroniza).
-- La lista vive en core.integracion_exclusiones (por rol o por persona); el ensayo y la sincronización las respetan y las informan aparte. Aditivo e idempotente; no toca NEXA.
create table if not exists core.integracion_exclusiones (
  modulo text not null check (modulo ~ '^[a-z][a-z0-9_]{1,19}$'), tipo text not null check (tipo in ('rol', 'persona')), valor text not null check (length(valor) between 1 and 80),
  motivo text not null, creada_en timestamptz not null default now(), primary key (modulo, tipo, valor)
);
alter table core.integracion_exclusiones enable row level security;
insert into core.integracion_exclusiones (modulo, tipo, valor, motivo)
select 'operaciones', 'rol', 'r_muzz98k1', 'Rol propio «ROL NUEVO PRUEBA» de NEXA: se conserva intacto en Operaciones y queda fuera de la integración (decisión del propietario, temporal)'
on conflict do nothing;
create or replace function core.operaciones_excluido(p_rol text, p_user text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from core.integracion_exclusiones e where e.modulo = 'operaciones' and ((e.tipo = 'rol' and e.valor = p_rol) or (e.tipo = 'persona' and e.valor = p_user)))
$$;
create or replace function core.operaciones_sync(p_empresa uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; rid uuid; m core.membresias%rowtype; nuevo jsonb; rol_actual text; nuevos int := 0; camb int := 0; susp int := 0; reac int := 0; sin_rol int := 0; sin_auth int := 0; exc int := 0;
begin
  for r in select * from core.operaciones_origen() loop
    if not exists (select 1 from auth.users u where u.id = r.auth_id) then sin_auth := sin_auth + 1; continue; end if;
    if core.operaciones_excluido(r.rol, r.user_id) then exc := exc + 1; continue; end if;   -- excluido por decisión: ni se integra ni se toca
    select id into rid from core.roles where empresa_id is null and modulo = 'operaciones' and codigo = r.rol;
    if rid is null then sin_rol := sin_rol + 1; continue; end if;
    nuevo := jsonb_build_object('user_id', r.user_id, 'region', r.region, 'branch', r.branch, 'assigned', coalesce(r.assigned, 'null'::jsonb));
    insert into core.perfiles (user_id, nombre) values (r.auth_id, r.user_id) on conflict do nothing;
    select * into m from core.membresias where empresa_id = p_empresa and user_id = r.auth_id for update;
    if not found then
      insert into core.membresias (empresa_id, user_id, origen, alcance) values (p_empresa, r.auth_id, 'operaciones', jsonb_build_object('operaciones', nuevo));
      insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, r.auth_id, rid);
      nuevos := nuevos + 1;
    else
      select string_agg(ro.codigo, ',') into rol_actual from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id where mr.empresa_id = p_empresa and mr.user_id = r.auth_id and ro.modulo = 'operaciones';
      if rol_actual is distinct from r.rol or (m.alcance -> 'operaciones') is distinct from nuevo then
        update core.membresias set alcance = m.alcance || jsonb_build_object('operaciones', nuevo), actualizado_en = now() where empresa_id = p_empresa and user_id = r.auth_id;
        delete from core.membresia_roles mr using core.roles ro where ro.id = mr.rol_id and ro.modulo = 'operaciones' and mr.empresa_id = p_empresa and mr.user_id = r.auth_id;
        insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, r.auth_id, rid);
        camb := camb + 1;
        perform core.revocar_concesiones(p_empresa, r.auth_id, 'operaciones', 'sincronizacion_operaciones');
      end if;
      if m.estado = 'suspendida' and m.origen = 'operaciones' then
        update core.membresias set estado = 'activa', actualizado_en = now() where empresa_id = p_empresa and user_id = r.auth_id; reac := reac + 1;
      end if;
    end if;
  end loop;
  -- personas del espejo que ya no están en NEXA: se suspenden (nunca se borran) y pierden sus accesos
  with s as (update core.membresias m2 set estado = 'suspendida', actualizado_en = now()
              where m2.empresa_id = p_empresa and m2.origen = 'operaciones' and m2.estado = 'activa' and not exists (select 1 from core.operaciones_origen() o where o.auth_id = m2.user_id and not core.operaciones_excluido(o.rol, o.user_id)) returning m2.user_id)
  select count(*) into susp from s;
  if susp > 0 then perform core.revocar_concesiones(p_empresa, null, 'operaciones', 'baja_en_operaciones'); end if;
  return jsonb_build_object('nuevos', nuevos, 'cambiados', camb, 'suspendidos', susp, 'reactivados', reac, 'sin_rol_mapeado', sin_rol, 'sin_usuario_auth', sin_auth, 'excluidos', exc);
end $$;

create or replace function core.integrar_operaciones(p_aplicar boolean default false, p_empresa_nombre text default 'Empresa NEXA', p_propietario uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare eid uuid; rs jsonb; excl jsonb; ya core.integraciones%rowtype; rolmap jsonb; sin_map jsonb; total int; mapeables int; sin_auth int; rolp uuid;
begin
  select count(*)::int, count(*) filter (where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) and exists (select 1 from auth.users u where u.id = o.auth_id) and not core.operaciones_excluido(o.rol, o.user_id))::int,
         count(*) filter (where not exists (select 1 from auth.users u where u.id = o.auth_id))::int into total, mapeables, sin_auth
  from core.operaciones_origen() o;
  select coalesce(jsonb_object_agg(rol, n), '{}'::jsonb) into rolmap from (select o.rol, count(*) n from core.operaciones_origen() o where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) and not core.operaciones_excluido(o.rol, o.user_id) group by o.rol) x;
  select coalesce(jsonb_object_agg(coalesce(rol, '(vacío)'), n), '{}'::jsonb) into sin_map from (select o.rol, count(*) n from core.operaciones_origen() o where not exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) and not core.operaciones_excluido(o.rol, o.user_id) group by o.rol) x;
  select coalesce(jsonb_object_agg(rol, n), '{}'::jsonb) into excl from (select coalesce(o.rol, '(vacío)') as rol, count(*) n from core.operaciones_origen() o where core.operaciones_excluido(o.rol, o.user_id) group by o.rol) x;
  select * into ya from core.integraciones where modulo = 'operaciones';
  rs := jsonb_build_object('aplicar', p_aplicar, 'perfiles_en_nexa', total, 'integrables', mapeables, 'sin_usuario_auth', sin_auth, 'por_rol', rolmap, 'roles_sin_mapeo', sin_map, 'excluidos_por_decision', excl, 'estado_actual', coalesce(ya.estado, 'sin_integrar'));
  if not p_aplicar then return rs; end if;

  if p_propietario is null or not exists (select 1 from auth.users where id = p_propietario) then raise exception 'CORE_PROPIETARIO_REQUERIDO: indique un usuario existente como propietario de la empresa' using errcode = '22023'; end if;
  if not exists (select 1 from core.modulos where codigo = 'operaciones') then raise exception 'CORE_MODULO_OPERACIONES_NO_REGISTRADO' using errcode = '22023'; end if;
  if ya.modulo is not null then eid := ya.empresa_id;
  else
    insert into core.empresas (nombre_comercial, creado_por) values (p_empresa_nombre, p_propietario) returning id into eid;
    insert into core.integraciones (modulo, empresa_id) values ('operaciones', eid);
  end if;
  update core.integraciones set estado = 'espejo', actualizada_en = now() where modulo = 'operaciones';
  insert into core.empresa_modulos (empresa_id, modulo, estado, origen, activado_en) values (eid, 'operaciones', 'activo', 'manual', now())
  on conflict (empresa_id, modulo) do update set estado = 'activo', origen = 'manual', desactivado_en = null, actualizado_en = now();
  insert into core.perfiles (user_id, nombre) select id, split_part(email, '@', 1) from auth.users where id = p_propietario on conflict do nothing;
  insert into core.membresias (empresa_id, user_id) values (eid, p_propietario) on conflict do nothing;
  select id into rolp from core.roles where empresa_id is null and modulo = 'core' and codigo = 'propietario';
  insert into core.membresia_roles (empresa_id, user_id, rol_id) values (eid, p_propietario, rolp) on conflict do nothing;
  rs := rs || jsonb_build_object('empresa_id', eid) || jsonb_build_object('sincronizacion', core.operaciones_sync(eid));
  update core.integraciones set resumen = rs, actualizada_en = now() where modulo = 'operaciones';
  perform core.auditar(eid, 'operaciones_integrada', 'integracion', 'operaciones', null, rs - 'por_rol');
  perform core.evento('operaciones_integrada', eid, 'operaciones', jsonb_build_object('fase', 'espejo'));
  return rs;
end $$;

-- privilegios mínimos (los mismos que C11) para lo nuevo
do $p$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core', 'api', 'core_sys', 'core_rls') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('api', 'core_rls') loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'core_worker') then
    for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core_sys' loop
      execute format('grant execute on function %s to core_worker', f.sig);
    end loop;
  end if;
end $p$;
revoke all on all tables in schema core from public, anon, authenticated;
-- ====== espejo ======
create temp table _core_f2r on commit drop as select core.integrar_operaciones(true, 'Empresa NEXA', '4049acab-9e63-4b37-8fa7-ae40d26fbdc3'::uuid) as r;
-- ====== verificación ======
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
do $v$
declare rv jsonb; e uuid; esperadas int; mal int; prop_perfil boolean;
begin
  select f.r into rv from _core_f2r f; e := (rv ->> 'empresa_id')::uuid;
  if (select valor from _core_f2 where clave = 'huella_public') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'FASE 2 DESHECHA: cambió el esquema public de NEXA'; end if;
  if (select valor from _core_f2 where clave = 'perfiles_nexa') is distinct from md5(coalesce((select string_agg(p::text, '|' order by p.auth_id) from public.pa_profiles p), '')) then raise exception 'FASE 2 DESHECHA: cambió pa_profiles'; end if;
  if (select core_verificar_fase0::jsonb ->> 'ok' from _core_v) is distinct from 'true' then raise exception 'FASE 2 DESHECHA: la verificación de seguridad de CORE falló'; end if;
  select count(*) into esperadas from public.pa_profiles p where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = p.role) and exists (select 1 from auth.users u where u.id = p.auth_id) and not core.operaciones_excluido(p.role, p.user_id);
  select exists (select 1 from public.pa_profiles p where p.auth_id = '4049acab-9e63-4b37-8fa7-ae40d26fbdc3'::uuid and exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = p.role) and not core.operaciones_excluido(p.role, p.user_id)) into prop_perfil;
  esperadas := esperadas + (case when prop_perfil then 0 else 1 end);
  if (select count(*) from core.membresias where empresa_id = e) <> esperadas then raise exception 'FASE 2 DESHECHA: las membresías (%) no coinciden con las esperadas (%)', (select count(*) from core.membresias where empresa_id = e), esperadas; end if;
  if exists (select 1 from core.membresias m join public.pa_profiles p on p.auth_id = m.user_id where m.empresa_id = e and core.operaciones_excluido(p.role, p.user_id)) then raise exception 'FASE 2 DESHECHA: una persona excluida quedó integrada'; end if;
  select count(*) into mal from core.membresias m join public.pa_profiles p on p.auth_id = m.user_id join core.roles ro on ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = p.role
   where m.empresa_id = e and not core.operaciones_excluido(p.role, p.user_id)
     and core.permisos_de(e, m.user_id, 'operaciones') is distinct from coalesce((select array_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp where rp.rol_id = ro.id), '{}'::text[]);
  if mal <> 0 then raise exception 'FASE 2 DESHECHA: % personas con permisos distintos a los de su rol de fábrica', mal; end if;
  if (select count(*) from core.membresias m join public.pa_profiles p on p.auth_id = m.user_id where m.empresa_id = e and (m.alcance -> 'operaciones' ->> 'region') is distinct from p.region::text and p.region is not null) <> 0 then raise exception 'FASE 2 DESHECHA: el alcance (región) no coincide con NEXA'; end if;
  if (select string_agg(modulo || ':' || estado, ',') from core.empresa_modulos where empresa_id = e) is distinct from 'operaciones:activo' or not core.modulo_vigente(e, 'operaciones') then raise exception 'FASE 2 DESHECHA: debe haber solo el módulo operaciones activo'; end if;
  if (select count(*) from core.empresas) <> 1 then raise exception 'FASE 2 DESHECHA: debe existir exactamente una empresa'; end if;
end $v$;
-- ====== REVERSIÓN probada con los datos reales (subtransacción que SIEMPRE se deshace): retira el espejo sin tocar NEXA y confirma que se puede volver a empezar ======
do $r$
declare e uuid; antes text := md5(coalesce((select string_agg(p::text, '|' order by p.auth_id) from public.pa_profiles p), '')); fallos text[] := '{}';
begin
  select (f.r ->> 'empresa_id')::uuid into e from _core_f2r f;
  begin
    perform core.revertir_integracion_operaciones();
    if (select count(*) from core.membresias where empresa_id = e and origen = 'operaciones') <> 0 then fallos := array_append(fallos, 'quedaron membresías del espejo'); end if;
    if exists (select 1 from core.empresa_modulos where empresa_id = e and modulo = 'operaciones' and estado = 'activo') then fallos := array_append(fallos, 'el módulo siguió activo'); end if;
    if md5(coalesce((select string_agg(p::text, '|' order by p.auth_id) from public.pa_profiles p), '')) is distinct from antes then fallos := array_append(fallos, 'cambió pa_profiles'); end if;
    raise exception 'CORE_REVERSION_FIN';
  exception when others then
    if sqlerrm <> 'CORE_REVERSION_FIN' then fallos := array_append(fallos, 'error inesperado: ' || sqlerrm); end if;
  end;
  if cardinality(fallos) > 0 then raise exception 'FASE 2 DESHECHA: la reversión no funciona sobre los datos reales: %', array_to_string(fallos, '; '); end if;
  if (select count(*) from core.membresias where empresa_id = e) = 0 then raise exception 'FASE 2 DESHECHA: la prueba de reversión no debía dejar efectos'; end if;
end $r$;
-- ====== prueba con sesiones REALES (se deshace siempre): lo que ve cada rol por la API ======
create function pg_temp.f2_como(p_user uuid, p_ses uuid) returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_ses, 'aal', 'aal1', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  execute 'set local role authenticated';
end $f$;
do $s$
declare e uuid; rr record; ses uuid; got text[]; want text[]; n int := 0; fallos text[] := '{}'; r jsonb; esplat boolean;
begin
  select (f.r ->> 'empresa_id')::uuid into e from _core_f2r f;
  begin
    for rr in select distinct on (p.role) p.role, p.auth_id, ro.id as rid from public.pa_profiles p join core.roles ro on ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = p.role
              where not core.operaciones_excluido(p.role, p.user_id) and exists (select 1 from core.membresias m where m.empresa_id = e and m.user_id = p.auth_id) order by p.role, p.auth_id loop
      execute 'reset role'; esplat := exists (select 1 from core.plataforma_admins where user_id = rr.auth_id and activo);
      ses := gen_random_uuid(); execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', ses, rr.auth_id, 'aal1');
      select coalesce(array_agg(rp.permiso_codigo order by rp.permiso_codigo), '{}') into want from core.rol_permisos rp where rp.rol_id = rr.rid;
      perform pg_temp.f2_como(rr.auth_id, ses);
      got := api.permisos(e, 'operaciones');
      if got is not distinct from want then n := n + 1; else fallos := array_append(fallos, 'rol ' || rr.role || ': permisos por la API distintos a los de fábrica'); end if;
      r := api.mi_contexto();
      if jsonb_array_length(r -> 'empresas') = 1 and (r ->> 'plataforma')::boolean = esplat then n := n + 1; else fallos := array_append(fallos, 'rol ' || rr.role || ': mi_contexto inesperado'); end if;
      begin perform api.pla_empresas_listar(); fallos := array_append(fallos, 'rol ' || rr.role || ': usó la plataforma'); exception when others then if sqlerrm like 'CORE_PLATAFORMA_REQUERIDA%' or sqlerrm like 'CORE_MFA_REQUERIDA%' then n := n + 1; else fallos := array_append(fallos, 'plataforma: ' || sqlerrm); end if; end;
    end loop;
    execute 'reset role'; raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then fallos := array_append(fallos, 'error inesperado: ' || sqlerrm); end if;
  end;
  if cardinality(fallos) > 0 then raise exception 'FASE 2 DESHECHA: la prueba con sesiones reales falló: %', array_to_string(fallos, '; '); end if;
  if n < 3 then raise exception 'FASE 2 DESHECHA: la prueba con sesiones reales comprobó solo % casos', n; end if;
end $s$;
drop function pg_temp.f2_como(uuid, uuid);
commit;
-- resultado visible en el registro del flujo (solo conteos)
select jsonb_pretty(jsonb_build_object('estado', 'espejo', 'empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias),
  'por_rol_de_operaciones', (select jsonb_object_agg(codigo, n) from (select ro.codigo, count(*) n from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id where ro.modulo = 'operaciones' group by ro.codigo) x),
  'excluidos_por_decision', (select jsonb_agg(modulo || ':' || tipo || ':' || valor) from core.integracion_exclusiones),
  'resumen_de_la_integracion', (select resumen - 'por_rol' from core.integraciones where modulo = 'operaciones'))) as core_fase2_operaciones;
