-- NEXA HOTEL · H23 (factura por WhatsApp desde la reservación: preferencia por reserva y registro de envíos). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; columna nueva con permiso de edición y tabla nueva con RLS (solo lectura para quien ya ve las facturas); no cambia datos ni políticas existentes. No toca public ni FEL. Pedido de Carlos 2026-12-14.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H23_reversion.sql (conserva los datos).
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
insert into _g select 'facturas', (select count(*)::text from hot.fel_documentos);
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regclass('hot.fel_documentos') is null then raise exception 'Detenido: falta Hotel H09'; end if;
end $g$;
-- ====== H23_factura_whatsapp ======
-- NEXA HOTEL · H23 · factura por WhatsApp desde la reservación (pedido de Carlos 2026-12-14, «nitido publica los cambios»).
-- 1) hot.reservas.fac_whatsapp: si la factura de esta estadía se manda sola por WhatsApp (null = según si el huésped tiene teléfono). La cambia quien ya puede editar la reserva (misma RLS).
-- 2) hot.fel_envios: registro de cada envío por WhatsApp de una factura (como res.fel_envios de Restaurantes). Lo escribe SOLO el servidor (función hotel-fel);
--    lo leen quienes ya ven las facturas del hotel (misma regla que hot.fel_documentos). No se cambia ni se borra.
-- Aditiva e idempotente; no cambia datos ni políticas existentes. Reversión: hotel/migraciones/H23_reversion.sql (conserva los datos).
alter table hot.reservas add column if not exists fac_whatsapp boolean;
grant update (fac_whatsapp) on hot.reservas to authenticated;
-- 3) hot.politicas.limpieza: interruptor «Limpieza» en Gestión (apagado = las habitaciones pasan directo a Disponible). Misma RLS de politicas.
alter table hot.politicas add column if not exists limpieza boolean not null default true;
grant update (limpieza) on hot.politicas to authenticated;
-- Con Limpieza apagada, check-out y traslado dejan la habitación Disponible (no «limpieza»), y al apagarla se liberan las que estaban por limpiar.
-- SECURITY DEFINER acotado: solo lee la preferencia del mismo hotel y solo pasa «limpieza» → «disponible» en ese hotel (quien apaga o hace check-out puede no leer/escribir esas filas por RLS).
create or replace function hot.limpieza_apagada() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.estado = 'limpieza' and old.estado is distinct from 'limpieza'
     and exists (select 1 from hot.politicas p where p.hotel_id = new.hotel_id and p.limpieza = false) then new.estado := 'disponible'; end if;
  return new;
end $$;
revoke all on function hot.limpieza_apagada() from public, anon, authenticated;
drop trigger if exists habitaciones_limpieza_apagada on hot.habitaciones;
create trigger habitaciones_limpieza_apagada before update of estado on hot.habitaciones for each row execute function hot.limpieza_apagada();
create or replace function hot.politica_limpieza() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.limpieza = false and (tg_op = 'INSERT' or old.limpieza) then
    update hot.habitaciones set estado = 'disponible' where hotel_id = new.hotel_id and empresa_id = new.empresa_id and estado = 'limpieza';
  end if;
  return null;
end $$;
revoke all on function hot.politica_limpieza() from public, anon, authenticated;
drop trigger if exists politicas_limpieza on hot.politicas;
create trigger politicas_limpieza after insert or update of limpieza on hot.politicas for each row execute function hot.politica_limpieza();
create table if not exists hot.fel_envios (
  id bigint generated always as identity primary key, empresa_id uuid not null, reserva_id bigint not null, documento_id uuid not null references hot.fel_documentos (id),
  canal text not null default 'whatsapp' check (canal = 'whatsapp'), telefono text not null check (telefono ~ '^[1-9][0-9]{7,14}$'),
  estado text not null check (estado in ('aceptado', 'rechazado', 'fallido')), codigo text check (codigo is null or length(codigo) <= 60), mensaje_id text check (mensaje_id is null or length(mensaje_id) <= 200),
  automatico boolean not null default false, actor_id uuid, creado_en timestamptz not null default now()
);
create index if not exists fel_envios_doc_idx on hot.fel_envios (documento_id, creado_en desc);
create index if not exists fel_envios_reserva_idx on hot.fel_envios (empresa_id, reserva_id);
alter table hot.fel_envios enable row level security;
do $p$ begin
  if not exists (select 1 from pg_policies where schemaname = 'hot' and tablename = 'fel_envios' and policyname = 'fel_env_sel') then
    create policy fel_env_sel on hot.fel_envios for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]));
  end if;
end $p$;
revoke all on hot.fel_envios from public, anon, authenticated;
grant select on hot.fel_envios to authenticated;
create or replace function hot.fel_guardia_envio() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'HOTEL_FEL: el registro de envíos no se cambia ni se borra' using errcode = '42501';
end $$;
revoke all on function hot.fel_guardia_envio() from public, anon, authenticated;
drop trigger if exists fel_envios_guardia on hot.fel_envios;
create trigger fel_envios_guardia before update or delete on hot.fel_envios for each row execute function hot.fel_guardia_envio();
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
  if (select valor from _g where clave = 'facturas') is distinct from (select count(*)::text from hot.fel_documentos) then raise exception 'DESHECHO: cambió el número de facturas'; end if;
  if not has_column_privilege('authenticated', 'hot.reservas', 'fac_whatsapp', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar fac_whatsapp'; end if;
  if not has_column_privilege('authenticated', 'hot.politicas', 'limpieza', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar limpieza'; end if;
  if not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relname = 'fel_envios' and c.relrowsecurity) then raise exception 'DESHECHO: hot.fel_envios sin RLS'; end if;
  if has_table_privilege('authenticated', 'hot.fel_envios', 'INSERT') or has_table_privilege('authenticated', 'hot.fel_envios', 'UPDATE') or has_table_privilege('authenticated', 'hot.fel_envios', 'DELETE') then raise exception 'DESHECHO: hot.fel_envios solo lo escribe el servidor'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h23_factura_whatsapp',
  'fac_whatsapp', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name = 'fac_whatsapp'),
  'limpieza', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'limpieza'),
  'envios', (select count(*) from hot.fel_envios),
  'reservas', (select count(*) from hot.reservas),
  'facturas', (select count(*) from hot.fel_documentos),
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
)) as core_verificar_fase0 from m) z)) as hotel_h23_factura_whatsapp;
