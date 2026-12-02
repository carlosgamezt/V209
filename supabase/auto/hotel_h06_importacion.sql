-- NEXA HOTEL · H06 (alta de un hotel completo por el creador desde la plantilla de Excel: hot.importar_hotel). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Agrega solo una función (SECURITY DEFINER justificada en H06: exige plataforma maestro con aal2, módulo Hotel vigente, solo inserta estructura y queda auditada). No toca tablas, políticas, public ni FEL.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H06_reversion.sql (los hoteles importados se conservan).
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
  if to_regclass('hot.politicas') is null or to_regclass('hot.tarifas') is null or to_regprocedure('core.exigir_plataforma(boolean)') is null then raise exception 'Detenido: falta Hotel H00–H05 o NEXA CORE'; end if;
end $g$;
-- ====== H06_importacion ======
-- NEXA Hotel · H06 · alta de un hotel completo por el CREADOR de NEXA (administrador maestro de la plataforma, con segundo factor) desde la plantilla de Excel.
-- Crea en una sola operación: hotel, política, módulos, tipos, habitaciones, tarifas y temporadas de una empresa con Hotel activo. Si algo no cuadra, no queda nada.
-- Con p_guardar = false solo PRUEBA (valida todo contra las reglas reales y deshace): así el panel muestra el resumen antes de guardar.
-- SECURITY DEFINER justificado: el creador no es miembro de la empresa del cliente (RLS de hot no le da acceso, a propósito). La función exige plataforma maestro + aal2 (core.exigir_plataforma(true)),
-- módulo Hotel vigente, solo INSERTA estructura (no lee ni toca huéspedes, reservas ni caja), no sobrescribe un hotel existente y queda auditada. Aditivo e idempotente.
create or replace function hot.importar_hotel(p_empresa uuid, p_datos jsonb, p_guardar boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; h jsonb; nm text; hid bigint; x jsonb; i int; k text; v numeric; mid bigint; tid bigint; donde text := 'hoja Hotel';
  mods jsonb := '{}'::jsonb; tips jsonb := '{}'::jsonb; r jsonb; nt int := 0;
begin
  u := core.exigir_plataforma(true);
  if p_empresa is null or not core.modulo_vigente(p_empresa, 'hotel') then raise exception 'HOTEL_IMPORTAR: la empresa no tiene el módulo Hotel activo' using errcode = '22023'; end if;
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then raise exception 'HOTEL_IMPORTAR: el archivo no tiene el formato de la plantilla' using errcode = '22023'; end if;
  foreach k in array array['modulos', 'tipos', 'habitaciones', 'tarifas', 'temporadas'] loop
    if p_datos ? k and jsonb_typeof(p_datos -> k) <> 'array' then raise exception 'HOTEL_IMPORTAR: la hoja % no tiene el formato de la plantilla', k using errcode = '22023'; end if;
  end loop;
  if jsonb_array_length(coalesce(p_datos -> 'modulos', '[]')) > 200 or jsonb_array_length(coalesce(p_datos -> 'tipos', '[]')) > 200 or jsonb_array_length(coalesce(p_datos -> 'habitaciones', '[]')) > 5000
     or jsonb_array_length(coalesce(p_datos -> 'tarifas', '[]')) > 200 or jsonb_array_length(coalesce(p_datos -> 'temporadas', '[]')) > 500 then
    raise exception 'HOTEL_IMPORTAR: demasiadas filas (máximo 200 módulos, 200 tipos, 5000 habitaciones y 500 temporadas)' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_datos -> 'habitaciones', '[]')) = 0 then raise exception 'HOTEL_IMPORTAR: la hoja Habitaciones está vacía' using errcode = '22023'; end if;
  h := coalesce(p_datos -> 'hotel', '{}'::jsonb); nm := btrim(coalesce(h ->> 'nombre', ''));
  if nm = '' then raise exception 'HOTEL_IMPORTAR: falta el nombre del hotel (hoja Hotel)' using errcode = '22023'; end if;
  if exists (select 1 from hot.hoteles where empresa_id = p_empresa and lower(btrim(nombre)) = lower(nm)) then
    raise exception 'HOTEL_IMPORTAR: ya existe el hotel «%» en esta empresa; la importación no mezcla ni sobrescribe', nm using errcode = '22023';
  end if;
  begin
    insert into hot.hoteles (empresa_id, nombre, direccion) values (p_empresa, nm, nullif(btrim(coalesce(h ->> 'direccion', '')), '')) returning id into hid;
    insert into hot.politicas (empresa_id, hotel_id, hora_checkin, hora_checkout, iva, turismo, anticipo_pct, finde_pct, larga_noches, larga_pct, cancel_horas, texto_cancelacion, zona)
    values (p_empresa, hid, coalesce(nullif(h ->> 'checkin', '')::time, '15:00'), coalesce(nullif(h ->> 'checkout', '')::time, '12:00'),
      coalesce(nullif(h ->> 'iva', '')::numeric, 12), coalesce(nullif(h ->> 'turismo', '')::numeric, 10), coalesce(nullif(h ->> 'anticipo', '')::numeric, 30),
      coalesce(nullif(h ->> 'finde', '')::numeric, 0), coalesce(nullif(h ->> 'larga_noches', '')::int, 7), coalesce(nullif(h ->> 'larga_pct', '')::numeric, 0),
      coalesce(nullif(h ->> 'cancel_horas', '')::int, 48), nullif(btrim(coalesce(h ->> 'texto_cancelacion', '')), ''), coalesce(nullif(btrim(coalesce(h ->> 'zona', '')), ''), 'America/Guatemala'));
    for i in 0 .. jsonb_array_length(coalesce(p_datos -> 'modulos', '[]')) - 1 loop
      x := p_datos -> 'modulos' -> i; donde := format('hoja Módulos, fila %s', i + 2);
      if mods ? lower(btrim(coalesce(x ->> 'nombre', ''))) then raise exception 'módulo repetido «%»', x ->> 'nombre'; end if;
      insert into hot.modulos (empresa_id, hotel_id, nombre, niveles, orden) values (p_empresa, hid, btrim(x ->> 'nombre'), coalesce(nullif(x ->> 'niveles', '')::int, 1), i) returning id into mid;
      mods := mods || jsonb_build_object(lower(btrim(x ->> 'nombre')), mid);
    end loop;
    for i in 0 .. jsonb_array_length(coalesce(p_datos -> 'tipos', '[]')) - 1 loop
      x := p_datos -> 'tipos' -> i; donde := format('hoja Tipos, fila %s', i + 2);
      if tips ? lower(btrim(coalesce(x ->> 'codigo', ''))) then raise exception 'código de tipo repetido «%»', x ->> 'codigo'; end if;
      insert into hot.tipos_habitacion (empresa_id, hotel_id, codigo, nombre, capacidad, precio_base)
      values (p_empresa, hid, lower(btrim(x ->> 'codigo')), btrim(x ->> 'nombre'), coalesce(nullif(x ->> 'capacidad', '')::int, 2), coalesce(nullif(x ->> 'precio', '')::numeric, 0)) returning id into tid;
      tips := tips || jsonb_build_object(lower(btrim(x ->> 'codigo')), jsonb_build_object('id', tid, 'cap', coalesce(nullif(x ->> 'capacidad', '')::int, 2)));
    end loop;
    for i in 0 .. jsonb_array_length(p_datos -> 'habitaciones') - 1 loop
      x := p_datos -> 'habitaciones' -> i; donde := format('hoja Habitaciones, fila %s', i + 2);
      if not mods ? lower(btrim(coalesce(x ->> 'modulo', ''))) then raise exception 'el módulo «%» no está en la hoja Módulos', coalesce(x ->> 'modulo', ''); end if;
      if not tips ? lower(btrim(coalesce(x ->> 'tipo', ''))) then raise exception 'el tipo «%» no está en la hoja Tipos', coalesce(x ->> 'tipo', ''); end if;
      insert into hot.habitaciones (empresa_id, hotel_id, modulo_id, nivel, tipo_id, tipo, capacidad, codigo, notas)
      values (p_empresa, hid, (mods ->> lower(btrim(x ->> 'modulo')))::bigint, coalesce(nullif(x ->> 'nivel', '')::int, 1), (tips -> lower(btrim(x ->> 'tipo')) ->> 'id')::bigint,
        lower(btrim(x ->> 'tipo')), (tips -> lower(btrim(x ->> 'tipo')) ->> 'cap')::int, btrim(x ->> 'codigo'), nullif(btrim(coalesce(x ->> 'notas', '')), ''));
    end loop;
    for i in 0 .. jsonb_array_length(coalesce(p_datos -> 'tarifas', '[]')) - 1 loop
      x := p_datos -> 'tarifas' -> i; donde := format('hoja Tarifas, fila %s', i + 2);
      if not tips ? lower(btrim(coalesce(x ->> 'tipo', ''))) then raise exception 'el tipo «%» no está en la hoja Tipos', coalesce(x ->> 'tipo', ''); end if;
      foreach k in array array['baja', 'alta', 'feriado'] loop
        v := nullif(x ->> k, '')::numeric;
        if v is not null then
          insert into hot.tarifas (empresa_id, hotel_id, tipo_id, temporada, precio) values (p_empresa, hid, (tips -> lower(btrim(x ->> 'tipo')) ->> 'id')::bigint, k, v); nt := nt + 1;
        end if;
      end loop;
    end loop;
    for i in 0 .. jsonb_array_length(coalesce(p_datos -> 'temporadas', '[]')) - 1 loop
      x := p_datos -> 'temporadas' -> i; donde := format('hoja Temporadas, fila %s', i + 2);
      insert into hot.temporadas (empresa_id, hotel_id, nombre, tipo, desde, hasta) values (p_empresa, hid, btrim(x ->> 'nombre'), lower(btrim(x ->> 'tipo')), (x ->> 'desde')::date, (x ->> 'hasta')::date);
    end loop;
    r := jsonb_build_object('hotel', nm, 'modulos', (select count(*) from hot.modulos where hotel_id = hid), 'tipos', (select count(*) from hot.tipos_habitacion where hotel_id = hid),
      'habitaciones', (select count(*) from hot.habitaciones where hotel_id = hid), 'tarifas', nt, 'temporadas', (select count(*) from hot.temporadas where hotel_id = hid));
    if not p_guardar then raise exception 'HOTEL_IMPORTAR_PRUEBA'; end if;
  exception when others then
    if sqlerrm = 'HOTEL_IMPORTAR_PRUEBA' then return r || jsonb_build_object('ok', true, 'guardado', false); end if;
    raise exception 'HOTEL_IMPORTAR: % (%)', case
      when sqlstate = '23505' then 'código o nombre repetido'
      when sqlstate = '23P01' then 'temporadas que se traslapan'
      when sqlstate in ('22P02', '22007', '22008', '22003') then 'valor no válido: ' || sqlerrm
      when sqlstate = '23514' and sqlerrm !~ '^HOTEL_' then 'valor fuera de rango'
      else regexp_replace(sqlerrm, '^HOTEL_[A-Z_]+: ', '') end, donde using errcode = '22023';
  end;
  perform core.auditar(p_empresa, 'hotel_importado', 'hotel', hid::text, null, r, 'plataforma');
  return r || jsonb_build_object('ok', true, 'guardado', true, 'hotel_id', hid);
