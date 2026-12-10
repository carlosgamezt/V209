-- NEXA PISOS · PI00 (esquema «pis»: sucursales y bodegas, catálogo, existencias por lote, ventas, traslados, cierres y resumen). GENERADO por pisos/herramientas/generar_auto.py desde la migración probada. NO EDITAR A MANO.
-- Módulo LOCAL de NEXA CORE: no toca public (Planes de Acción), hot (Hotel), pos (NEXA POS), res (Restaurantes) ni FEL. Registra el módulo «pisos» en el catálogo de CORE si no existe; nadie ve datos hasta que el administrador maestro lo active para una empresa y asigne roles.
-- Una transacción; lock_timeout 5 s; si cualquier comprobación falla (CORE ausente, verificación de CORE, cambio en public, tabla sin RLS, permiso de anon, función DEFINER), todo se deshace.
-- Reversión: pisos/migraciones/PI00_reversion.sql (mueve los datos a pis_respaldo_pi00, no borra nada). La Data API necesita además exponer el esquema «pis» (paso manual en el Dashboard).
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
  if to_regclass('core.parametros') is null or to_regprocedure('core_rls.puede(uuid,text,text)') is null or to_regprocedure('core_rls.empresas_con(text,text)') is null or to_regprocedure('core.registrar_manifiesto(jsonb)') is null then raise exception 'Detenido: NEXA CORE no está instalado'; end if;
end $g$;
-- ====== PI00_base ======
-- NEXA Pisos · PI00 · módulo LOCAL «pisos» de NEXA CORE (mismo proyecto de Supabase, esquema propio «pis»).
-- Venta de pisos y cerámica por UNIDADES (piezas): sucursales y bodegas, catálogo (pisos y accesorios), existencias por lote (tono y calibre),
-- ventas y cotizaciones con apartado, traslados entre tiendas para completar una venta, cierre del día por sucursal y resumen para el gerente.
-- Reglas (igual que NEXA Restaurantes): empresa_id en toda tabla; RLS con (select pis.emp('permiso')); funciones SECURITY INVOKER (la RLS de quien llama manda);
-- el precio lo pone el servidor desde el catálogo (el cliente nunca manda precios); ventas, líneas, traslados y cierres solo se escriben por las funciones de este archivo
-- (disparador pis.solo_por_funcion); nada de esto toca public (Planes de Acción), hot, res, pos ni FEL.
create schema if not exists pis;
revoke all on schema pis from public, anon;
grant usage on schema pis to authenticated;
create or replace function pis.emp(p_permiso text) returns uuid[] language sql stable set search_path = '' as $$ select (core_rls.empresas_con('pisos', p_permiso))::uuid[] $$;
create or replace function pis.puede(p_empresa uuid, p_permiso text) returns boolean language sql stable set search_path = '' as $$ select core_rls.puede(p_empresa, 'pisos', p_permiso) $$;
create or replace function pis.tocar() returns trigger language plpgsql set search_path = '' as $$ begin new.actualizado_en := now(); return new; end $$;
create or replace function pis.hoy() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'America/Guatemala')::date $$;
-- las tablas de movimientos solo cambian dentro de las funciones de pis (que marcan la transacción); nunca directo desde la Data API
create or replace function pis.solo_por_funcion() returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('pis.op', true), '') <> '1' then raise exception 'PISOS_DIRECTO: % solo cambia con las operaciones de NEXA Pisos', tg_table_name using errcode = '42501'; end if;
  if tg_op = 'DELETE' then raise exception 'PISOS_HISTORIA: % no se borra', tg_table_name using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then new.actualizado_en := now(); end if;
  return new;
end $$;

create table if not exists pis.config (empresa_id uuid primary key,
  datos jsonb not null default '{"desperdicio":{"recto":5,"trabado":10,"diagonal":15,"espiga":20},"descuento_max":5,"apartado_dias":3,"fondo":500,"listas":[["pub","Público",0],["mae","Maestro de obra",5],["con","Constructora",8]]}'::jsonb,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now());

create table if not exists pis.ubicaciones (
  id bigint generated always as identity primary key, empresa_id uuid not null, codigo text not null check (length(codigo) between 1 and 12), nombre text not null check (length(nombre) between 1 and 60),
  tipo text not null default 'sucursal' check (tipo in ('sucursal', 'bodega')), zona text not null default '' check (length(zona) <= 80), orden int not null default 0, activa boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, codigo), unique (empresa_id, id));

create table if not exists pis.productos (
  id bigint generated always as identity primary key, empresa_id uuid not null, tipo text not null default 'piso' check (tipo in ('piso', 'accesorio')),
  codigo text not null check (length(codigo) between 1 and 30), nombre text not null check (length(nombre) between 2 and 120), categoria text not null default 'Cerámica' check (length(categoria) <= 40),
  ancho_cm numeric(6,1), largo_cm numeric(6,1), m2_caja numeric(8,3), piezas_caja int, kg_caja numeric(8,2),
  precio_m2 numeric(12,2), costo_m2 numeric(12,2), promo numeric(5,2) not null default 0 check (promo between 0 and 90),
  unidad text not null default 'pieza' check (length(unidad) <= 30), precio_unidad numeric(12,2) not null default 0 check (precio_unidad >= 0),
  rinde_m2 numeric(8,2), minimo_cajas int not null default 0 check (minimo_cajas >= 0), acabado text not null default '' check (length(acabado) <= 60), uso text not null default '' check (length(uso) <= 80),
  pegamento_id bigint, textura text not null default '' check (length(textura) <= 20), foto_ruta text check (foto_ruta is null or length(foto_ruta) <= 300),
  activo boolean not null default true, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, codigo), unique (empresa_id, id),
  check (tipo = 'accesorio' or (m2_caja > 0 and piezas_caja > 0 and precio_m2 >= 0 and ancho_cm > 0 and largo_cm > 0)));

create table if not exists pis.existencias (
  id bigint generated always as identity primary key, empresa_id uuid not null, producto_id bigint not null, ubicacion_id bigint not null,
  lote text not null default '' check (length(lote) <= 20), tono text not null default '' check (length(tono) <= 6), calibre text not null default '' check (length(calibre) <= 6),
  unidades int not null default 0 check (unidades >= 0), apartadas int not null default 0 check (apartadas >= 0),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  foreign key (empresa_id, producto_id) references pis.productos (empresa_id, id), foreign key (empresa_id, ubicacion_id) references pis.ubicaciones (empresa_id, id),
  unique (producto_id, ubicacion_id, lote, tono, calibre), unique (empresa_id, id));
create index if not exists existencias_sync on pis.existencias (empresa_id, actualizado_en desc);

