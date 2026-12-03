-- NEXA HOTEL · H13 (el PIN fijo del creador también desbloquea «quitar hotel» escrito en la sesión del cliente). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Redefine hot.hotel_quitar y agrega hot.pin_creador_presencial (sin permiso para authenticated). No toca datos, tablas, políticas, public ni FEL. Decisión de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H13_reversion.sql.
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
do $g$ begin
  if to_regprocedure('hot.pin_creador_ok(text)') is null or to_regclass('hot.pin_creador') is null then raise exception 'Detenido: falta Hotel H12'; end if;
end $g$;
-- ====== H13_pin_creador_presencial ======
-- NEXA HOTEL · H13: PIN de 4 dígitos (creador y temporales; decisión de Carlos 2026-12-03) con bloqueo progresivo (5 fallos: 15 min por cada fallo; 15 fallos sin acertar: 24 h).
-- Además, el PIN fijo del creador también desbloquea «quitar hotel» cuando lo escribe en la sesión de un cliente (propietario/administrador).
-- Decisión de Carlos 2026-12-03 («mi pin al ser ingresado debe de desbloquear la eliminación; este pin solo yo lo uso»).
-- hot.pin_creador_presencial(pin): compara con el PIN de los creadores activos (maestro); un fallo cuenta contra ese PIN (5 fallos lo bloquean 15 min, igual que H12).
-- hot.hotel_quitar: sigue exigiendo «habitaciones.gestionar» en la empresa del hotel; acepta el PIN de un solo uso vigente o el PIN fijo del creador.
-- Aditivo e idempotente. Reversión: hotel/migraciones/H13_reversion.sql (vuelve al hotel_quitar de H12).
create or replace function hot.pin_creador_ok(p_pin text) returns boolean language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from hot.pin_creador where user_id = auth.uid() for update;
  if r.user_id is null then raise exception 'HOTEL_PIN: primero configura tu PIN de creador' using errcode = '42501'; end if;
  if r.bloqueado_hasta is not null and r.bloqueado_hasta > now() then raise exception 'HOTEL_PIN: PIN de creador bloqueado por intentos fallidos; intenta más tarde' using errcode = '42501'; end if;
  if coalesce(p_pin, '') ~ '^[0-9]{4,8}$' and encode(sha256(convert_to(r.sal || p_pin, 'UTF8')), 'hex') = r.huella then
    update hot.pin_creador set intentos = 0, bloqueado_hasta = null where user_id = r.user_id; return true;
  end if;
  update hot.pin_creador set intentos = intentos + 1, bloqueado_hasta = case when intentos + 1 >= 15 then now() + interval '24 hours' when intentos + 1 >= 5 then now() + interval '15 minutes' end where user_id = r.user_id;
  return false;
end $$;
create or replace function hot.pin_creador_fijar(p_nuevo text, p_actual text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s text := replace(gen_random_uuid()::text, '-', '');
begin
  if not hot.es_creador() then raise exception 'HOTEL_PIN: solo el creador tiene PIN de creador' using errcode = '42501'; end if;
  if coalesce(p_nuevo, '') !~ '^[0-9]{4}$' then raise exception 'HOTEL_PIN: el PIN debe tener 4 dígitos' using errcode = '22023'; end if;
  if p_nuevo ~ '^(.)\1+$' or position(p_nuevo in '0123456789012345678909876543210') > 0 then raise exception 'HOTEL_PIN: elige un PIN menos obvio (sin repetidos ni consecutivos)' using errcode = '22023'; end if;
  if exists (select 1 from hot.pin_creador where user_id = auth.uid()) and not hot.pin_creador_ok(p_actual) then
    return jsonb_build_object('ok', false, 'error', 'El PIN actual no es correcto');
  end if;
  insert into hot.pin_creador (user_id, sal, huella) values (auth.uid(), s, encode(sha256(convert_to(s || p_nuevo, 'UTF8')), 'hex'))
    on conflict (user_id) do update set sal = excluded.sal, huella = excluded.huella, intentos = 0, bloqueado_hasta = null, actualizado_en = now();
  return jsonb_build_object('ok', true);
end $$;
create or replace function hot.pin_quitar_generar(p_hotel bigint, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e uuid; pin text; s text; v timestamptz := now() + interval '30 minutes';
begin
  if not hot.es_creador() then raise exception 'HOTEL_PIN: solo el creador genera el PIN para quitar hoteles' using errcode = '42501'; end if;
  select empresa_id into e from hot.hoteles where id = p_hotel and activo;
  if e is null then raise exception 'HOTEL_PIN: el hotel no existe o ya está quitado' using errcode = 'P0002'; end if;
  if not hot.pin_creador_ok(p_pin) then return jsonb_build_object('ok', false, 'error', 'PIN de creador incorrecto'); end if;
  update hot.pines_quitar set vence_en = now() where hotel_id = p_hotel and usado_en is null and vence_en > now();
  pin := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 10000)::text, 4, '0');
  s := replace(gen_random_uuid()::text, '-', '');
  insert into hot.pines_quitar (empresa_id, hotel_id, sal, huella, creado_por, vence_en) values (e, p_hotel, s, encode(sha256(convert_to(s || pin, 'UTF8')), 'hex'), auth.uid(), v);
  return jsonb_build_object('ok', true, 'pin', pin, 'vence_en', v);