end $$;
revoke all on function hot.importar_hotel(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function hot.importar_hotel(uuid, jsonb, boolean) to authenticated;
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
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname not in ('huespedes_nombres', 'importar_hotel');
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if not has_function_privilege('authenticated', 'hot.importar_hotel(uuid,jsonb,boolean)', 'execute') then raise exception 'DESHECHO: authenticated no puede ejecutar hot.importar_hotel'; end if;
end $hv$;
-- ====== prueba con una persona REAL que no es creadora (se deshace siempre): la importación la rechaza ======
create function pg_temp.g_como(p_user uuid, p_ses uuid, p_rol text default 'authenticated') returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_ses, 'aal', 'aal2', 'role', p_rol)::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  execute format('set local role %I', p_rol);
end $f$;
do $s$
declare u1 uuid; s1 uuid := gen_random_uuid(); e1 uuid;
begin
  select p.auth_id into u1 from public.pa_profiles p join core.perfiles c on c.user_id = p.auth_id and c.activo where not exists (select 1 from core.plataforma_admins a where a.user_id = p.auth_id and a.activo) order by p.auth_id limit 1;
  select empresa_id into e1 from core.empresa_modulos where modulo = 'hotel' limit 1;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', s1, u1, 'aal2');
    perform pg_temp.g_como(u1, s1);
    begin perform hot.importar_hotel(e1, '{}'::jsonb, false); execute 'reset role'; raise exception 'CORE_HUMO_MAL: una persona normal usó la importación';
    exception when others then execute 'reset role'; if sqlerrm like 'CORE_HUMO_MAL%' then raise; end if; if sqlerrm not like 'CORE_PLATAFORMA_REQUERIDA%' then raise exception 'CORE_HUMO_MAL: %', sqlerrm; end if; end;
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then raise exception 'DESHECHO: la prueba con sesión real falló: %', sqlerrm; end if;
  end;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'hotel_h06_importacion', 'funcion', to_regprocedure('hot.importar_hotel(uuid,jsonb,boolean)') is not null,
  'anon_ejecuta', has_function_privilege('anon', 'hot.importar_hotel(uuid,jsonb,boolean)', 'execute'),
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
)) as core_verificar_fase0 from m) z)) as hotel_h06_importacion;