create table if not exists pis.ventas (
  id bigint generated always as identity primary key, empresa_id uuid not null, ubicacion_id bigint not null, tipo text not null check (tipo in ('venta', 'cotizacion')), numero int not null,
  estado text not null check (estado in ('cobrada', 'abierta', 'convertida', 'liberada')), fecha date not null default pis.hoy(),
  cliente_nit text not null default 'CF' check (length(cliente_nit) <= 20), cliente_nombre text not null default 'Consumidor final' check (length(cliente_nombre) <= 120), cliente_tel text not null default '' check (length(cliente_tel) <= 20),
  lista text not null default 'pub' check (length(lista) <= 10), pago text not null default '' check (pago in ('', 'Efectivo', 'Tarjeta', 'Transferencia', 'Depósito', 'Crédito')),
  documento text not null default '' check (documento in ('', 'R', 'F')), recibo int, descuento_pct numeric(5,2) not null default 0 check (descuento_pct between 0 and 50),
  subtotal numeric(12,2) not null default 0, descuento numeric(12,2) not null default 0, total numeric(12,2) not null default 0 check (total >= 0),
  apartado boolean not null default false, vence date, desde_id bigint, convertida_en bigint, vendedor text not null default '' check (length(vendedor) <= 60),
  fel_serie text, fel_numero text, creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  foreign key (empresa_id, ubicacion_id) references pis.ubicaciones (empresa_id, id), unique (empresa_id, tipo, numero), unique (empresa_id, id));
create index if not exists ventas_fecha on pis.ventas (empresa_id, fecha desc);
create index if not exists ventas_sync on pis.ventas (empresa_id, actualizado_en desc);

create table if not exists pis.venta_lineas (
  id bigint generated always as identity primary key, empresa_id uuid not null, venta_id bigint not null, producto_id bigint not null, nombre text not null, categoria text not null default '',
  unidades int not null check (unidades > 0), precio numeric(12,2) not null check (precio >= 0), descuento numeric(12,2) not null default 0, total numeric(12,2) not null,
  m2 numeric(10,3) not null default 0, origenes jsonb not null default '[]'::jsonb check (jsonb_typeof(origenes) = 'array'), pendiente int not null default 0 check (pendiente >= 0),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  foreign key (empresa_id, venta_id) references pis.ventas (empresa_id, id), foreign key (empresa_id, producto_id) references pis.productos (empresa_id, id));
create index if not exists venta_lineas_venta on pis.venta_lineas (venta_id);

create table if not exists pis.traslados (
  id bigint generated always as identity primary key, empresa_id uuid not null, numero int not null, venta_id bigint, origen_id bigint not null, destino_id bigint not null,
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array' and jsonb_array_length(lineas) between 1 and 200), estado text not null default 'prep' check (estado in ('prep', 'cam', 'rec', 'ent')),
  motivo text not null default '' check (length(motivo) <= 80), cliente text not null default '' check (length(cliente) <= 120),
  creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  foreign key (empresa_id, origen_id) references pis.ubicaciones (empresa_id, id), foreign key (empresa_id, destino_id) references pis.ubicaciones (empresa_id, id),
  unique (empresa_id, numero), check (origen_id <> destino_id));
create index if not exists traslados_sync on pis.traslados (empresa_id, actualizado_en desc);

create table if not exists pis.cierres (
  id bigint generated always as identity primary key, empresa_id uuid not null, ubicacion_id bigint not null, fecha date not null, estado text not null default 'cerrado' check (estado in ('cerrado', 'reabierto')),
  ventas int not null, total numeric(12,2) not null, pagos jsonb not null, recibos int not null default 0, facturas int not null default 0,
  fondo numeric(12,2) not null, esperado numeric(12,2) not null, contado numeric(12,2) not null, diferencia numeric(12,2) not null, nota text not null default '' check (length(nota) <= 200),
  cerrado_por uuid, cerrado_por_nombre text not null default '', creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  foreign key (empresa_id, ubicacion_id) references pis.ubicaciones (empresa_id, id));
create unique index if not exists cierres_uno_por_dia on pis.cierres (ubicacion_id, fecha) where estado = 'cerrado';
create index if not exists cierres_fecha on pis.cierres (empresa_id, fecha desc);

-- ---------- disparadores ----------
drop trigger if exists tocar on pis.config; create trigger tocar before update on pis.config for each row execute function pis.tocar();
drop trigger if exists tocar on pis.ubicaciones; create trigger tocar before update on pis.ubicaciones for each row execute function pis.tocar();
drop trigger if exists tocar on pis.productos; create trigger tocar before update on pis.productos for each row execute function pis.tocar();
create or replace function pis.validar_existencia() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'PISOS_HISTORIA: las existencias no se borran (ponga 0)' using errcode = '42501'; end if;
  if coalesce(current_setting('pis.op', true), '') <> '1' and not pis.puede(new.empresa_id, 'inventario.gestionar') then
    raise exception 'PISOS_PERMISO: solo inventario.gestionar ajusta existencias a mano' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.empresa_id, new.producto_id, new.ubicacion_id, new.lote, new.tono, new.calibre) is distinct from (old.empresa_id, old.producto_id, old.ubicacion_id, old.lote, old.tono, old.calibre) then
    raise exception 'PISOS_EXISTENCIA: el lote no cambia de producto ni de lugar' using errcode = '42501';
  end if;
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists validar on pis.existencias; create trigger validar before insert or update or delete on pis.existencias for each row execute function pis.validar_existencia();
create or replace function pis.validar_producto() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.tipo = 'piso' then new.precio_unidad := round(new.precio_m2 * (1 - new.promo / 100) * new.m2_caja / new.piezas_caja, 2); end if;
  if new.pegamento_id is not null and not exists (select 1 from pis.productos where id = new.pegamento_id and empresa_id = new.empresa_id and tipo = 'accesorio') then
    raise exception 'PISOS_PRODUCTO: el pegamento debe ser un accesorio de la misma empresa' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists validar on pis.productos; create trigger validar before insert or update on pis.productos for each row execute function pis.validar_producto();
drop trigger if exists solo_por_funcion on pis.ventas; create trigger solo_por_funcion before insert or update or delete on pis.ventas for each row execute function pis.solo_por_funcion();
drop trigger if exists solo_por_funcion on pis.venta_lineas; create trigger solo_por_funcion before insert or update or delete on pis.venta_lineas for each row execute function pis.solo_por_funcion();
drop trigger if exists solo_por_funcion on pis.traslados; create trigger solo_por_funcion before insert or update or delete on pis.traslados for each row execute function pis.solo_por_funcion();
drop trigger if exists solo_por_funcion on pis.cierres; create trigger solo_por_funcion before insert or update or delete on pis.cierres for each row execute function pis.solo_por_funcion();

-- ---------- RLS ----------
alter table pis.config enable row level security; alter table pis.ubicaciones enable row level security; alter table pis.productos enable row level security; alter table pis.existencias enable row level security;
alter table pis.ventas enable row level security; alter table pis.venta_lineas enable row level security; alter table pis.traslados enable row level security; alter table pis.cierres enable row level security;
do $p$ declare t text; begin
  for t in select unnest(array['config','ubicaciones','productos','existencias','ventas','venta_lineas','traslados','cierres']) loop
    execute format('drop policy if exists %1$s_sel on pis.%1$s', t); execute format('drop policy if exists %1$s_ins on pis.%1$s', t); execute format('drop policy if exists %1$s_upd on pis.%1$s', t);
  end loop;
