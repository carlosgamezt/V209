-- NEXA CORE · FACTURACIÓN POR EMPRESA (C22): recibos siempre; la factura (fel) se enciende por empresa, en PRUEBAS o REAL, desde el panel del creador. GENERADO por core/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Solo dos funciones del panel (api.pla_facturacion y api.pla_facturacion_definir; escribir exige maestro con dos pasos); no crea tablas, no toca RLS, permisos de empresas, datos, el esquema public ni las excepciones. Reversión: core/supabase/migraciones/reversion_C22.sql.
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
do $g2$ begin if to_regclass('core.limites_catalogo') is null or not exists (select 1 from core.limites_catalogo where modulo = 'fel' and clave = 'bloquear_al_llegar') then raise exception 'Detenido: faltan C20/C21'; end if;
  if not exists (select 1 from core.modulos where codigo = 'fel') then raise exception 'Detenido: el módulo fel no está registrado'; end if; end $g2$;
create temp table _c22 on commit drop as select (select count(*) from core.empresa_modulos) as modulos, (select count(*) from core.configuracion) as configuracion, (select count(*) from core.empresa_limites) as excepciones;
-- ====== C22 ======
-- NEXA CORE · C22 · facturación por empresa desde el panel del creador (Carlos, 7-dic-2026): toda empresa emite RECIBOS por defecto;
-- la FACTURA electrónica (módulo fel) se enciende por empresa y se elige si factura en PRUEBAS o REAL (emision_real_habilitada, clave
-- solo de plataforma del manifiesto de FEL). Control de facturación: sin límites, solo una cantidad de referencia opcional (C20/C21).
-- Solo funciones del panel (maestro con dos pasos para escribir); no crea tablas, no toca RLS, permisos de empresas ni el esquema public.
-- Aditiva e idempotente. Reversión: reversion_C22.sql.

-- Estado de facturación de una empresa (o de todas, para «Control de facturación»).
create or replace function api.pla_facturacion(p_empresa uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(x order by x ->> 'activa' desc, x ->> 'nombre') from (
    select jsonb_build_object(
      'empresa_id', e.id, 'nombre', e.nombre_comercial, 'nit', e.nit, 'razon_social', e.razon_social, 'estado_empresa', e.estado,
      'recibos', true,
      'fel_estado', em.estado,
      'activa', coalesce(em.estado in ('activo', 'solicitado', 'aprovisionando'), false),
      'real', coalesce((select (c.valor)::text = 'true' from core.configuracion c where c.ambito = 'modulo' and c.empresa_id = e.id and c.modulo = 'fel' and c.clave = 'emision_real_habilitada'), false),
      'requisitos', jsonb_build_object('nit', e.nit is not null, 'razon_social', nullif(btrim(coalesce(e.razon_social, '')), '') is not null),
      'referencia', nullif(core.limites_vigentes(e.id, 'fel') -> 'certificaciones_mes', 'null'::jsonb),
      'bloquear', coalesce((core.limites_vigentes(e.id, 'fel') ->> 'bloquear_al_llegar') = '1', false),
      'usados', null   -- se llena cuando FEL de producción reporte lo certificado (esquema propio dentro de CORE)
    ) as x
    from core.empresas e left join core.empresa_modulos em on em.empresa_id = e.id and em.modulo = 'fel'
    where (p_empresa is null and e.estado <> 'baja') or e.id = p_empresa) q), '[]'::jsonb);
end $$;

-- Encender o apagar la factura de una empresa y elegir PRUEBAS o REAL. Solo el creador (maestro con dos pasos).
create or replace function api.pla_facturacion_definir(p_empresa uuid, p_activa boolean, p_real boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; e record; est text; antes jsonb; real_ boolean := coalesce(p_real, false) and coalesce(p_activa, false);
begin
  u := core.exigir_maestro_aal2();
  if p_activa is null then raise exception 'CORE_FACTURACION_INVALIDA: indica si la factura queda encendida' using errcode = '22023'; end if;
  select * into e from core.empresas where id = p_empresa;
  if not found then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  select estado into est from core.empresa_modulos where empresa_id = p_empresa and modulo = 'fel';
  antes := (api.pla_facturacion(p_empresa)) -> 0;
  if real_ and (e.nit is null or nullif(btrim(coalesce(e.razon_social, '')), '') is null) then
    raise exception 'CORE_FACTURACION_REQUISITOS: para facturar en REAL la empresa necesita NIT y razón social' using errcode = '22023';
  end if;
  if p_activa and coalesce(est, '') not in ('activo', 'solicitado', 'aprovisionando') then perform core.solicitar_modulo(p_empresa, 'fel', 'activar', 'manual'); end if;
  if not p_activa and est in ('activo', 'solicitado', 'aprovisionando', 'error') then perform core.solicitar_modulo(p_empresa, 'fel', 'desactivar', 'manual'); end if;
  if exists (select 1 from core.empresa_modulos where empresa_id = p_empresa and modulo = 'fel') then
    insert into core.configuracion (ambito, empresa_id, modulo, clave, valor, actualizado_por) values
      ('modulo', p_empresa, 'fel', 'emision_real_habilitada', to_jsonb(real_), u),
      ('modulo', p_empresa, 'fel', 'ambiente', to_jsonb(case when real_ then 'produccion' else 'pruebas' end), u)
    on conflict (ambito, coalesce(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(modulo, ''), clave)
    do update set valor = excluded.valor, actualizado_por = excluded.actualizado_por, actualizado_en = now();
    perform core.evento('config_cambiada', p_empresa, 'fel', jsonb_build_object('clave', 'emision_real_habilitada'));
    perform core.evento('config_cambiada', p_empresa, 'fel', jsonb_build_object('clave', 'ambiente'));
  end if;
  perform core.auditar(p_empresa, 'facturacion_definida', 'empresa_modulo', 'fel', antes, jsonb_build_object('activa', p_activa, 'real', real_), 'plataforma');
  return (api.pla_facturacion(p_empresa)) -> 0;
end $$;

-- ====== privilegios mínimos de lo nuevo (mismo patrón de C06/C14/C20) ======
do $p$ declare f text; begin
  foreach f in array array['api.pla_facturacion(uuid)', 'api.pla_facturacion_definir(uuid,boolean,boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $p$;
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
  if to_regprocedure('api.pla_facturacion(uuid)') is null or to_regprocedure('api.pla_facturacion_definir(uuid,boolean,boolean)') is null then raise exception 'DESHECHO: faltan las funciones de C22'; end if;
  if has_function_privilege('anon', 'api.pla_facturacion_definir(uuid,boolean,boolean)', 'execute') or has_function_privilege('anon', 'api.pla_facturacion(uuid)', 'execute') then raise exception 'DESHECHO: anon ejecuta la API de facturación'; end if;
  if (select count(*) from core.empresa_modulos) <> (select modulos from _c22) or (select count(*) from core.configuracion) <> (select configuracion from _c22) or (select count(*) from core.empresa_limites) <> (select excepciones from _c22) then raise exception 'DESHECHO: C22 cambió datos'; end if;
end $h$;
commit;
select jsonb_build_object('paso', 'core_facturacion_por_empresa', 'funciones', 2, 'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (with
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
)) as core_verificar_fase0 from m) z)) as core_facturacion_por_empresa;
