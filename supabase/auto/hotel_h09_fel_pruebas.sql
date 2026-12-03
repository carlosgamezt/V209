-- NEXA HOTEL · H09 (factura FEL de PRUEBAS con Digifact TEST: almacén del motor de FEL y hot.fel_contexto). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Crea solo tablas hot.fel_* (RLS, authenticated solo lee; escribe la función hotel-fel) y una función SECURITY INVOKER. No toca datos existentes, public ni FEL. Solo ambiente test.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H09_reversion.sql (conserva el historial fiscal).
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
  if to_regclass('hot.reservas') is null or to_regprocedure('hot.cuenta(bigint)') is null or to_regprocedure('core_rls.puede(uuid,text,text)') is null then raise exception 'Detenido: falta Hotel H00–H05 o NEXA CORE'; end if;
end $g$;
-- ====== H09_fel_pruebas ======
-- NEXA HOTEL · H09: factura FEL de PRUEBAS (Digifact TEST) desde la cuenta de una reserva. Pedido de Carlos 2026-12-03.
-- Reutiliza el motor de Digifact de NEXA FEL (supabase/functions/hotel-fel/_fel, copia literal): estas tablas son su almacén persistente, con la misma forma que public.digifact_operaciones de FEL.
-- Garantías en la base (no solo en el código):
--   · Un documento por reserva; una sola operación que bloquea por documento (enviando / certificada / desconocida): un DTE nunca se envía dos veces.
--   · Solo ambiente «test» y proveedor «digifact» (CHECK): producción no existe en esta fase.
--   · Lo certificado es inmutable (documento, operación y archivos XML/PDF); nada se borra. Las transiciones de estado válidas las impone un disparador.
--   · Lectura por RLS con los permisos reales de CORE (caja.ver / caja.cobrar / reservas.ver). Escribir solo lo hace la función hotel-fel (conexión del servidor); authenticated y anon no escriben.
--   · hot.fel_contexto: SECURITY INVOKER; la decide la sesión de quien llama (RLS + core_rls.puede).
-- Aditiva e idempotente. Reversión: hotel/migraciones/H09_reversion.sql (retira accesos y la función; conserva las tablas y su historial).
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regprocedure('hot.cuenta(bigint)') is null or to_regclass('hot.consumos') is null then raise exception 'Detenido: H09 requiere Hotel H00–H05'; end if;
end $g$;