end $p$;
-- ver: cualquiera con un rol de Pisos en la empresa
create policy config_sel on pis.config for select to authenticated using (empresa_id = any ((select pis.emp('inventario.ver'))::uuid[]) or empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('reportes.ver'))::uuid[]));
create policy config_upd on pis.config for update to authenticated using (empresa_id = any ((select pis.emp('inventario.gestionar'))::uuid[])) with check (pis.puede(empresa_id, 'inventario.gestionar'));
create policy ubicaciones_sel on pis.ubicaciones for select to authenticated using (empresa_id = any ((select pis.emp('inventario.ver'))::uuid[]) or empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('reportes.ver'))::uuid[]) or empresa_id = any ((select pis.emp('traslados.operar'))::uuid[]));
create policy ubicaciones_ins on pis.ubicaciones for insert to authenticated with check (pis.puede(empresa_id, 'inventario.gestionar'));
create policy ubicaciones_upd on pis.ubicaciones for update to authenticated using (empresa_id = any ((select pis.emp('inventario.gestionar'))::uuid[])) with check (pis.puede(empresa_id, 'inventario.gestionar'));
create policy productos_sel on pis.productos for select to authenticated using (empresa_id = any ((select pis.emp('inventario.ver'))::uuid[]) or empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('reportes.ver'))::uuid[]) or empresa_id = any ((select pis.emp('traslados.operar'))::uuid[]));
create policy productos_ins on pis.productos for insert to authenticated with check (pis.puede(empresa_id, 'inventario.gestionar'));
create policy productos_upd on pis.productos for update to authenticated using (empresa_id = any ((select pis.emp('inventario.gestionar'))::uuid[])) with check (pis.puede(empresa_id, 'inventario.gestionar'));
create policy existencias_sel on pis.existencias for select to authenticated using (empresa_id = any ((select pis.emp('inventario.ver'))::uuid[]) or empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('traslados.operar'))::uuid[]));
create policy existencias_ins on pis.existencias for insert to authenticated with check (pis.puede(empresa_id, 'inventario.gestionar') or pis.puede(empresa_id, 'traslados.operar') or pis.puede(empresa_id, 'venta.vender'));
create policy existencias_upd on pis.existencias for update to authenticated using (empresa_id = any ((select pis.emp('inventario.gestionar'))::uuid[]) or empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('traslados.operar'))::uuid[]))
  with check (pis.puede(empresa_id, 'inventario.gestionar') or pis.puede(empresa_id, 'venta.vender') or pis.puede(empresa_id, 'traslados.operar'));
create policy ventas_sel on pis.ventas for select to authenticated using (empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('reportes.ver'))::uuid[]) or empresa_id = any ((select pis.emp('caja.cerrar'))::uuid[]));
create policy ventas_ins on pis.ventas for insert to authenticated with check (pis.puede(empresa_id, 'venta.vender'));
create policy ventas_upd on pis.ventas for update to authenticated using (empresa_id = any ((select pis.emp('venta.vender'))::uuid[])) with check (pis.puede(empresa_id, 'venta.vender'));
create policy venta_lineas_sel on pis.venta_lineas for select to authenticated using (empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('reportes.ver'))::uuid[]) or empresa_id = any ((select pis.emp('caja.cerrar'))::uuid[]));
create policy venta_lineas_ins on pis.venta_lineas for insert to authenticated with check (pis.puede(empresa_id, 'venta.vender'));
create policy traslados_sel on pis.traslados for select to authenticated using (empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('traslados.operar'))::uuid[]) or empresa_id = any ((select pis.emp('reportes.ver'))::uuid[]));
create policy traslados_ins on pis.traslados for insert to authenticated with check (pis.puede(empresa_id, 'venta.vender') or pis.puede(empresa_id, 'traslados.operar') or pis.puede(empresa_id, 'inventario.gestionar'));
create policy traslados_upd on pis.traslados for update to authenticated using (empresa_id = any ((select pis.emp('venta.vender'))::uuid[]) or empresa_id = any ((select pis.emp('traslados.operar'))::uuid[]))
  with check (pis.puede(empresa_id, 'venta.vender') or pis.puede(empresa_id, 'traslados.operar'));
create policy cierres_sel on pis.cierres for select to authenticated using (empresa_id = any ((select pis.emp('caja.cerrar'))::uuid[]) or empresa_id = any ((select pis.emp('reportes.ver'))::uuid[]));
create policy cierres_ins on pis.cierres for insert to authenticated with check (pis.puede(empresa_id, 'caja.cerrar'));
create policy cierres_upd on pis.cierres for update to authenticated using (empresa_id = any ((select pis.emp('inventario.gestionar'))::uuid[])) with check (pis.puede(empresa_id, 'inventario.gestionar'));

-- ---------- permisos por columna ----------
revoke all on all tables in schema pis from public, anon, authenticated;
grant select on pis.config, pis.ubicaciones, pis.productos, pis.existencias, pis.ventas, pis.venta_lineas, pis.traslados, pis.cierres to authenticated;
grant update (datos) on pis.config to authenticated;
grant insert (empresa_id, codigo, nombre, tipo, zona, orden, activa), update (codigo, nombre, tipo, zona, orden, activa) on pis.ubicaciones to authenticated;
grant insert (empresa_id, tipo, codigo, nombre, categoria, ancho_cm, largo_cm, m2_caja, piezas_caja, kg_caja, precio_m2, costo_m2, promo, unidad, precio_unidad, rinde_m2, minimo_cajas, acabado, uso, pegamento_id, textura, foto_ruta, activo),
  update (codigo, nombre, categoria, ancho_cm, largo_cm, m2_caja, piezas_caja, kg_caja, precio_m2, costo_m2, promo, unidad, precio_unidad, rinde_m2, minimo_cajas, acabado, uso, pegamento_id, textura, foto_ruta, activo) on pis.productos to authenticated;
grant insert (empresa_id, producto_id, ubicacion_id, lote, tono, calibre, unidades, apartadas), update (unidades, apartadas) on pis.existencias to authenticated;
grant insert (empresa_id, ubicacion_id, tipo, numero, estado, fecha, cliente_nit, cliente_nombre, cliente_tel, lista, pago, documento, recibo, descuento_pct, subtotal, descuento, total, apartado, vence, desde_id, vendedor, creado_por),
  update (estado, convertida_en, apartado, subtotal, descuento, total) on pis.ventas to authenticated;
grant insert (empresa_id, venta_id, producto_id, nombre, categoria, unidades, precio, descuento, total, m2, origenes, pendiente) on pis.venta_lineas to authenticated;
grant insert (empresa_id, numero, venta_id, origen_id, destino_id, lineas, estado, motivo, cliente, creado_por), update (estado) on pis.traslados to authenticated;
grant insert (empresa_id, ubicacion_id, fecha, estado, ventas, total, pagos, recibos, facturas, fondo, esperado, contado, diferencia, nota, cerrado_por, cerrado_por_nombre), update (estado) on pis.cierres to authenticated;