end $$;
create or replace function hot.pin_creador_presencial(p_pin text) returns boolean language plpgsql security definer set search_path = '' as $$
declare r record; ok boolean := false;
begin
  if coalesce(p_pin, '') !~ '^[0-9]{4,8}$' then return false; end if;
  for r in select p.* from hot.pin_creador p join core.plataforma_admins a on a.user_id = p.user_id and a.activo and a.nivel = 'maestro'
           where p.bloqueado_hasta is null or p.bloqueado_hasta <= now() for update of p loop
    if encode(sha256(convert_to(r.sal || p_pin, 'UTF8')), 'hex') = r.huella then
      update hot.pin_creador set intentos = 0, bloqueado_hasta = null where user_id = r.user_id; ok := true;
    end if;
  end loop;
  if not ok then
    update hot.pin_creador p set intentos = p.intentos + 1, bloqueado_hasta = case when p.intentos + 1 >= 15 then now() + interval '24 hours' when p.intentos + 1 >= 5 then now() + interval '15 minutes' end
      where (p.bloqueado_hasta is null or p.bloqueado_hasta <= now()) and exists (select 1 from core.plataforma_admins a where a.user_id = p.user_id and a.activo and a.nivel = 'maestro');
  end if;
  return ok;
end $$;
revoke all on function hot.pin_creador_presencial(text) from public, anon, authenticated;

create or replace function hot.hotel_quitar(p_hotel bigint, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e uuid; r record;
begin
  select empresa_id into e from hot.hoteles where id = p_hotel and activo;
  if e is null then raise exception 'HOTEL_PIN: el hotel no existe o ya está quitado' using errcode = 'P0002'; end if;
  if hot.es_creador() then
    if not hot.pin_creador_ok(p_pin) then return jsonb_build_object('ok', false, 'error', 'PIN de creador incorrecto'); end if;
    update hot.hoteles set activo = false where id = p_hotel;
    return jsonb_build_object('ok', true, 'con', 'pin_creador');
  end if;
  if not core_rls.puede(e, 'hotel', 'habitaciones.gestionar') then raise exception 'HOTEL_SIN_PERMISO: no administras este hotel' using errcode = '42501'; end if;
  select * into r from hot.pines_quitar where hotel_id = p_hotel and usado_en is null and vence_en > now() and intentos < 5 order by id desc limit 1 for update;
  if r.id is not null and coalesce(p_pin, '') ~ '^[0-9]{4,6}$' and encode(sha256(convert_to(r.sal || p_pin, 'UTF8')), 'hex') = r.huella then
    update hot.pines_quitar set usado_en = now(), usado_por = auth.uid() where id = r.id;
    update hot.hoteles set activo = false where id = p_hotel;
    return jsonb_build_object('ok', true, 'con', 'pin_un_uso');
  end if;
  if hot.pin_creador_presencial(p_pin) then
    update hot.hoteles set activo = false where id = p_hotel;
    return jsonb_build_object('ok', true, 'con', 'pin_creador_presencial');
  end if;
  if r.id is not null then update hot.pines_quitar set intentos = intentos + 1 where id = r.id; end if;
  return jsonb_build_object('ok', false, 'error', 'PIN incorrecto', 'intentos_restantes', case when r.id is null then null else greatest(0, 4 - r.intentos) end);
end $$;
revoke all on function hot.hotel_quitar(bigint, text) from public, anon;
grant execute on function hot.hotel_quitar(bigint, text) to authenticated;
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
do $hv$ begin
  if has_function_privilege('authenticated', 'hot.pin_creador_presencial(text)', 'execute') or has_function_privilege('anon', 'hot.hotel_quitar(bigint,text)', 'execute') then raise exception 'DESHECHO: permisos de funciones del PIN demasiado amplios'; end if;
  if not has_function_privilege('authenticated', 'hot.hotel_quitar(bigint,text)', 'execute') then raise exception 'DESHECHO: authenticated no puede quitar hoteles con PIN'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h13_pin_creador_presencial',
  'pin_presencial', to_regprocedure('hot.pin_creador_presencial(text)') is not null,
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
)) as core_verificar_fase0 from m) z)) as hotel_h13_pin_creador_presencial;
