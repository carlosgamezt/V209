-- NEXA CORE · LÍMITES DE USO POR PLAN Y EXCEPCIÓN POR EMPRESA (C20): primer caso NEXA FEL, documentos certificados al mes. GENERADO por core/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Agrega core.limites_catalogo y core.empresa_limites (RLS, sin permisos para authenticated/anon), funciones del panel api.pla_* y redefine con la MISMA firma core_sys.empresa_contexto y api.pla_plan_definir; no toca el esquema public, pa_profiles ni políticas. Reversión: core/supabase/migraciones/reversion_C20.sql.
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
do $g2$ begin if to_regprocedure('core_sys.empresa_contexto(text,uuid)') is null or to_regprocedure('api.pla_plan_definir(jsonb)') is null or to_regclass('core.evento_tipos') is null then raise exception 'Detenido: falta la API de CORE (C06/C13)'; end if; end $g2$;
-- ====== C20 ======
-- NEXA CORE · C20 · límites de uso por plan y excepción por empresa (primer caso: NEXA FEL, documentos certificados al mes, todos los tipos de la SAT).
-- Decisión de Carlos (2 y 3 de diciembre de 2026): el límite se define en CORE y el módulo lo obedece. Cuenta solo lo certificado, por mes calendario (hora de Guatemala); el módulo avisa al 80 % y bloquea al 100 %.
-- Aditivo e idempotente: dos tablas nuevas en core (RLS activa, sin permisos para authenticated/anon), funciones nuevas y tres redefiniciones con la MISMA firma:
--   core_sys.empresa_contexto  → devuelve además «limites» (campo adicional; quien no lo lea no cambia);
--   api.pla_plan_definir       → corrección: guardar un plan sin mandar «limites» de un módulo ya no los borra;
-- No toca el esquema public, pa_profiles, políticas existentes ni datos. Reversión: reversion_C20.sql (respalda las excepciones y conserva los límites de los planes).

create table if not exists core.limites_catalogo (
  modulo text not null check (modulo ~ '^[a-z][a-z0-9_]{1,29}$'),
  clave text not null check (clave ~ '^[a-z][a-z0-9_]{2,40}$'),
  descripcion text not null, periodo text not null default 'mes' check (periodo in ('mes', 'total')),
  maximo bigint not null check (maximo > 0), primary key (modulo, clave)
);
create table if not exists core.empresa_limites (
  empresa_id uuid not null references core.empresas (id) on delete cascade, modulo text not null,
  limites jsonb not null default '{}'::jsonb check (jsonb_typeof(limites) = 'object'),
  motivo text not null check (length(btrim(motivo)) between 5 and 300),
  definido_por uuid references auth.users (id), definido_en timestamptz not null default now(),
  primary key (empresa_id, modulo)
);
alter table core.limites_catalogo enable row level security;
alter table core.empresa_limites enable row level security;
revoke all on core.limites_catalogo, core.empresa_limites from public, anon, authenticated;

insert into core.limites_catalogo (modulo, clave, descripcion, periodo, maximo)
values ('fel', 'certificaciones_mes', 'Documentos certificados al mes, de cualquier tipo de la SAT (factura, factura cambiaria, pequeño contribuyente, recibo, notas…); mes calendario en hora de Guatemala. Rechazos y anulaciones no cuentan.', 'mes', 100000000)
on conflict (modulo, clave) do update set descripcion = excluded.descripcion, periodo = excluded.periodo, maximo = excluded.maximo;
insert into core.evento_tipos (tipo, descripcion) values ('limites_cambiados', 'Cambiaron los límites de uso de un módulo para la empresa (plan, excepción o suscripción)')
on conflict (tipo) do nothing;

-- Valida un objeto de límites contra el catálogo: claves conocidas, enteros 0…máximo. p_nulos = se admite null (solo en excepciones: «sin límite»).
create or replace function core.limites_validar(p_modulo text, p_limites jsonb, p_nulos boolean) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare k text; v jsonb; mx bigint; n numeric;
begin
  if p_limites is null or jsonb_typeof(p_limites) <> 'object' then raise exception 'CORE_LIMITES_INVALIDOS: se espera un objeto' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_limites) loop
    select c.maximo into mx from core.limites_catalogo c where c.modulo = p_modulo and c.clave = k;
    if mx is null then raise exception 'CORE_LIMITE_DESCONOCIDO: % no es un límite de %', k, p_modulo using errcode = '22023'; end if;
    if jsonb_typeof(v) = 'null' then
      if not p_nulos then raise exception 'CORE_LIMITES_INVALIDOS: % sin valor (en el plan, deja la clave fuera)', k using errcode = '22023'; end if;
      continue;
    end if;
    if jsonb_typeof(v) <> 'number' then raise exception 'CORE_LIMITES_INVALIDOS: % debe ser un número entero', k using errcode = '22023'; end if;
    n := (v #>> '{}')::numeric;
    if n <> trunc(n) or n < 0 or n > mx then raise exception 'CORE_LIMITES_INVALIDOS: % debe ser un entero de 0 a %', k, mx using errcode = '22023'; end if;
  end loop;
  return p_limites;
end $$;

-- Límites vigentes de una empresa para un módulo: los del plan de su suscripción vigente, con la excepción de la empresa encima (gana la excepción; null = sin límite).
create or replace function core.limites_vigentes(p_empresa uuid, p_modulo text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select pm.limites from core.suscripciones s join core.plan_modulos pm on pm.plan_codigo = s.plan_codigo and pm.modulo = p_modulo
                   where s.empresa_id = p_empresa and s.estado in ('prueba', 'activa') order by s.inicia_en desc limit 1), '{}'::jsonb)
         || coalesce((select el.limites from core.empresa_limites el where el.empresa_id = p_empresa and el.modulo = p_modulo), '{}'::jsonb)