-- ---------- operaciones (SECURITY INVOKER: cada paso pasa por la RLS de quien llama) ----------
create or replace function pis.siguiente(p_empresa uuid, p_clave text) returns int language plpgsql set search_path = '' as $$
declare n int; begin
  perform pg_advisory_xact_lock(hashtext('pis.' || p_empresa::text || '.' || p_clave));
  if p_clave = 'venta' then select coalesce(max(numero), 0) + 1 into n from pis.ventas where empresa_id = p_empresa and tipo = 'venta';
  elsif p_clave = 'cotizacion' then select coalesce(max(numero), 0) + 1 into n from pis.ventas where empresa_id = p_empresa and tipo = 'cotizacion';
  elsif p_clave = 'recibo' then select coalesce(max(recibo), 0) + 1 into n from pis.ventas where empresa_id = p_empresa;
  elsif p_clave = 'traslado' then select coalesce(max(numero), 0) + 1 into n from pis.traslados where empresa_id = p_empresa;
  else raise exception 'PISOS_CLAVE'; end if;
  return n;
end $$;

-- Vender o cotizar. p_lineas = [{producto, unidades, origenes:[{existencia, unidades}]}] (pisos); p_accesorios = [{producto, unidades}]; p_cliente = {nit, nombre, tel, lista}.
-- Venta: descuenta cada lote elegido (sin pasar lo disponible = unidades − apartadas), crea un traslado por cada tienda o bodega de origen distinta de esta, y los accesorios salen de aquí.
-- Cotización: guarda los mismos lotes y, si p_apartar, los aparta hasta la fecha de vencimiento. p_desde = cotización que se convierte (libera su apartado).
create or replace function pis.vender(p_empresa uuid, p_ubicacion bigint, p_tipo text, p_lineas jsonb, p_accesorios jsonb, p_cliente jsonb, p_pago text, p_documento text,
  p_descuento numeric default 0, p_vendedor text default '', p_desde bigint default null, p_apartar boolean default false) returns jsonb language plpgsql set search_path = '' as $$
declare cfg jsonb; v_lista text; v_lpct numeric := 0; v_desc numeric := coalesce(p_descuento, 0); v_id bigint; v_num int; v_rec int; l jsonb; o jsonb; pr record; ex record; u int; s int; v_sub numeric := 0; v_lt numeric;
  v_pend int; orig jsonb; v_m2 numeric; t_by jsonb := '{}'::jsonb; k text; v_tr jsonb := '[]'::jsonb; v_tn int; v_ub record; c record; v_tot numeric := 0; v_ld numeric; n_lin int := 0; v_nit text; v_nom text;