create table if not exists hot.fel_documentos (
  id uuid primary key default gen_random_uuid(), empresa_id uuid not null, hotel_id bigint not null, reserva_id bigint not null,
  receptor jsonb not null check (jsonb_typeof(receptor) = 'object' and receptor ->> 'tipoId' in ('NIT', 'CUI', 'CF')),
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array' and jsonb_array_length(lineas) between 1 and 200),
  total numeric(12,2) not null check (total > 0),
  estado_fiscal text not null default 'ninguno' check (estado_fiscal in ('ninguno', 'certificado')),
  autorizacion text, serie text, numero text, fecha_certificacion text,
  ambiente text not null default 'test' check (ambiente = 'test'),
  creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, id), unique (reserva_id),
  check (estado_fiscal = 'ninguno' or (autorizacion is not null and serie is not null and numero is not null)),
  foreign key (empresa_id, reserva_id) references hot.reservas (empresa_id, id),
  foreign key (empresa_id, hotel_id) references hot.hoteles (empresa_id, id)
);
create table if not exists hot.fel_operaciones (
  id uuid primary key, empresa_id uuid not null, documento_id uuid not null, referencia uuid not null unique,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'), huella_emisor text not null, fecha_emision text not null, establecimiento integer not null, total text not null,
  estado text not null check (estado in ('preparada', 'enviando', 'certificada', 'rechazada', 'desconocida', 'no_enviada')),
  creada_ms bigint not null, actualizada_ms bigint not null, actor_id uuid not null,
  intento_del_documento integer not null default 0, intentos_conciliacion integer not null default 0, renovaciones integer not null default 0 check (renovaciones between 0 and 3),
  resultado jsonb, proveedor text not null default 'digifact' check (proveedor = 'digifact'), ambiente text not null default 'test' check (ambiente = 'test'),
  creado_en timestamptz not null default now(),
  foreign key (empresa_id, documento_id) references hot.fel_documentos (empresa_id, id)
);
create unique index if not exists fel_op_una_que_bloquea_uq on hot.fel_operaciones (documento_id) where estado in ('enviando', 'certificada', 'desconocida');
create unique index if not exists fel_op_autorizacion_uq on hot.fel_operaciones (empresa_id, (resultado ->> 'autorizacion')) where estado = 'certificada';
create index if not exists fel_op_documento_idx on hot.fel_operaciones (empresa_id, documento_id);
create table if not exists hot.fel_artefactos (
  id bigint generated always as identity primary key, empresa_id uuid not null, documento_id uuid not null, operacion_id uuid not null references hot.fel_operaciones (id),
  tipo text not null check (tipo in ('xml', 'pdf')), nombre text not null, mime text not null check (mime in ('application/xml', 'application/pdf')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'), tamano integer not null check (tamano between 1 and 5242880), contenido bytea not null,
  creado_en timestamptz not null default now(), unique (operacion_id, tipo)
);
create table if not exists hot.fel_bitacora (
  id bigint generated always as identity primary key, empresa_id uuid not null, actor_id uuid, evento text not null check (length(evento) <= 80),
  detalle jsonb not null default '{}'::jsonb, creado_en timestamptz not null default now()
);
create index if not exists fel_bitacora_empresa_idx on hot.fel_bitacora (empresa_id, creado_en desc);
create index if not exists fel_documentos_empresa_idx on hot.fel_documentos (empresa_id, actualizado_en desc);

-- reglas de la base: transiciones válidas, columnas inmutables, lo certificado no cambia y nada se borra
create or replace function hot.fel_guardia_operacion() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'HOTEL_FEL: las operaciones fiscales no se borran' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.documento_id, new.referencia, new.hash, new.huella_emisor, new.fecha_emision, new.establecimiento, new.total, new.creada_ms, new.actor_id, new.intento_del_documento, new.proveedor, new.ambiente)
     is distinct from (old.id, old.empresa_id, old.documento_id, old.referencia, old.hash, old.huella_emisor, old.fecha_emision, old.establecimiento, old.total, old.creada_ms, old.actor_id, old.intento_del_documento, old.proveedor, old.ambiente) then
    raise exception 'HOTEL_FEL: los datos de una operación preparada no cambian' using errcode = '42501';
  end if;
  if old.estado in ('certificada', 'rechazada', 'no_enviada') then raise exception 'HOTEL_FEL: la operación «%» ya está cerrada', old.estado using errcode = '42501'; end if;
  if not ((old.estado = 'preparada' and new.estado in ('preparada', 'enviando', 'no_enviada'))
       or (old.estado = 'enviando' and new.estado in ('certificada', 'rechazada', 'desconocida', 'no_enviada'))
       or (old.estado = 'desconocida' and new.estado in ('desconocida', 'certificada'))) then
    raise exception 'HOTEL_FEL: transición no válida % → %', old.estado, new.estado using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists fel_guardia_operacion on hot.fel_operaciones;
create trigger fel_guardia_operacion before update or delete on hot.fel_operaciones for each row execute function hot.fel_guardia_operacion();
create or replace function hot.fel_guardia_documento() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'HOTEL_FEL: los documentos fiscales no se borran' using errcode = '42501'; end if;
  if old.estado_fiscal = 'certificado' then raise exception 'HOTEL_FEL: un documento certificado no cambia' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.hotel_id, new.reserva_id, new.ambiente) is distinct from (old.id, old.empresa_id, old.hotel_id, old.reserva_id, old.ambiente) then raise exception 'HOTEL_FEL: el documento no cambia de reserva' using errcode = '42501'; end if;
  if (new.receptor, new.lineas, new.total) is distinct from (old.receptor, old.lineas, old.total)
     and exists (select 1 from hot.fel_operaciones o where o.documento_id = old.id and o.estado in ('enviando', 'certificada', 'desconocida')) then
    raise exception 'HOTEL_FEL: el documento ya se envió a Digifact; no se modifica' using errcode = '42501';
  end if;
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists fel_guardia_documento on hot.fel_documentos;
create trigger fel_guardia_documento before update or delete on hot.fel_documentos for each row execute function hot.fel_guardia_documento();
create or replace function hot.fel_solo_insercion() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'HOTEL_FEL: % es de solo inserción', tg_table_name using errcode = '42501'; end $$;
drop trigger if exists fel_artefactos_solo_insercion on hot.fel_artefactos;
create trigger fel_artefactos_solo_insercion before update or delete on hot.fel_artefactos for each row execute function hot.fel_solo_insercion();
drop trigger if exists fel_bitacora_solo_insercion on hot.fel_bitacora;
create trigger fel_bitacora_solo_insercion before update or delete on hot.fel_bitacora for each row execute function hot.fel_solo_insercion();

