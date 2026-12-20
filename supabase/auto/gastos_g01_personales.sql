-- NEXA · G01 · gastos personales del creador (solo Carlos). Escrito a mano siguiendo el formato de los SQL de Hotel; fuente: gastos/G01_gastos_personales.sql.
-- Aditivo e idempotente; esquema propio «gastos» no expuesto; 3 funciones en api solo para administradores de plataforma, cada uno con sus propios datos. No toca public, CORE, Hotel ni FEL.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: gastos/G01_reversion.sql (conserva los datos).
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
  if to_regclass('core.plataforma_admins') is null or to_regnamespace('api') is null then raise exception 'Detenido: falta CORE fase 0'; end if;
end $g$;
-- ====== G01_gastos_personales ======
-- Gastos personales del creador (6-dic-2026, pedido de Carlos: «solo para mí», dentro de NEXA).
-- Esquema propio «gastos» NO expuesto en la Data API (sin uso para anon ni authenticated); la pantalla usa solo 3 funciones en api.
-- Cada persona ve y cambia solo SUS movimientos (user_id = auth.uid()) y solo si es administrador de plataforma activo (el creador).
-- Aditivo e idempotente; no toca public, CORE, Hotel ni FEL. Borrar = marcar borrado (no se pierde información).
create schema if not exists gastos;
revoke all on schema gastos from public, anon, authenticated;
create table if not exists gastos.movimientos (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  fecha date not null,
  concepto text not null check (length(btrim(concepto)) between 1 and 120),
  monto numeric(12, 2) not null check (monto > 0 and monto < 10000000),
  division text not null check (division in ('mitad', 'ella', 'pago')),
  categoria text not null default 'otro' check (categoria ~ '^[a-z]{1,20}$'),
  borrado boolean not null default false,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index if not exists movimientos_usuario_idx on gastos.movimientos (user_id, actualizado_en);
alter table gastos.movimientos enable row level security;
revoke all on all tables in schema gastos from public, anon, authenticated;
revoke all on all sequences in schema gastos from public, anon, authenticated;

create or replace function gastos.exigir_creador() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from core.plataforma_admins a where a.user_id = u and a.activo) then
    raise exception 'GASTOS_SOLO_CREADOR' using errcode = '42501';
  end if;
  return u;
end $$;
revoke all on function gastos.exigir_creador() from public, anon, authenticated;

-- Lista incremental: con p_desde devuelve solo lo cambiado después (incluye borrados para quitarlos del teléfono).
create or replace function api.gastos_listar(p_desde timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := gastos.exigir_creador();
begin
  return jsonb_build_object('ahora', now(), 'movimientos', coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'fecha', m.fecha, 'concepto', m.concepto, 'monto', m.monto, 'division', m.division, 'categoria', m.categoria, 'borrado', m.borrado, 'actualizado_en', m.actualizado_en) order by m.fecha, m.id)
    from gastos.movimientos m where m.user_id = u and (p_desde is null and not m.borrado or p_desde is not null and m.actualizado_en > p_desde)), '[]'::jsonb));
end $$;

create or replace function api.gastos_guardar(p_id bigint, p_fecha date, p_concepto text, p_monto numeric, p_division text, p_categoria text default 'otro') returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := gastos.exigir_creador(); r gastos.movimientos;
begin
  if p_id is null then
    insert into gastos.movimientos (user_id, fecha, concepto, monto, division, categoria) values (u, p_fecha, btrim(p_concepto), round(p_monto, 2), p_division, coalesce(p_categoria, 'otro')) returning * into r;
  else
    update gastos.movimientos set fecha = p_fecha, concepto = btrim(p_concepto), monto = round(p_monto, 2), division = p_division, categoria = coalesce(p_categoria, 'otro'), actualizado_en = now()
      where id = p_id and user_id = u and not borrado returning * into r;
    if r.id is null then raise exception 'GASTOS_NO_EXISTE' using errcode = 'P0002'; end if;
  end if;
  return jsonb_build_object('id', r.id, 'fecha', r.fecha, 'concepto', r.concepto, 'monto', r.monto, 'division', r.division, 'categoria', r.categoria, 'borrado', r.borrado, 'actualizado_en', r.actualizado_en);
end $$;

create or replace function api.gastos_borrar(p_id bigint) returns boolean language plpgsql security definer set search_path = '' as $$
declare u uuid := gastos.exigir_creador();
begin
  update gastos.movimientos set borrado = true, actualizado_en = now() where id = p_id and user_id = u and not borrado;
  return found;
end $$;

revoke all on function api.gastos_listar(timestamptz), api.gastos_guardar(bigint, date, text, numeric, text, text), api.gastos_borrar(bigint) from public, anon;
grant execute on function api.gastos_listar(timestamptz), api.gastos_guardar(bigint, date, text, numeric, text, text), api.gastos_borrar(bigint) to authenticated;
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
do $gv$ begin
  if has_schema_privilege('authenticated', 'gastos', 'usage') or has_schema_privilege('anon', 'gastos', 'usage') then raise exception 'DESHECHO: el esquema gastos quedó expuesto'; end if;
  if has_function_privilege('anon', 'api.gastos_listar(timestamptz)', 'execute') then raise exception 'DESHECHO: anon puede usar gastos'; end if;
  if not has_function_privilege('authenticated', 'api.gastos_guardar(bigint, date, text, numeric, text, text)', 'execute') then raise exception 'DESHECHO: falta el permiso de guardar'; end if;
end $gv$;
commit;
select jsonb_build_object('paso', 'gastos_g01', 'funciones', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname like 'gastos\_%'), 'movimientos', (select count(*) from gastos.movimientos)) as gastos_g01;