begin
  perform set_config('pis.op', '1', true);
  if not pis.puede(p_empresa, 'venta.vender') then raise exception 'PISOS_PERMISO: tu rol no puede vender' using errcode = '42501'; end if;
  if p_tipo not in ('venta', 'cotizacion') then raise exception 'PISOS_TIPO: venta o cotizacion' using errcode = '22023'; end if;
  if p_tipo = 'venta' and not pis.puede(p_empresa, 'caja.cobrar') then raise exception 'PISOS_PERMISO: tu rol no puede cobrar' using errcode = '42501'; end if;
  select id, nombre, tipo into v_ub from pis.ubicaciones where id = p_ubicacion and empresa_id = p_empresa and activa;
  if v_ub.id is null or v_ub.tipo <> 'sucursal' then raise exception 'PISOS_UBICACION: elija una sucursal activa para vender' using errcode = '22023'; end if;
  if p_tipo = 'venta' and exists (select 1 from pis.cierres where ubicacion_id = p_ubicacion and fecha = pis.hoy() and estado = 'cerrado') then raise exception 'PISOS_CERRADO: el día ya se cerró en %; pida al gerente reabrirlo', v_ub.nombre using errcode = '42501'; end if;
  if p_tipo = 'venta' and (coalesce(p_pago, '') not in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito', 'Crédito') or coalesce(p_documento, '') not in ('R', 'F')) then raise exception 'PISOS_PAGO: falta la forma de pago o el documento' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_lineas, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_accesorios, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lineas, '[]'::jsonb)) + jsonb_array_length(coalesce(p_accesorios, '[]'::jsonb)) = 0 then
    raise exception 'PISOS_VACIA: agregue al menos un producto' using errcode = '22023'; end if;
  select datos into cfg from pis.config where empresa_id = p_empresa;
  v_lista := coalesce(nullif(p_cliente ->> 'lista', ''), 'pub');
  select coalesce((x ->> 2)::numeric, 0) into v_lpct from jsonb_array_elements(coalesce(cfg -> 'listas', '[]'::jsonb)) x where x ->> 0 = v_lista;
  v_lpct := coalesce(v_lpct, 0);
  if v_desc < 0 or v_desc > 50 then raise exception 'PISOS_DESCUENTO: descuento no válido' using errcode = '22023'; end if;
  if v_desc > coalesce((cfg ->> 'descuento_max')::numeric, 5) and not pis.puede(p_empresa, 'inventario.gestionar') then raise exception 'PISOS_DESCUENTO: el descuento máximo para vendedor es % %%', coalesce((cfg ->> 'descuento_max')::numeric, 5) using errcode = '42501'; end if;
  v_nit := upper(regexp_replace(coalesce(nullif(trim(p_cliente ->> 'nit'), ''), 'CF'), '[^0-9A-Za-z]', '', 'g')); if v_nit = '' then v_nit := 'CF'; end if;
  v_nom := left(coalesce(nullif(trim(p_cliente ->> 'nombre'), ''), 'Consumidor final'), 120);
  -- cotización que se convierte: se libera su apartado antes de descontar
  if p_desde is not null then
    select * into c from pis.ventas where id = p_desde and empresa_id = p_empresa and tipo = 'cotizacion' for update;
    if c.id is null or c.estado <> 'abierta' then raise exception 'PISOS_COTIZACION: la cotización ya no está abierta' using errcode = '22023'; end if;
    if c.apartado then
      for o in select x from pis.venta_lineas vl, jsonb_array_elements(vl.origenes) x where vl.venta_id = c.id loop
        update pis.existencias set apartadas = greatest(0, apartadas - (o ->> 'unidades')::int) where id = (o ->> 'existencia')::bigint and empresa_id = p_empresa;
      end loop;
    end if;
  end if;
  v_num := pis.siguiente(p_empresa, p_tipo);
  v_rec := case when p_tipo = 'venta' and p_documento = 'R' then pis.siguiente(p_empresa, 'recibo') end;
  insert into pis.ventas (empresa_id, ubicacion_id, tipo, numero, estado, cliente_nit, cliente_nombre, cliente_tel, lista, pago, documento, recibo, descuento_pct, apartado, vence, desde_id, vendedor, creado_por)
  values (p_empresa, p_ubicacion, p_tipo, v_num, case when p_tipo = 'venta' then 'cobrada' else 'abierta' end, v_nit, v_nom, left(regexp_replace(coalesce(p_cliente ->> 'tel', ''), '[^0-9+ ]', '', 'g'), 20), v_lista,
    case when p_tipo = 'venta' then p_pago else '' end, case when p_tipo = 'venta' then p_documento else '' end, v_rec, v_desc, p_tipo = 'cotizacion' and coalesce(p_apartar, false),
    case when p_tipo = 'cotizacion' then pis.hoy() + coalesce((cfg ->> 'apartado_dias')::int, 3) end, p_desde, left(coalesce(p_vendedor, ''), 60), auth.uid())
  returning id into v_id;
  -- pisos
  for l in select * from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    select * into pr from pis.productos where id = (l ->> 'producto')::bigint and empresa_id = p_empresa and tipo = 'piso' and activo;
    if pr.id is null then raise exception 'PISOS_PRODUCTO: producto no disponible' using errcode = '22023'; end if;
    u := (l ->> 'unidades')::int; if u is null or u <= 0 or u > 100000 then raise exception 'PISOS_UNIDADES: unidades no válidas' using errcode = '22023'; end if;
    s := 0; orig := '[]'::jsonb;
    for o in select * from jsonb_array_elements(coalesce(l -> 'origenes', '[]'::jsonb)) loop
      select * into ex from pis.existencias where id = (o ->> 'existencia')::bigint and empresa_id = p_empresa and producto_id = pr.id for update;
      if ex.id is null then raise exception 'PISOS_LOTE: el lote elegido no existe' using errcode = '22023'; end if;
      if (o ->> 'unidades')::int <= 0 then continue; end if;
      if ex.unidades - ex.apartadas < (o ->> 'unidades')::int then raise exception 'PISOS_EXISTENCIA: en % solo hay % unidades disponibles del lote %', (select nombre from pis.ubicaciones where id = ex.ubicacion_id), ex.unidades - ex.apartadas, ex.lote using errcode = '23514'; end if;
      if p_tipo = 'venta' then update pis.existencias set unidades = unidades - (o ->> 'unidades')::int where id = ex.id;
      elsif coalesce(p_apartar, false) then update pis.existencias set apartadas = apartadas + (o ->> 'unidades')::int where id = ex.id; end if;
      s := s + (o ->> 'unidades')::int;
      orig := orig || jsonb_build_array(jsonb_build_object('existencia', ex.id, 'ubicacion', ex.ubicacion_id, 'lote', ex.lote, 'tono', ex.tono, 'calibre', ex.calibre, 'unidades', (o ->> 'unidades')::int));
      if p_tipo = 'venta' and ex.ubicacion_id <> p_ubicacion then
        k := ex.ubicacion_id::text;
        t_by := jsonb_set(t_by, array[k], coalesce(t_by -> k, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('producto', pr.id, 'nombre', pr.nombre, 'existencia', ex.id, 'lote', ex.lote, 'tono', ex.tono, 'calibre', ex.calibre, 'unidades', (o ->> 'unidades')::int)));
      end if;
    end loop;
    if s > u then raise exception 'PISOS_ORIGEN: los lotes suman más unidades que la línea' using errcode = '22023'; end if;
    v_pend := u - s;
    v_lt := round(pr.precio_unidad * (1 - v_lpct / 100), 2);
    v_m2 := round(u * pr.m2_caja / pr.piezas_caja, 3);
    v_ld := round(u * v_lt * v_desc / 100, 2);
    insert into pis.venta_lineas (empresa_id, venta_id, producto_id, nombre, categoria, unidades, precio, descuento, total, m2, origenes, pendiente)
    values (p_empresa, v_id, pr.id, pr.nombre, pr.categoria, u, v_lt, v_ld, round(u * v_lt, 2) - v_ld, v_m2, orig, v_pend);
    v_sub := v_sub + round(u * v_lt, 2); v_tot := v_tot + round(u * v_lt, 2) - v_ld; n_lin := n_lin + 1;
  end loop;
  -- accesorios: salen de esta sucursal si se lleva control de su existencia
  for l in select * from jsonb_array_elements(coalesce(p_accesorios, '[]'::jsonb)) loop
    select * into pr from pis.productos where id = (l ->> 'producto')::bigint and empresa_id = p_empresa and tipo = 'accesorio' and activo;
    if pr.id is null then raise exception 'PISOS_PRODUCTO: accesorio no disponible' using errcode = '22023'; end if;
    u := (l ->> 'unidades')::int; if u is null or u <= 0 or u > 100000 then raise exception 'PISOS_UNIDADES: unidades no válidas' using errcode = '22023'; end if;
    orig := '[]'::jsonb;
    if p_tipo = 'venta' then
      select * into ex from pis.existencias where empresa_id = p_empresa and producto_id = pr.id and ubicacion_id = p_ubicacion and lote = '' and tono = '' and calibre = '' for update;
      if ex.id is not null then
        if ex.unidades - ex.apartadas < u then raise exception 'PISOS_EXISTENCIA: solo hay % de «%» en esta sucursal', ex.unidades - ex.apartadas, pr.nombre using errcode = '23514'; end if;
        update pis.existencias set unidades = unidades - u where id = ex.id;
        orig := jsonb_build_array(jsonb_build_object('existencia', ex.id, 'ubicacion', p_ubicacion, 'unidades', u));
      end if;
    end if;
    v_lt := round(pr.precio_unidad * (1 - v_lpct / 100), 2); v_ld := round(u * v_lt * v_desc / 100, 2);
    insert into pis.venta_lineas (empresa_id, venta_id, producto_id, nombre, categoria, unidades, precio, descuento, total, m2, origenes, pendiente)
    values (p_empresa, v_id, pr.id, pr.nombre, 'Accesorio', u, v_lt, v_ld, round(u * v_lt, 2) - v_ld, 0, orig, 0);
    v_sub := v_sub + round(u * v_lt, 2); v_tot := v_tot + round(u * v_lt, 2) - v_ld; n_lin := n_lin + 1;
  end loop;
  if v_tot <= 0 then raise exception 'PISOS_TOTAL: el total debe ser mayor que cero' using errcode = '22023'; end if;
  update pis.ventas set subtotal = v_sub, descuento = v_sub - v_tot, total = v_tot where id = v_id;
  -- traslados para completar la venta desde otras tiendas o bodegas
  for k in select jsonb_object_keys(t_by) loop
    v_tn := pis.siguiente(p_empresa, 'traslado');
    insert into pis.traslados (empresa_id, numero, venta_id, origen_id, destino_id, lineas, estado, motivo, cliente, creado_por)
    values (p_empresa, v_tn, v_id, k::bigint, p_ubicacion, t_by -> k, 'prep', 'Completar venta', v_nom, auth.uid());
    v_tr := v_tr || jsonb_build_array(jsonb_build_object('numero', v_tn, 'origen', k::bigint, 'unidades', (select sum((x ->> 'unidades')::int) from jsonb_array_elements(t_by -> k) x)));
  end loop;
  if p_desde is not null then update pis.ventas set estado = 'convertida', convertida_en = v_id, apartado = false where id = p_desde; end if;
  return jsonb_build_object('id', v_id, 'tipo', p_tipo, 'numero', v_num, 'recibo', v_rec, 'total', v_tot, 'subtotal', v_sub, 'lineas', n_lin, 'traslados', v_tr);
end $$;

-- Liberar el apartado de una cotización abierta (vencida o que el cliente no quiso)
create or replace function pis.cotizacion_liberar(p_venta bigint) returns void language plpgsql set search_path = '' as $$
declare c record; o jsonb; begin
  perform set_config('pis.op', '1', true);
  select * into c from pis.ventas where id = p_venta and tipo = 'cotizacion' for update;
  if c.id is null then raise exception 'PISOS_COTIZACION: no encontrada' using errcode = 'P0002'; end if;
  if not pis.puede(c.empresa_id, 'venta.vender') then raise exception 'PISOS_PERMISO: tu rol no puede vender' using errcode = '42501'; end if;
  if c.estado <> 'abierta' then return; end if;
  if c.apartado then
    for o in select x from pis.venta_lineas vl, jsonb_array_elements(vl.origenes) x where vl.venta_id = c.id loop
      update pis.existencias set apartadas = greatest(0, apartadas - (o ->> 'unidades')::int) where id = (o ->> 'existencia')::bigint and empresa_id = c.empresa_id;
    end loop;
  end if;
  update pis.ventas set estado = 'liberada', apartado = false where id = c.id;
end $$;

-- Pedir producto a otra tienda o bodega (reposición): p_lineas = [{existencia, unidades}]; sale al marcar «cam» y entra al destino al marcar «rec»
create or replace function pis.traslado_pedir(p_empresa uuid, p_destino bigint, p_lineas jsonb, p_motivo text default 'Reposición') returns jsonb language plpgsql set search_path = '' as $$
declare l jsonb; ex record; v_or bigint; lin jsonb := '[]'::jsonb; v_n int; begin
  perform set_config('pis.op', '1', true);
  if not (pis.puede(p_empresa, 'venta.vender') or pis.puede(p_empresa, 'traslados.operar') or pis.puede(p_empresa, 'inventario.gestionar')) then raise exception 'PISOS_PERMISO: tu rol no pide traslados' using errcode = '42501'; end if;
  if not exists (select 1 from pis.ubicaciones where id = p_destino and empresa_id = p_empresa and activa) then raise exception 'PISOS_UBICACION: destino no válido' using errcode = '22023'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    select e.*, p.nombre into ex from pis.existencias e join pis.productos p on p.id = e.producto_id where e.id = (l ->> 'existencia')::bigint and e.empresa_id = p_empresa;
    if ex.id is null or (l ->> 'unidades')::int <= 0 or (l ->> 'unidades')::int > ex.unidades - ex.apartadas then raise exception 'PISOS_EXISTENCIA: revise las unidades del lote' using errcode = '23514'; end if;
    if v_or is null then v_or := ex.ubicacion_id; elsif v_or <> ex.ubicacion_id then raise exception 'PISOS_ORIGEN: un traslado sale de un solo lugar' using errcode = '22023'; end if;
    lin := lin || jsonb_build_array(jsonb_build_object('producto', ex.producto_id, 'nombre', ex.nombre, 'existencia', ex.id, 'lote', ex.lote, 'tono', ex.tono, 'calibre', ex.calibre, 'unidades', (l ->> 'unidades')::int));
  end loop;
  if v_or is null then raise exception 'PISOS_VACIA: sin líneas' using errcode = '22023'; end if;
  v_n := pis.siguiente(p_empresa, 'traslado');
  insert into pis.traslados (empresa_id, numero, venta_id, origen_id, destino_id, lineas, estado, motivo, creado_por) values (p_empresa, v_n, null, v_or, p_destino, lin, 'prep', left(coalesce(p_motivo, 'Reposición'), 80), auth.uid());
  return jsonb_build_object('numero', v_n);
end $$;

-- Avanzar un traslado: prep → cam (sale) → rec (llegó) → ent (entregado al cliente, solo si es de una venta)
create or replace function pis.traslado_estado(p_traslado bigint, p_estado text) returns void language plpgsql set search_path = '' as $$
declare t record; l jsonb; ex record; d bigint; begin
  perform set_config('pis.op', '1', true);
  select * into t from pis.traslados where id = p_traslado for update;
  if t.id is null then raise exception 'PISOS_TRASLADO: no encontrado' using errcode = 'P0002'; end if;
  if not (pis.puede(t.empresa_id, 'traslados.operar') or pis.puede(t.empresa_id, 'venta.vender')) then raise exception 'PISOS_PERMISO: tu rol no mueve traslados' using errcode = '42501'; end if;
  if not ((t.estado = 'prep' and p_estado = 'cam') or (t.estado = 'cam' and p_estado = 'rec') or (t.estado = 'rec' and p_estado = 'ent' and t.venta_id is not null)) then
    raise exception 'PISOS_TRASLADO: paso no válido % → %', t.estado, p_estado using errcode = '23514'; end if;
  if t.venta_id is null and p_estado = 'cam' then   -- reposición: sale del origen al cargar
    for l in select * from jsonb_array_elements(t.lineas) loop
      select * into ex from pis.existencias where id = (l ->> 'existencia')::bigint and empresa_id = t.empresa_id for update;
      if ex.unidades - ex.apartadas < (l ->> 'unidades')::int then raise exception 'PISOS_EXISTENCIA: ya no alcanza el lote % para este traslado', ex.lote using errcode = '23514'; end if;
      update pis.existencias set unidades = unidades - (l ->> 'unidades')::int where id = ex.id;
    end loop;
  elsif t.venta_id is null and p_estado = 'rec' then   -- reposición: entra al destino con el mismo lote, tono y calibre
    for l in select * from jsonb_array_elements(t.lineas) loop
      select id into d from pis.existencias where empresa_id = t.empresa_id and producto_id = (l ->> 'producto')::bigint and ubicacion_id = t.destino_id and lote = coalesce(l ->> 'lote', '') and tono = coalesce(l ->> 'tono', '') and calibre = coalesce(l ->> 'calibre', '');
      if d is null then insert into pis.existencias (empresa_id, producto_id, ubicacion_id, lote, tono, calibre, unidades) values (t.empresa_id, (l ->> 'producto')::bigint, t.destino_id, coalesce(l ->> 'lote', ''), coalesce(l ->> 'tono', ''), coalesce(l ->> 'calibre', ''), (l ->> 'unidades')::int);
      else update pis.existencias set unidades = unidades + (l ->> 'unidades')::int where id = d; end if;
    end loop;
  end if;
  update pis.traslados set estado = p_estado where id = t.id;
end $$;

-- Cierre del día de una sucursal: lo calcula el servidor con las ventas de hoy (hora de Guatemala); una vez cerrado no se vende más ese día ahí
create or replace function pis.cierre_cerrar(p_empresa uuid, p_ubicacion bigint, p_fondo numeric, p_contado numeric, p_nota text default '', p_nombre text default '') returns jsonb language plpgsql set search_path = '' as $$
declare v_pag jsonb; v_n int; v_t numeric; v_ef numeric; v_r int; v_f int; v_esp numeric; v_dif numeric; v_id bigint; begin
  perform set_config('pis.op', '1', true);
  if not pis.puede(p_empresa, 'caja.cerrar') then raise exception 'PISOS_PERMISO: tu rol no hace cierres' using errcode = '42501'; end if;
  if not exists (select 1 from pis.ubicaciones where id = p_ubicacion and empresa_id = p_empresa and tipo = 'sucursal') then raise exception 'PISOS_UBICACION: elija una sucursal' using errcode = '22023'; end if;
  if exists (select 1 from pis.cierres where ubicacion_id = p_ubicacion and fecha = pis.hoy() and estado = 'cerrado') then raise exception 'PISOS_CIERRE: el día ya está cerrado en esta sucursal' using errcode = '23505'; end if;
  if p_fondo is null or p_fondo < 0 or p_contado is null or p_contado < 0 then raise exception 'PISOS_CIERRE: revise el fondo y lo contado' using errcode = '22023'; end if;
  select count(*), coalesce(sum(total), 0), coalesce(sum(total) filter (where pago = 'Efectivo'), 0), count(*) filter (where documento = 'R'), count(*) filter (where documento = 'F'),
    jsonb_build_object('Efectivo', coalesce(sum(total) filter (where pago = 'Efectivo'), 0), 'Tarjeta', coalesce(sum(total) filter (where pago = 'Tarjeta'), 0), 'Transferencia', coalesce(sum(total) filter (where pago = 'Transferencia'), 0),
      'Depósito', coalesce(sum(total) filter (where pago = 'Depósito'), 0), 'Crédito', coalesce(sum(total) filter (where pago = 'Crédito'), 0))
    into v_n, v_t, v_ef, v_r, v_f, v_pag from pis.ventas where empresa_id = p_empresa and ubicacion_id = p_ubicacion and tipo = 'venta' and fecha = pis.hoy();
  v_esp := p_fondo + v_ef; v_dif := round(p_contado - v_esp, 2);
  if abs(v_dif) >= 0.01 and length(trim(coalesce(p_nota, ''))) < 3 then raise exception 'PISOS_CIERRE: la caja no cuadra; escriba una nota' using errcode = '22023'; end if;
  insert into pis.cierres (empresa_id, ubicacion_id, fecha, ventas, total, pagos, recibos, facturas, fondo, esperado, contado, diferencia, nota, cerrado_por, cerrado_por_nombre)
  values (p_empresa, p_ubicacion, pis.hoy(), v_n, v_t, v_pag, v_r, v_f, p_fondo, v_esp, p_contado, v_dif, left(trim(coalesce(p_nota, '')), 200), auth.uid(), left(coalesce(p_nombre, ''), 60)) returning id into v_id;
  return jsonb_build_object('id', v_id, 'ventas', v_n, 'total', v_t, 'esperado', v_esp, 'diferencia', v_dif);
exception when unique_violation then raise exception 'PISOS_CIERRE: el día ya está cerrado en esta sucursal' using errcode = '23505';
end $$;
-- Reabrir el día (solo gerente): el cierre queda en la historia como «reabierto»
create or replace function pis.cierre_reabrir(p_cierre bigint) returns void language plpgsql set search_path = '' as $$
declare c record; begin
  perform set_config('pis.op', '1', true);
  select * into c from pis.cierres where id = p_cierre;
  if c.id is null then raise exception 'PISOS_CIERRE: no encontrado' using errcode = 'P0002'; end if;
  if not pis.puede(c.empresa_id, 'inventario.gestionar') then raise exception 'PISOS_PERMISO: solo el gerente reabre un día' using errcode = '42501'; end if;
  update pis.cierres set estado = 'reabierto' where id = c.id and estado = 'cerrado';
end $$;

-- Resumen para el Inicio del gerente: UNA consulta por período; el filtro tipo Excel se hace en el teléfono o la PC con estas filas agregadas
create or replace function pis.resumen(p_empresa uuid, p_desde date, p_hasta date) returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if not pis.puede(p_empresa, 'reportes.ver') then raise exception 'PISOS_PERMISO: tu rol no ve reportes' using errcode = '42501'; end if;
  if p_hasta < p_desde or p_hasta - p_desde > 400 then raise exception 'PISOS_RANGO: el período es de hasta 400 días' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('f', f, 's', s, 'v', v, 'c', c, 'p', p, 'pg', pg, 'd', d, 'n', n, 'u', u, 't', t)) from (
    -- n = ventas (tickets) repartidas entre sus líneas: sumar n de cualquier grupo da el número exacto de ventas
    select f, s, v, c, p, pg, d, round(sum(1.0 / nl), 4) as n, sum(u) as u, sum(t) as t from (
      select v.fecha as f, v.ubicacion_id as s, v.vendedor as v, l.categoria as c, l.producto_id as p, v.pago as pg, v.documento as d, l.unidades as u, l.total as t, count(*) over (partition by v.id) as nl
        from pis.ventas v join pis.venta_lineas l on l.venta_id = v.id
       where v.empresa_id = p_empresa and v.tipo = 'venta' and v.fecha between p_desde and p_hasta) x
     group by 1, 2, 3, 4, 5, 6, 7) q), '[]'::jsonb);