-- RLS y permisos explícitos: authenticated solo LEE documentos y operaciones de sus empresas; archivos y bitácora solo por la función
alter table hot.fel_documentos enable row level security; alter table hot.fel_operaciones enable row level security;
alter table hot.fel_artefactos enable row level security; alter table hot.fel_bitacora enable row level security;
revoke all on hot.fel_documentos, hot.fel_operaciones, hot.fel_artefactos, hot.fel_bitacora from public, anon, authenticated;
grant select on hot.fel_documentos, hot.fel_operaciones to authenticated;
drop policy if exists fel_doc_sel on hot.fel_documentos; drop policy if exists fel_op_sel on hot.fel_operaciones;
create policy fel_doc_sel on hot.fel_documentos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]));
create policy fel_op_sel on hot.fel_operaciones for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]));

-- lo que se factura: la cuenta de la reserva tal como la ve quien llama (RLS), en líneas listas para el motor de FEL
create or replace function hot.fel_contexto(p_reserva bigint) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r record; cu record; v_hab text; v_lineas jsonb; v_suma numeric;
begin
  select id, empresa_id, hotel_id, codigo, estado, habitacion_id, primera_noche, ultima_noche, total_hospedaje into r from hot.reservas where id = p_reserva;
  if r.id is null then raise exception 'HOTEL_NO_EXISTE: reserva no encontrada' using errcode = 'P0002'; end if;
  select * into cu from hot.cuenta(r.id);
  select codigo into v_hab from hot.habitaciones where id = r.habitacion_id;
  with l as (
    select 0 as orden, 0::bigint as id, 'Hospedaje' || coalesce(' habitación ' || v_hab, '') || ' · ' || (r.ultima_noche - r.primera_noche + 1) || case when r.ultima_noche = r.primera_noche then ' noche' else ' noches' end
           || ' (' || to_char(r.primera_noche, 'DD/MM/YYYY') || ' al ' || to_char(r.ultima_noche + 1, 'DD/MM/YYYY') || ')' as descripcion, r.total_hospedaje as monto
     where r.total_hospedaje > 0
    union all select 1, c.id, c.concepto, c.monto from hot.consumos c where c.reserva_id = r.id and not c.anulado
  )
  select coalesce(jsonb_agg(jsonb_build_object('tipo', 'Servicio', 'descripcion', left(descripcion, 120), 'cantidad', '1', 'precioUnitario', (monto::numeric(12,2))::text, 'descuento', '0') order by orden, id), '[]'::jsonb), coalesce(sum(monto), 0)
    into v_lineas, v_suma from l;
  if v_suma <> cu.cargos then raise exception 'HOTEL_FEL: no ves todos los cargos de esta reserva; no se puede facturar' using errcode = '42501'; end if;
  return jsonb_build_object('empresa_id', r.empresa_id, 'hotel_id', r.hotel_id, 'reserva_id', r.id, 'codigo', r.codigo, 'estado', r.estado, 'actor', auth.uid(),
    'puede_certificar', core_rls.puede(r.empresa_id, 'hotel', 'caja.cobrar'),
    'puede_ver', core_rls.puede(r.empresa_id, 'hotel', 'caja.ver') or core_rls.puede(r.empresa_id, 'hotel', 'caja.cobrar') or core_rls.puede(r.empresa_id, 'hotel', 'reservas.ver'),
    'cargos', cu.cargos, 'saldo', cu.saldo, 'lineas', v_lineas);
end $$;
revoke all on function hot.fel_contexto(bigint) from public, anon;
grant execute on function hot.fel_contexto(bigint) to authenticated;
revoke all on function hot.fel_guardia_operacion(), hot.fel_guardia_documento(), hot.fel_solo_insercion() from public, anon, authenticated;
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
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r' and not c.relrowsecurity and c.relname not like 'respaldo\_%';
  if n > 0 then raise exception 'DESHECHO: % tablas de hot sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname not in ('huespedes_nombres', 'importar_hotel', 'es_creador');
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if has_table_privilege('authenticated', 'hot.fel_documentos', 'insert') or has_table_privilege('authenticated', 'hot.fel_operaciones', 'update') or has_table_privilege('authenticated', 'hot.fel_artefactos', 'select') then raise exception 'DESHECHO: authenticated puede escribir o leer archivos fiscales directamente'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h09_fel_pruebas',
  'tablas_fel', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r' and c.relname like 'fel\_%'),
  'funcion', to_regprocedure('hot.fel_contexto(bigint)') is not null,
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
)) as core_verificar_fase0 from m) z)) as hotel_h09_fel_pruebas;