$$;

-- Aviso al módulo (cola de eventos) con los valores nuevos.
create or replace function core.limites_avisar(p_empresa uuid, p_modulo text, p_origen text) returns void language sql security definer set search_path = '' as $$
  select core.evento('limites_cambiados', p_empresa, p_modulo, jsonb_build_object('modulo', p_modulo, 'origen', p_origen, 'limites', core.limites_vigentes(p_empresa, p_modulo)))
$$;

-- Plataforma maestro con sesión de dos pasos (aal2), siempre (no depende del parámetro general de MFA).
create or replace function core.exigir_maestro_aal2() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid; c record;
begin
  u := core.exigir_plataforma(true);
  select * into c from core.ctx();
  if not c.o_aal2 then raise exception 'CORE_MFA_REQUERIDA' using errcode = '42501'; end if;
  return u;
end $$;

-- ====== lecturas del panel (plataforma: maestro o soporte) ======
create or replace function api.pla_limites_resumen() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return jsonb_build_object(
    'catalogo', coalesce((select jsonb_agg(jsonb_build_object('modulo', c.modulo, 'clave', c.clave, 'descripcion', c.descripcion, 'periodo', c.periodo, 'maximo', c.maximo) order by c.modulo, c.clave) from core.limites_catalogo c), '[]'::jsonb),
    'planes', coalesce((select jsonb_agg(jsonb_build_object('plan', pm.plan_codigo, 'modulo', pm.modulo, 'limites', pm.limites) order by pm.plan_codigo, pm.modulo)
                        from core.plan_modulos pm where exists (select 1 from core.limites_catalogo c where c.modulo = pm.modulo)), '[]'::jsonb),
    'excepciones', coalesce((select jsonb_agg(jsonb_build_object('empresa_id', el.empresa_id, 'empresa', e.nombre_comercial, 'modulo', el.modulo, 'limites', el.limites, 'motivo', el.motivo, 'definido_en', el.definido_en) order by el.definido_en desc)
                             from core.empresa_limites el join core.empresas e on e.id = el.empresa_id), '[]'::jsonb));
end $$;
create or replace function api.pla_empresa_limites(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(jsonb_build_object('modulo', m.modulo, 'vigentes', core.limites_vigentes(p_empresa, m.modulo),
      'plan', coalesce((select pm.limites from core.suscripciones s join core.plan_modulos pm on pm.plan_codigo = s.plan_codigo and pm.modulo = m.modulo
                        where s.empresa_id = p_empresa and s.estado in ('prueba', 'activa') order by s.inicia_en desc limit 1), '{}'::jsonb),
      'excepcion', (select jsonb_build_object('limites', el.limites, 'motivo', el.motivo, 'definido_en', el.definido_en) from core.empresa_limites el where el.empresa_id = p_empresa and el.modulo = m.modulo)) order by m.modulo)
    from (select distinct c.modulo from core.limites_catalogo c) m), '[]'::jsonb);
end $$;