end $$;

-- Datos de ejemplo para empezar (solo si la empresa aún no tiene productos): Sucursal 1–5, Bodega 1–4, 9 pisos, 6 accesorios y existencias
create or replace function pis.cargar_ejemplo(p_empresa uuid) returns jsonb language plpgsql set search_path = '' as $$
declare i int; u bigint[] := '{}'; b bigint[] := '{}'; v bigint; a jsonb; p jsonb; pid bigint; acc jsonb := '{}'::jsonb; n int := 0; begin
  if not pis.puede(p_empresa, 'inventario.gestionar') then raise exception 'PISOS_PERMISO: solo el gerente carga datos de ejemplo' using errcode = '42501'; end if;
  if exists (select 1 from pis.productos where empresa_id = p_empresa) then raise exception 'PISOS_EJEMPLO: la empresa ya tiene productos' using errcode = '22023'; end if;
  for i in 1..5 loop
    insert into pis.ubicaciones (empresa_id, codigo, nombre, tipo, orden) values (p_empresa, 'S' || i, 'Sucursal ' || i, 'sucursal', i) on conflict (empresa_id, codigo) do update set nombre = excluded.nombre returning id into v; u := u || v;
  end loop;
  for i in 1..4 loop
    insert into pis.ubicaciones (empresa_id, codigo, nombre, tipo, orden) values (p_empresa, 'B' || i, 'Bodega ' || i, 'bodega', 10 + i) on conflict (empresa_id, codigo) do update set nombre = excluded.nombre returning id into v; b := b || v;
  end loop;
  for a in select * from jsonb_array_elements('[["A1","Pegamento para porcelanato","saco 20 kg",85,3.5],["A2","Pegapiso para cerámica","saco 20 kg",55,4.5],["A3","Boquilla (junta) color a juego","bolsa 2 kg",38,null],["A4","Zócalo a juego 8 × 60 cm","pieza",18,null],["A5","Niveladores (clips y cuñas)","bolsa 100",95,null],["A6","Base de espuma para SPC","rollo 10 m²",120,null]]'::jsonb) loop
    insert into pis.productos (empresa_id, tipo, codigo, nombre, categoria, unidad, precio_unidad, rinde_m2) values (p_empresa, 'accesorio', a ->> 0, a ->> 1, 'Accesorio', a ->> 2, (a ->> 3)::numeric, (a ->> 4)::numeric) returning id into pid;
    acc := acc || jsonb_build_object(a ->> 0, pid);
    insert into pis.existencias (empresa_id, producto_id, ubicacion_id, unidades) select p_empresa, pid, x, case when x = any (b) then 200 else 40 end from unnest(u || b) x;
  end loop;
  for p in select * from jsonb_array_elements('[["PO-6060-CAR","Porcelanato Carrara Blanco","Porcelanato",60,60,1.44,4,32,145,96,0,40,"Brillante rectificado","Piso y pared · interior","A1","carrara"],["CE-2060-ROB","Cerámica Roble Natural","Tipo madera",20,60,1.44,12,24,89,58,10,50,"Mate","Piso · interior","A2","roble"],["CE-4545-GRC","Cerámica Gris Cemento","Cerámica",45,45,2.03,10,30,69,44,0,40,"Mate","Piso · interior","A2","cemento"],["PO-60120-CAL","Porcelanato Calacatta Oro","Porcelanato",60,120,1.44,2,34,235,158,0,20,"Pulido rectificado","Piso y pared · interior","A1","calacatta"],["AZ-3060-BLA","Azulejo Blanco Brillante","Pared",30,60,1.62,9,20,75,47,0,60,"Brillante","Pared · baños y cocinas","A2","azulejo"],["EX-4545-TER","Exterior Terracota Antideslizante","Exterior",45,45,2.03,10,31,79,50,0,30,"Antideslizante R11","Piso · exterior y cocheras","A2","terracota"],["VI-18122-NOG","Vinílico SPC Nogal (click)","Vinílico",18,122,2.2,10,22,165,112,0,20,"Texturizado","Piso · interior, sin pegamento",null,"nogal"],["PO-100-ART","Porcelanato Concreto Ártico","Porcelanato",100,100,3,3,66,199,134,0,30,"Mate rectificado","Piso · interior y comercial","A1","artico"],["CE-3333-HUE","Cerámica Hueso Rústico","Cerámica",33,33,1.53,14,23,49.95,31,0,60,"Rústico","Piso · interior","A2","hueso"]]'::jsonb) loop
    insert into pis.productos (empresa_id, tipo, codigo, nombre, categoria, ancho_cm, largo_cm, m2_caja, piezas_caja, kg_caja, precio_m2, costo_m2, promo, minimo_cajas, acabado, uso, pegamento_id, textura)
    values (p_empresa, 'piso', p ->> 0, p ->> 1, p ->> 2, (p ->> 3)::numeric, (p ->> 4)::numeric, (p ->> 5)::numeric, (p ->> 6)::int, (p ->> 7)::numeric, (p ->> 8)::numeric, (p ->> 9)::numeric, (p ->> 10)::numeric, (p ->> 11)::int, p ->> 12, p ->> 13, (acc ->> (p ->> 14))::bigint, p ->> 15) returning id into pid;
    n := n + 1;
    -- existencias de ejemplo: un lote principal en Sucursal 1, una bodega y algunas sucursales
    insert into pis.existencias (empresa_id, producto_id, ubicacion_id, lote, tono, calibre, unidades) values
      (p_empresa, pid, u[1], '2411', 'A', '1', ((p ->> 6)::int) * (6 + n)), (p_empresa, pid, b[1], '2411', 'A', '1', ((p ->> 6)::int) * (25 + n * 3)),
      (p_empresa, pid, u[2 + n % 4], '2411', 'A', '1', ((p ->> 6)::int) * (3 + n % 4)), (p_empresa, pid, b[1 + n % 4], '2408', 'B', '2', ((p ->> 6)::int) * (10 + n))
    on conflict (producto_id, ubicacion_id, lote, tono, calibre) do update set unidades = pis.existencias.unidades + excluded.unidades;
  end loop;
  return jsonb_build_object('ubicaciones', 9, 'pisos', n, 'accesorios', 6);
