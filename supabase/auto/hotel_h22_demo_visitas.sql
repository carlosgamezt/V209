-- NEXA HOTEL · H22 (registro de uso del enlace de demostración de Hotel: pantallas vistas, acciones usadas y tiempo; solo lo ve el creador). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; tabla nueva con RLS y sin permisos para anon/authenticated; no cambia tablas, datos ni políticas existentes. No toca public ni FEL. Pedido de Carlos 2026-12-09.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H22_reversion.sql (conserva los datos).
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
insert into _g select 'reservas', (select count(*)::text from hot.reservas);
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regclass('core.plataforma_admins') is null then raise exception 'Detenido: falta Hotel o CORE'; end if;
end $g$;
-- ====== H22_demo_visitas ======
-- NEXA HOTEL · H22 · registro de uso del ENLACE DE DEMOSTRACIÓN de Hotel (9-dic-2026, pedido de Carlos: saber qué pantallas vio el cliente, qué usó y cuánto tiempo).
-- Guarda SOLO el uso de la demostración (pantallas, acciones, segundos activos y tipo de equipo). Sin IP, sin datos de huéspedes, sin datos de ningún hotel real.
-- hot.demo_visitas: RLS activa SIN políticas y sin permisos para anon ni authenticated. Escribe solo la función hotel-demo (conexión del servidor) mediante hot.demo_registrar.
-- Lectura: api.hotel_demo_visitas(p_dias) solo para administradores de plataforma activos (el creador), igual que Gastos.
-- Aditiva e idempotente; no toca tablas ni políticas existentes, public ni FEL. Reversión: hotel/migraciones/H22_reversion.sql (conserva los datos).
create table if not exists hot.demo_visitas (
  id uuid primary key,
  enlace text not null check (enlace ~ '^[a-z0-9-]{1,40}$'),
  dispositivo text not null default 'pc' check (dispositivo in ('celular', 'tableta', 'pc')),
  inicio timestamptz not null default now(),
  ultimo timestamptz not null default now(),
  segundos integer not null default 0 check (segundos between 0 and 86400),
  pantallas jsonb not null default '{}'::jsonb check (jsonb_typeof(pantallas) = 'object' and length(pantallas::text) <= 8000),
  acciones jsonb not null default '{}'::jsonb check (jsonb_typeof(acciones) = 'object' and length(acciones::text) <= 8000),
  recorrido jsonb not null default '[]'::jsonb check (jsonb_typeof(recorrido) = 'array' and length(recorrido::text) <= 40000),
  eventos integer not null default 0 check (eventos >= 0)
);
alter table hot.demo_visitas enable row level security;
revoke all on hot.demo_visitas from public, anon, authenticated;
create index if not exists demo_visitas_inicio_idx on hot.demo_visitas (inicio desc);