-- ====== escrituras (maestro + aal2), auditadas con antes/después ======
-- Límites de un módulo en un plan. {} quita todos. Avisa a cada empresa con ese plan vigente.
create or replace function api.pla_plan_limites_definir(p_plan text, p_modulo text, p_limites jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare antes jsonb; e uuid;
begin
  perform core.exigir_maestro_aal2();
  perform core.limites_validar(p_modulo, p_limites, false);
  select pm.limites into antes from core.plan_modulos pm where pm.plan_codigo = p_plan and pm.modulo = p_modulo for update;
  if not found then raise exception 'CORE_PLAN_SIN_MODULO: el plan % no incluye %', p_plan, p_modulo using errcode = '22023'; end if;
  update core.plan_modulos set limites = (limites - array(select c.clave from core.limites_catalogo c where c.modulo = p_modulo)) || p_limites where plan_codigo = p_plan and modulo = p_modulo;
  perform core.auditar(null, 'plan_limites_definidos', 'plan', p_plan, jsonb_build_object('modulo', p_modulo, 'limites', antes), jsonb_build_object('modulo', p_modulo, 'limites', p_limites));
  for e in select s.empresa_id from core.suscripciones s where s.plan_codigo = p_plan and s.estado in ('prueba', 'activa')
            and not exists (select 1 from core.empresa_limites el where el.empresa_id = s.empresa_id and el.modulo = p_modulo and el.limites ?& array(select jsonb_object_keys(p_limites))) loop
    perform core.limites_avisar(e, p_modulo, 'plan');
  end loop;
end $$;
-- Excepción de una empresa. {} la quita (vuelve a regir el plan). null en una clave = sin límite. Motivo obligatorio para crearla o cambiarla.
create or replace function api.pla_empresa_limites_definir(p_empresa uuid, p_modulo text, p_limites jsonb, p_motivo text default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid; antes record;
begin
  u := core.exigir_maestro_aal2();
  if not exists (select 1 from core.empresas where id = p_empresa) then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  if not exists (select 1 from core.limites_catalogo c where c.modulo = p_modulo) then raise exception 'CORE_LIMITE_DESCONOCIDO: % no tiene límites', p_modulo using errcode = '22023'; end if;
  perform core.limites_validar(p_modulo, p_limites, true);
  select el.limites, el.motivo into antes from core.empresa_limites el where el.empresa_id = p_empresa and el.modulo = p_modulo for update;
  if p_limites = '{}'::jsonb then
    delete from core.empresa_limites where empresa_id = p_empresa and modulo = p_modulo;
  else
    if p_motivo is null or length(btrim(p_motivo)) < 5 then raise exception 'CORE_MOTIVO_REQUERIDO: escribe el motivo de la excepción (5 caracteres o más)' using errcode = '22023'; end if;
    insert into core.empresa_limites (empresa_id, modulo, limites, motivo, definido_por) values (p_empresa, p_modulo, p_limites, btrim(left(p_motivo, 300)), u)
    on conflict (empresa_id, modulo) do update set limites = excluded.limites, motivo = excluded.motivo, definido_por = excluded.definido_por, definido_en = now();
  end if;
  perform core.auditar(p_empresa, case when p_limites = '{}'::jsonb then 'empresa_limites_quitados' else 'empresa_limites_definidos' end, 'empresa_limites', p_modulo,
    case when antes.limites is null then null else jsonb_build_object('limites', antes.limites, 'motivo', antes.motivo) end,
    case when p_limites = '{}'::jsonb then null else jsonb_build_object('limites', p_limites, 'motivo', btrim(p_motivo)) end);
  perform core.limites_avisar(p_empresa, p_modulo, 'excepcion');
end $$;

-- ====== redefiniciones con la misma firma ======
create or replace function core_sys.empresa_contexto(p_modulo text, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_modulo(p_modulo);
  return (select jsonb_build_object('empresa', jsonb_build_object('id', e.id, 'nombre_comercial', e.nombre_comercial, 'razon_social', e.razon_social, 'nit', e.nit, 'pais', e.pais, 'moneda', e.moneda, 'zona_horaria', e.zona_horaria, 'estado', e.estado),
      'modulo', jsonb_build_object('estado', em.estado, 'vigente', core.modulo_vigente(e.id, p_modulo), 'config', em.config),
      'configuracion', coalesce((select jsonb_object_agg(c.clave, c.valor) from core.configuracion c where c.empresa_id = e.id and c.modulo = p_modulo and c.ambito = 'modulo'), '{}'::jsonb),
      'limites', core.limites_vigentes(e.id, p_modulo))
    from core.empresas e join core.empresa_modulos em on em.empresa_id = e.id and em.modulo = p_modulo where e.id = p_empresa);
end $$;
create or replace function api.pla_plan_definir(p_plan jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare cod text := p_plan ->> 'codigo'; x jsonb; previos jsonb;
begin
  perform core.exigir_plataforma(true);
  insert into core.planes (codigo, nombre, descripcion, periodo, precio_centavos, moneda, limites, activo)
  values (cod, coalesce(p_plan ->> 'nombre', cod), p_plan ->> 'descripcion', coalesce(p_plan ->> 'periodo', 'mensual'), (p_plan ->> 'precio_centavos')::int, coalesce(p_plan ->> 'moneda', 'GTQ'), coalesce(p_plan -> 'limites', '{}'::jsonb), coalesce((p_plan ->> 'activo')::boolean, true))
  on conflict (codigo) do update set nombre = excluded.nombre, descripcion = excluded.descripcion, periodo = excluded.periodo, precio_centavos = excluded.precio_centavos, moneda = excluded.moneda, limites = excluded.limites, activo = excluded.activo;
  -- C20: los límites de un módulo que sigue en el plan se conservan si no se mandan (el panel guarda el plan sin ellos); si se mandan, se validan contra el catálogo
  select coalesce(jsonb_object_agg(pm.modulo, pm.limites), '{}'::jsonb) into previos from core.plan_modulos pm where pm.plan_codigo = cod;
  delete from core.plan_modulos where plan_codigo = cod;
  for x in select * from jsonb_array_elements(coalesce(p_plan -> 'modulos', '[]'::jsonb)) loop
    if x ? 'limites' and exists (select 1 from core.limites_catalogo c where c.modulo = x ->> 'modulo') then perform core.limites_validar(x ->> 'modulo', (x -> 'limites') - array(select k from jsonb_object_keys(x -> 'limites') k where not exists (select 1 from core.limites_catalogo c where c.modulo = x ->> 'modulo' and c.clave = k)), false); end if;
    insert into core.plan_modulos (plan_codigo, modulo, limites) values (cod, x ->> 'modulo', case when x ? 'limites' then coalesce(x -> 'limites', '{}'::jsonb) else coalesce(previos -> (x ->> 'modulo'), '{}'::jsonb) end);
  end loop;
  perform core.auditar(null, 'plan_definido', 'plan', cod, null, p_plan);
end $$;

-- ====== privilegios mínimos de lo nuevo (mismo patrón de C06/C14) ======
do $p$ declare f text; begin
  foreach f in array array['core.limites_validar(text,jsonb,boolean)', 'core.limites_vigentes(uuid,text)', 'core.limites_avisar(uuid,text,text)', 'core.exigir_maestro_aal2()',
                           'api.pla_limites_resumen()', 'api.pla_empresa_limites(uuid)', 'api.pla_plan_limites_definir(text,text,jsonb)', 'api.pla_empresa_limites_definir(uuid,text,jsonb,text)',
                           'core_sys.empresa_contexto(text,uuid)', 'api.pla_plan_definir(jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['api.pla_limites_resumen()', 'api.pla_empresa_limites(uuid)', 'api.pla_plan_limites_definir(text,text,jsonb)', 'api.pla_empresa_limites_definir(uuid,text,jsonb,text)', 'api.pla_plan_definir(jsonb)'] loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'core_worker') then execute 'grant execute on function core_sys.empresa_contexto(text,uuid) to core_worker'; end if;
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
  if has_function_privilege('anon', 'api.pla_limites_resumen()', 'execute') or has_function_privilege('anon', 'api.pla_plan_limites_definir(text,text,jsonb)', 'execute') or has_function_privilege('anon', 'api.pla_empresa_limites_definir(uuid,text,jsonb,text)', 'execute') then raise exception 'DESHECHO: anon puede ejecutar una función de C20'; end if;
  if has_function_privilege('authenticated', 'core.limites_vigentes(uuid,text)', 'execute') or has_function_privilege('authenticated', 'core.limites_validar(text,jsonb,boolean)', 'execute') then raise exception 'DESHECHO: authenticated ejecuta funciones internas de C20'; end if;
  if not exists (select 1 from core.limites_catalogo where modulo = 'fel') then raise exception 'DESHECHO: falta el límite de FEL en el catálogo'; end if;
  if exists (select 1 from core.empresa_limites) then raise exception 'DESHECHO: aparecieron excepciones que nadie definió'; end if;
end $h$;
-- ====== prueba con una sesión REAL (se deshace siempre): una persona sin plataforma no lee ni cambia límites ======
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
    begin perform api.pla_limites_resumen(); raise exception 'CORE_HUMO_MAL: leyó los límites sin ser plataforma';
    exception when others then if sqlerrm !~ 'CORE_PLATAFORMA_REQUERIDA' then raise; end if; end;
    if e is not null then
      begin perform api.pla_empresa_limites_definir(e, 'fel', '{}'::jsonb, null); raise exception 'CORE_HUMO_MAL: cambió límites sin ser plataforma';
      exception when others then if sqlerrm !~ 'CORE_PLATAFORMA_REQUERIDA|CORE_MAESTRO' then raise; end if; end;
    end if;
    execute 'reset role';
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then raise exception 'DESHECHO: la prueba con sesión real falló: %', sqlerrm; end if;
  end;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'core_limites_modulos', 'catalogo', (select count(*) from core.limites_catalogo), 'excepciones', (select count(*) from core.empresa_limites),
  'anon_ejecuta', has_function_privilege('anon', 'api.pla_limites_resumen()', 'execute'),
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
)) as core_verificar_fase0 from m) z)) as core_limites_modulos;
