-- NEXA CORE · PRIVILEGIOS MÍNIMOS del esquema public (NEXA). GENERADO por core/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Retira privilegios sobrantes (TRUNCATE/REFERENCES/TRIGGER/MAINTAIN a authenticated; todo a anon) y ajusta la ejecución de 5 funciones; verifica con las personas REALES que lo que ve y puede hacer cada una NO cambia. Reversión exacta: select core.privilegios_minimos_revertir('h1');
-- Revisión 3 (29-nov: la verificación de funciones compara antes y después, sin exigir permisos que NEXA restringe a propósito). Una transacción; lock_timeout 5 s; si cualquier comprobación falla, todo se deshace. No toca RLS, políticas, datos ni funciones de NEXA.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', (select md5(string_agg(x, '|' order by x)) from (
    select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull as x from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%'
    union all select 'R:' || c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r') q);
do $g$ begin if to_regclass('core.parametros') is null then raise exception 'Detenido: CORE no está instalado (fase 0)'; end if; end $g$;
do $g2$ begin if to_regprocedure('core.privilegios_minimos_aplicar(text)') is null then raise exception 'Detenido: falta C14 (aplique antes core_panel_maestro)'; end if; end $g2$;
create temp table _vis (fase text, u uuid, t text, n int) on commit drop;
create temp table _dml (fase text, t text, p text) on commit drop;
create temp table _fn (fase text, f oid, au boolean, sv boolean, an boolean) on commit drop;
create function pg_temp.h_medir(p_fase text) returns void language plpgsql as $f$
declare pr record; t text; n int; sel uuid[]; tablas text[] := array['pa_docs', 'pa_profiles', 'pa_drafts', 'pa_push', 'pa_arqueos', 'pa_descargas', 'supervision_visitas', 'supervision_mensual', 'pa_ff_asignaciones'];
begin
  -- personas de muestra: todas para las tablas pequeñas; 2 por rol para pa_docs (la más pesada con RLS)
  for pr in select auth_id, role, row_number() over (partition by role order by auth_id) as k from public.pa_profiles order by auth_id loop
    execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', pr.auth_id, 'role', 'authenticated')::text, true); perform set_config('request.jwt.claim.sub', pr.auth_id::text, true);
    foreach t in array tablas loop
      continue when to_regclass('public.' || t) is null or (t = 'pa_docs' and pr.k > 2);
      execute 'set local role authenticated'; execute format('select count(*) from public.%I', t) into n; execute 'reset role';
      insert into _vis values (p_fase, pr.auth_id, t, n);
    end loop;
  end loop;
  execute 'reset role';
  insert into _fn select p_fase, p.oid, has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute'), has_function_privilege('anon', p.oid, 'execute') from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.prokind = 'f';
  insert into _dml select p_fase, c.relname, string_agg(p, ',' order by p) from pg_class c join pg_namespace ns on ns.oid = c.relnamespace,
    lateral (select x as p from unnest(array['select', 'insert', 'update', 'delete']) x where has_table_privilege('authenticated', c.oid, x)) q where ns.nspname = 'public' and c.relkind in ('r', 'p') group by c.relname;
end $f$;
select pg_temp.h_medir('antes');
-- ====== aplicar ======
select core.privilegios_minimos_aplicar('h1');
select pg_temp.h_medir('despues');
do $v2$ declare mal int; tot int;
begin
  select count(*) filter (where a.n is distinct from b.n), count(*) into mal, tot from _vis a join _vis b on a.u = b.u and a.t = b.t where a.fase = 'antes' and b.fase = 'despues';
  if tot = 0 or tot <> (select count(*) from _vis where fase = 'antes') or mal <> 0 then raise exception 'DESHECHO: las filas visibles por las personas reales cambiaron (% de % combinaciones)', mal, tot; end if;
  if (select count(*) from _dml a join _dml b on a.t = b.t where a.fase = 'antes' and b.fase = 'despues' and a.p is distinct from b.p) <> 0 or (select count(*) from _dml where fase = 'antes') <> (select count(*) from _dml where fase = 'despues') then raise exception 'DESHECHO: cambiaron los permisos de lectura/escritura de authenticated'; end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname = 'public' and c.relkind in ('r', 'p') and (a.grantee = (select oid from pg_roles where rolname = 'anon') or (a.grantee = (select oid from pg_roles where rolname = 'authenticated') and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')))) then raise exception 'DESHECHO: quedaron privilegios sobrantes'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')) then raise exception 'DESHECHO: anon aún ejecuta funciones de public'; end if;
  if (select count(*) from _fn where fase = 'antes') <> (select count(*) from _fn where fase = 'despues') or exists (select 1 from _fn x join _fn y on x.f = y.f and x.fase = 'antes' and y.fase = 'despues' where (x.au and not y.au) or (x.sv and not y.sv)) then raise exception 'DESHECHO: authenticated o service_role perdieron la ejecución de alguna función de public'; end if;
  if exists (select 1 from _fn x join _fn y on x.f = y.f and x.fase = 'antes' and y.fase = 'despues' where (not x.au and y.au and not exists (select 1 from core.respaldo_privilegios r where r.lote = 'h1' and r.tipo = 'funcion_agregada' and r.grantee = 'authenticated' and r.objeto = x.f::regprocedure::text)) or (not x.sv and y.sv and not exists (select 1 from core.respaldo_privilegios r where r.lote = 'h1' and r.tipo = 'funcion_agregada' and r.grantee = 'service_role' and r.objeto = x.f::regprocedure::text))) then raise exception 'DESHECHO: se ampliaron permisos de ejecución sin quedar respaldados'; end if;
  if (select valor from _g where clave = 'huella') is distinct from (select md5(string_agg(x, '|' order by x)) from (
    select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull as x from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%'
    union all select 'R:' || c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r') q) then raise exception 'DESHECHO: cambió algo más que permisos en el esquema public (RLS, políticas, columnas, funciones o disparadores)'; end if;
end $v2$;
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
drop function pg_temp.h_medir(text);
commit;
select jsonb_build_object('paso', 'core_privilegios_minimos', 'lote', 'h1', 'respaldo_de_privilegios', (select count(*) from core.respaldo_privilegios where lote = 'h1'),
  'anon_con_permisos_en_tablas', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname = 'public' and c.relkind in ('r', 'p') and a.grantee = (select oid from pg_roles where rolname = 'anon')),
  'authenticated_con_truncate', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname = 'public' and c.relkind in ('r', 'p') and a.grantee = (select oid from pg_roles where rolname = 'authenticated') and a.privilege_type = 'TRUNCATE')) as core_privilegios_minimos;