-- Registra un lote de eventos de una visita. p_eventos = [{"t":"v"|"a","n":"nombre","m":minuto}] (v = pantalla vista, a = acción usada).
-- Topes: 60 eventos por lote, 400 pasos guardados en el recorrido, 3000 eventos por visita y 2000 visitas nuevas por día (evita abuso del enlace público).
-- Los segundos activos nunca superan el tiempo real transcurrido desde el inicio de la visita (+1 min).
create or replace function hot.demo_registrar(p_id uuid, p_enlace text, p_dispositivo text, p_segundos integer, p_eventos jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v hot.demo_visitas; e jsonb; t text; n text; m int; pa jsonb; ac jsonb; rc jsonb; k int := 0;
begin
  if p_id is null or coalesce(p_enlace, '') !~ '^[a-z0-9-]{1,40}$' or coalesce(p_dispositivo, '') not in ('celular', 'tableta', 'pc')
     or p_eventos is null or jsonb_typeof(p_eventos) <> 'array' or jsonb_array_length(p_eventos) > 60 then
    return jsonb_build_object('ok', false, 'error', 'datos');
  end if;
  select * into v from hot.demo_visitas where id = p_id for update;
  if not found then
    if (select count(*) from hot.demo_visitas where inicio > now() - interval '1 day') >= 2000 then return jsonb_build_object('ok', false, 'error', 'limite'); end if;
    insert into hot.demo_visitas (id, enlace, dispositivo) values (p_id, p_enlace, p_dispositivo) on conflict (id) do nothing;
    select * into v from hot.demo_visitas where id = p_id for update;
  end if;
  if v.eventos >= 3000 then return jsonb_build_object('ok', false, 'error', 'limite'); end if;
  pa := v.pantallas; ac := v.acciones; rc := v.recorrido;
  for e in select x from jsonb_array_elements(p_eventos) x loop
    if jsonb_typeof(e) <> 'object' then continue; end if;
    t := e ->> 't'; n := left(btrim(coalesce(e ->> 'n', '')), 60);
    if t not in ('v', 'a') or n = '' or n !~ '^[[:alnum:] _:·.,/()+-]+$' then continue; end if;
    m := least(greatest(coalesce(case when (e ->> 'm') ~ '^[0-9]{1,5}$' then (e ->> 'm')::int end, 0), 0), 1440);
    if t = 'v' then
      if not pa ? n and (select count(*) from jsonb_object_keys(pa)) >= 120 then continue; end if;
      pa := jsonb_set(pa, array[n], to_jsonb(coalesce((pa ->> n)::int, 0) + 1));
    else
      if not ac ? n and (select count(*) from jsonb_object_keys(ac)) >= 200 then continue; end if;
      ac := jsonb_set(ac, array[n], to_jsonb(coalesce((ac ->> n)::int, 0) + 1));
    end if;
    if jsonb_array_length(rc) < 400 then rc := rc || jsonb_build_array(jsonb_build_object('t', t, 'n', n, 'm', m)); end if;
    k := k + 1;
  end loop;
  update hot.demo_visitas set
    ultimo = now(),
    segundos = least(greatest(segundos, least(coalesce(p_segundos, 0), 86400)), (extract(epoch from now() - inicio))::int + 60, 86400),
    pantallas = case when length(pa::text) <= 8000 then pa else pantallas end,
    acciones = case when length(ac::text) <= 8000 then ac else acciones end,
    recorrido = case when length(rc::text) <= 40000 then rc else recorrido end,
    eventos = eventos + k
  where id = p_id;
  return jsonb_build_object('ok', true, 'eventos', k);
end $$;
revoke all on function hot.demo_registrar(uuid, text, text, integer, jsonb) from public, anon, authenticated;

-- Lista para el creador: visitas de los últimos p_dias días (máx. 90), más recientes primero, con su recorrido.
create or replace function api.hotel_demo_visitas(p_dias integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from core.plataforma_admins a where a.user_id = u and a.activo) then
    raise exception 'HOTEL_DEMO_SOLO_CREADOR' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'enlace', d.enlace, 'dispositivo', d.dispositivo, 'inicio', d.inicio, 'ultimo', d.ultimo, 'segundos', d.segundos,
      'pantallas', d.pantallas, 'acciones', d.acciones, 'recorrido', d.recorrido, 'eventos', d.eventos) order by d.inicio desc)
    from (select * from hot.demo_visitas where inicio > now() - make_interval(days => least(greatest(coalesce(p_dias, 30), 1), 90)) order by inicio desc limit 500) d), '[]'::jsonb);
end $$;
revoke all on function api.hotel_demo_visitas(integer) from public, anon;
grant execute on function api.hotel_demo_visitas(integer) to authenticated;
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
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'reservas') is distinct from (select count(*)::text from hot.reservas) then raise exception 'DESHECHO: cambió el número de reservas'; end if;
  if not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relname = 'demo_visitas' and c.relrowsecurity) then raise exception 'DESHECHO: hot.demo_visitas sin RLS'; end if;
  if has_table_privilege('anon', 'hot.demo_visitas', 'SELECT') or has_table_privilege('authenticated', 'hot.demo_visitas', 'SELECT') or has_table_privilege('authenticated', 'hot.demo_visitas', 'INSERT') then raise exception 'DESHECHO: hot.demo_visitas no debe ser accesible desde la Data API'; end if;
  if has_function_privilege('anon', 'hot.demo_registrar(uuid,text,text,integer,jsonb)', 'execute') or has_function_privilege('authenticated', 'hot.demo_registrar(uuid,text,text,integer,jsonb)', 'execute') then raise exception 'DESHECHO: demo_registrar no debe ser ejecutable desde la Data API'; end if;
  if has_function_privilege('anon', 'api.hotel_demo_visitas(integer)', 'execute') then raise exception 'DESHECHO: anon puede leer las visitas de la demo'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h22_demo_visitas',
  'visitas', (select count(*) from hot.demo_visitas),
  'reservas', (select count(*) from hot.reservas),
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
)) as core_verificar_fase0 from m) z)) as hotel_h22_demo_visitas;