end $$;

-- Aprovisionamiento por empresa: lo llama CORE al activar el módulo; idempotente; no toca datos existentes.
create or replace function pis.provisionar_empresa(p_empresa uuid) returns void language sql as $$ insert into pis.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing $$;

revoke all on all functions in schema pis from public, anon;
revoke all on function pis.provisionar_empresa(uuid), pis.tocar(), pis.solo_por_funcion(), pis.validar_existencia(), pis.validar_producto() from authenticated;
grant execute on function pis.emp(text), pis.puede(uuid, text), pis.hoy(), pis.siguiente(uuid, text), pis.vender(uuid, bigint, text, jsonb, jsonb, jsonb, text, text, numeric, text, bigint, boolean), pis.cotizacion_liberar(bigint),
  pis.traslado_pedir(uuid, bigint, jsonb, text), pis.traslado_estado(bigint, text), pis.cierre_cerrar(uuid, bigint, numeric, numeric, text, text), pis.cierre_reabrir(bigint),
  pis.resumen(uuid, date, date), pis.cargar_ejemplo(uuid) to authenticated;
-- ====== catálogo de CORE (solo si el módulo aún no está registrado) ======
do $m$ begin
  if not exists (select 1 from core.modulos where codigo = 'pisos') then perform core.registrar_manifiesto($j${"modulo":"pisos","nombre":"NEXA Pisos","descripcion":"Venta de pisos y cerámica: calculadora por unidades, existencias por sucursal y bodega, cierre del día y factura","version_api":1,"estado":"beta","permisos":[{"codigo":"venta.vender","descripcion":"Cotizar y vender (calculadora, catálogo y existencias)"},{"codigo":"caja.cobrar","descripcion":"Cobrar y emitir recibo o factura"},{"codigo":"caja.cerrar","descripcion":"Hacer el cierre del día de su sucursal"},{"codigo":"inventario.ver","descripcion":"Ver catálogo y existencias"},{"codigo":"traslados.operar","descripcion":"Preparar, enviar y recibir traslados entre tiendas"},{"codigo":"inventario.gestionar","descripcion":"Productos, precios, existencias, sucursales, bodegas y ajustes","sensible":true},{"codigo":"reportes.ver","descripcion":"Ver ventas de todas las sucursales con filtros"}],"roles":[{"codigo":"gerente","nombre":"Gerente general","permisos":["venta.vender","caja.cobrar","caja.cerrar","inventario.ver","traslados.operar","inventario.gestionar","reportes.ver"]},{"codigo":"vendedor","nombre":"Vendedor","permisos":["venta.vender","caja.cobrar","caja.cerrar","inventario.ver"]},{"codigo":"bodega","nombre":"Bodega","permisos":["inventario.ver","traslados.operar"]},{"codigo":"lector","nombre":"Lector","permisos":["inventario.ver","reportes.ver"]}],"eventos":[{"tipo":"pisos_venta_cobrada","descripcion":"Se cobró una venta de pisos"}],"hospedaje":"local","esquema":"pis","provisionador":"pis.provisionar_empresa"}$j$::jsonb); end if;
end $m$;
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
do $rv$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pis' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de pis sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'pis' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de pis (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pis' and (p.prosecdef or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de pis DEFINER o ejecutables por anon', n; end if;
  if has_schema_privilege('anon', 'pis', 'usage') then raise exception 'DESHECHO: anon puede usar el esquema pis'; end if;
  if not exists (select 1 from core.modulos where codigo = 'pisos' and esquema = 'pis') then raise exception 'DESHECHO: el módulo pisos no quedó en el catálogo'; end if;
end $rv$;
commit;
select jsonb_build_object('paso', 'pisos_pi00_base',
  'tablas_pis', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pis' and c.relkind = 'r'),
  'funciones_pis', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pis'),
  'roles_pisos', (select count(*) from core.roles where modulo = 'pisos' and empresa_id is null),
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
)) as core_verificar_fase0 from m) z)) as pisos_pi00_base;
