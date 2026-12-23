-- NEXA POS · P00–P02 (esquema «pos»: catálogo, inventario con mínimo y máximo, ventas con pago mixto, créditos con recordatorios y avisos). GENERADO por pos/herramientas/generar_auto.py desde las migraciones probadas. NO EDITAR A MANO.
-- Módulo LOCAL de NEXA CORE: no toca public (Planes de Acción), hot (Hotel), res (Restaurantes), pis (Pisos), her (Herrería) ni FEL. Registra el módulo «pos» en el catálogo de CORE si no existe; nadie ve datos hasta que el administrador maestro lo active para una empresa y asigne roles.
-- Una transacción; lock_timeout 5 s; si cualquier comprobación falla (CORE ausente, verificación de CORE, cambio en public, tabla sin RLS, permiso de anon, función DEFINER), todo se deshace.
-- Reversión: pos/migraciones/P_reversion.sql (renombra el esquema a pos_respaldo_AAAAMMDDHHMI, no borra nada). La Data API necesita además exponer el esquema «pos» (paso manual en el Dashboard).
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
-- ====== P00_catalogo_inventario ======
-- NEXA POS · P00 · esquema base del módulo LOCAL de punto de venta sobre NEXA CORE (mismo proyecto de Supabase, esquema propio «pos»).
-- Catálogo (tiendas, categorías, proveedores, productos), inventario por movimientos (kardex inmutable) y regla de mínimo y máximo.
-- No duplica CORE: personas, empresas, roles y permisos vienen de CORE (core_rls). Reglas: empresa_id en toda tabla; RLS con (select core_rls.empresas_con(...));
-- permisos explícitos; funciones SECURITY INVOKER; nada se borra (se desactiva); el kardex no se edita; existencias = suma del kardex (vista security_invoker).
-- Mínimo = venta diaria × (días de entrega + días de seguridad); máximo = mínimo + venta diaria × días de cobertura (7, 15 o 30). Venta diaria = últimos 30 días.
create schema if not exists pos;
revoke all on schema pos from public, anon; grant usage on schema pos to authenticated;

create or replace function pos.tocar_actualizado() returns trigger language plpgsql set search_path = '' as $$ begin new.actualizado_en := now(); return new; end $$;
create or replace function pos.hoy() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'America/Guatemala')::date $$;

-- configuración por empresa
create table if not exists pos.config (empresa_id uuid primary key,
  datos jsonb not null default '{"moneda":"GTQ","iva":12,"cobertura_dias":7,"seguridad_dias":3,"plazos":[8,15,30,45,60],"recordatorios":{"d15":true,"a3":true,"a2":true,"d0":true,"vencido_cada":7},"limite":"autorizar","vencidos":"bloquear","vender_sin_existencia":true}'::jsonb,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now());
alter table pos.config enable row level security;
drop policy if exists config_sel on pos.config; drop policy if exists config_upd on pos.config;
create policy config_sel on pos.config for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'catalogo.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'credito.ver'))::uuid[]));
create policy config_upd on pos.config for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'config.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'inventario.parametros'))::uuid[])) with check (core_rls.puede(empresa_id, 'pos', 'config.gestionar') or core_rls.puede(empresa_id, 'pos', 'inventario.parametros'));
drop trigger if exists config_tocar on pos.config; create trigger config_tocar before update on pos.config for each row execute function pos.tocar_actualizado();
-- quien solo tiene inventario.parametros (p. ej. encargado) cambia únicamente la cobertura y los días de seguridad del mínimo y máximo
create or replace function pos.proteger_config() returns trigger language plpgsql set search_path = '' as $$
begin
  if not core_rls.puede(old.empresa_id, 'pos', 'config.gestionar') and (new.datos - 'cobertura_dias' - 'seguridad_dias') is distinct from (old.datos - 'cobertura_dias' - 'seguridad_dias') then
    raise exception 'POS_SIN_PERMISO: solo el administrador cambia plazos, recordatorios y reglas de crédito' using errcode = '42501'; end if;
  if coalesce((new.datos ->> 'cobertura_dias')::int, 7) not between 1 and 120 or coalesce((new.datos ->> 'seguridad_dias')::int, 3) not between 0 and 60 then
    raise exception 'POS_CONFIG: la cobertura va de 1 a 120 días y la seguridad de 0 a 60' using errcode = '23514'; end if;
  return new;
end $$;
drop trigger if exists config_proteger on pos.config; create trigger config_proteger before update on pos.config for each row execute function pos.proteger_config();

-- tiendas, categorías y proveedores
create table if not exists pos.tiendas (id bigint generated always as identity primary key, empresa_id uuid not null, nombre text not null check (length(btrim(nombre)) between 1 and 80), activo boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, nombre), unique (empresa_id, id));
create table if not exists pos.categorias (id bigint generated always as identity primary key, empresa_id uuid not null, nombre text not null check (length(btrim(nombre)) between 1 and 60), activo boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, nombre), unique (empresa_id, id));
create table if not exists pos.proveedores (id bigint generated always as identity primary key, empresa_id uuid not null, nombre text not null check (length(btrim(nombre)) between 1 and 100), telefono text check (telefono is null or length(telefono) <= 30),
  dias_entrega int not null default 3 check (dias_entrega between 0 and 120), activo boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, nombre), unique (empresa_id, id));

-- productos (precio con IVA incluido; el costo es por unidad de venta)
create table if not exists pos.productos (
  id bigint generated always as identity primary key, empresa_id uuid not null, codigo text not null check (length(btrim(codigo)) between 1 and 40), nombre text not null check (length(btrim(nombre)) between 1 and 120),
  unidad text not null default 'unidad' check (length(btrim(unidad)) between 1 and 20), categoria_id bigint, proveedor_id bigint,
  costo numeric(12,2) not null default 0 check (costo >= 0), precio numeric(12,2) not null check (precio >= 0), iva_incluido boolean not null default true,
  dias_entrega int check (dias_entrega is null or dias_entrega between 0 and 120), minimo_manual numeric(12,2) check (minimo_manual is null or minimo_manual >= 0), maximo_manual numeric(12,2) check (maximo_manual is null or maximo_manual >= 0),
  activo boolean not null default true, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, codigo), unique (empresa_id, id),
  foreign key (empresa_id, categoria_id) references pos.categorias (empresa_id, id), foreign key (empresa_id, proveedor_id) references pos.proveedores (empresa_id, id),
  check (minimo_manual is null or maximo_manual is null or maximo_manual >= minimo_manual));
create index if not exists productos_empresa_idx on pos.productos (empresa_id, actualizado_en desc);
create index if not exists tiendas_empresa_idx on pos.tiendas (empresa_id, actualizado_en desc);
create index if not exists categorias_empresa_idx on pos.categorias (empresa_id, actualizado_en desc);
create index if not exists proveedores_empresa_idx on pos.proveedores (empresa_id, actualizado_en desc);
do $$ declare t text; begin foreach t in array array['tiendas','categorias','proveedores','productos'] loop
  execute format('drop trigger if exists %1$s_tocar on pos.%1$s; create trigger %1$s_tocar before update on pos.%1$s for each row execute function pos.tocar_actualizado()', t);
  execute format('alter table pos.%I enable row level security', t);
  execute format('drop policy if exists %1$s_sel on pos.%1$s; drop policy if exists %1$s_ins on pos.%1$s; drop policy if exists %1$s_upd on pos.%1$s', t);
  execute format('create policy %1$s_sel on pos.%1$s for select to authenticated using (empresa_id = any ((select core_rls.empresas_con(''pos'', ''catalogo.ver''))::uuid[]) or empresa_id = any ((select core_rls.empresas_con(''pos'', ''ventas.ver''))::uuid[]))', t);
  execute format('create policy %1$s_ins on pos.%1$s for insert to authenticated with check (core_rls.puede(empresa_id, ''pos'', ''catalogo.gestionar''))', t);
  execute format('create policy %1$s_upd on pos.%1$s for update to authenticated using (empresa_id = any ((select core_rls.empresas_con(''pos'', ''catalogo.gestionar''))::uuid[])) with check (core_rls.puede(empresa_id, ''pos'', ''catalogo.gestionar''))', t);
end loop; end $$;

-- kardex: cada entrada o salida de inventario; no se edita ni se borra (una corrección es otro movimiento)
create table if not exists pos.kardex (
  id bigint generated always as identity primary key, empresa_id uuid not null, tienda_id bigint not null, producto_id bigint not null,
  tipo text not null check (tipo in ('inicial', 'compra', 'ajuste', 'merma', 'venta', 'anulacion')), cantidad numeric(12,2) not null check (cantidad <> 0),
  costo_unit numeric(12,2) check (costo_unit is null or costo_unit >= 0), referencia text check (referencia is null or length(referencia) <= 80), motivo text check (motivo is null or length(motivo) <= 200),
  venta_id bigint, creado_por uuid, creado_en timestamptz not null default now(),
  foreign key (empresa_id, tienda_id) references pos.tiendas (empresa_id, id), foreign key (empresa_id, producto_id) references pos.productos (empresa_id, id));
create index if not exists kardex_existencia_idx on pos.kardex (tienda_id, producto_id);
create index if not exists kardex_ventas_idx on pos.kardex (empresa_id, creado_en desc) where tipo in ('venta', 'anulacion');
create unique index if not exists kardex_una_vez_por_venta on pos.kardex (venta_id, producto_id, tipo) where venta_id is not null;

-- las ventas y sus anulaciones solo nacen dentro de las funciones de POS (P01): marca local de la transacción
create or replace function pos.via_funcion() returns boolean language sql stable set search_path = '' as $$ select coalesce(current_setting('pos.via', true), '') = 'funcion' $$;
create or replace function pos.validar_kardex() returns trigger language plpgsql set search_path = '' as $$
begin
  new.creado_por := auth.uid(); new.creado_en := now();
  if new.tipo in ('venta', 'anulacion') then
    if not pos.via_funcion() or new.venta_id is null then raise exception 'POS_KARDEX: las salidas por venta solo las registra la venta' using errcode = '42501'; end if;
    if new.tipo = 'venta' and new.cantidad > 0 or new.tipo = 'anulacion' and new.cantidad < 0 then raise exception 'POS_KARDEX: signo no válido' using errcode = '23514'; end if;
  else
    if new.venta_id is not null then raise exception 'POS_KARDEX: solo las ventas llevan venta_id' using errcode = '23514'; end if;
    if not core_rls.puede(new.empresa_id, 'pos', 'inventario.ajustar') then raise exception 'POS_SIN_PERMISO: registrar compras, ajustes o mermas requiere inventario.ajustar' using errcode = '42501'; end if;
    if new.tipo in ('compra', 'inicial') and new.cantidad < 0 then raise exception 'POS_KARDEX: una compra o inventario inicial suma existencia' using errcode = '23514'; end if;
    if new.tipo = 'merma' and new.cantidad > 0 then raise exception 'POS_KARDEX: una merma resta existencia' using errcode = '23514'; end if;
    if new.tipo in ('ajuste', 'merma') and length(btrim(coalesce(new.motivo, ''))) = 0 then raise exception 'POS_MOTIVO: un ajuste o merma requiere motivo' using errcode = '23514'; end if;
  end if;
  return new;
end $$;
drop trigger if exists kardex_validar on pos.kardex; create trigger kardex_validar before insert on pos.kardex for each row execute function pos.validar_kardex();
alter table pos.kardex enable row level security;
drop policy if exists kardex_sel on pos.kardex; drop policy if exists kardex_ins on pos.kardex;
create policy kardex_sel on pos.kardex for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'catalogo.ver'))::uuid[]));
create policy kardex_ins on pos.kardex for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'inventario.ajustar') or core_rls.puede(empresa_id, 'pos', 'ventas.vender'));

-- existencias = suma del kardex (respeta RLS de quien consulta)
create or replace view pos.existencias with (security_invoker = true) as
  select k.empresa_id, k.tienda_id, k.producto_id, sum(k.cantidad)::numeric(12,2) as cantidad, max(k.creado_en) as actualizado_en from pos.kardex k group by k.empresa_id, k.tienda_id, k.producto_id;

-- estado de inventario de una tienda: existencia, venta diaria (30 días), mínimo, máximo, estado y pedido sugerido hasta el máximo
create or replace function pos.inventario_estado(p_tienda bigint) returns table (producto_id bigint, codigo text, nombre text, unidad text, proveedor_id bigint, costo numeric, existencia numeric, venta_diaria numeric, minimo numeric, maximo numeric, estado text, sugerido numeric)
language sql stable security invoker set search_path = '' as $$
  with t as (select empresa_id from pos.tiendas where id = p_tienda),
  c as (select coalesce((x.datos ->> 'cobertura_dias')::int, 7) cob, coalesce((x.datos ->> 'seguridad_dias')::int, 3) seg from pos.config x where x.empresa_id = (select empresa_id from t)),
  b as (select p.id, p.codigo, p.nombre, p.unidad, p.proveedor_id, p.costo, p.minimo_manual, p.maximo_manual, coalesce(p.dias_entrega, pr.dias_entrega, 3) ent,
          coalesce((select sum(k.cantidad) from pos.kardex k where k.tienda_id = p_tienda and k.producto_id = p.id), 0) ex,
          round(coalesce((select -sum(k.cantidad) from pos.kardex k where k.tienda_id = p_tienda and k.producto_id = p.id and k.tipo in ('venta', 'anulacion') and k.creado_en >= now() - interval '30 days'), 0) / 30.0, 2) vd
        from pos.productos p left join pos.proveedores pr on pr.id = p.proveedor_id where p.empresa_id = (select empresa_id from t) and p.activo),
  m as (select b.*, coalesce(b.minimo_manual, ceil(b.vd * (b.ent + coalesce((select seg from c), 3)))) mn from b),
  x as (select m.*, coalesce(m.maximo_manual, ceil(m.mn + m.vd * coalesce((select cob from c), 7))) mx from m)
  select x.id, x.codigo, x.nombre, x.unidad, x.proveedor_id, x.costo, x.ex, x.vd, x.mn, x.mx,
         case when x.mn > 0 and x.ex <= x.mn then 'pedir' when x.mx > 0 and x.ex > x.mx then 'sobre_maximo' else 'bien' end,
         case when x.mn > 0 and x.ex <= x.mn then greatest(x.mx - x.ex, 0) else 0 end
  from x order by x.nombre
$$;

revoke all on all tables in schema pos from public, anon, authenticated;
grant select on pos.config to authenticated; grant update (datos) on pos.config to authenticated;
grant select, insert on pos.tiendas, pos.categorias, pos.proveedores, pos.productos to authenticated;
grant update (nombre, activo) on pos.tiendas, pos.categorias to authenticated;
grant update (nombre, telefono, dias_entrega, activo) on pos.proveedores to authenticated;
grant update (codigo, nombre, unidad, categoria_id, proveedor_id, costo, precio, iva_incluido, dias_entrega, minimo_manual, maximo_manual, activo) on pos.productos to authenticated;
grant select, insert on pos.kardex to authenticated; grant select on pos.existencias to authenticated;

-- aprovisionamiento por empresa: lo llama CORE al activar el módulo; idempotente; crea la configuración y una tienda inicial
create or replace function pos.provisionar_empresa(p_empresa uuid) returns void language sql as $$
  insert into pos.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing;
  insert into pos.tiendas (empresa_id, nombre) select p_empresa, 'Tienda principal' where not exists (select 1 from pos.tiendas where empresa_id = p_empresa);
$$;
revoke all on function pos.provisionar_empresa(uuid), pos.tocar_actualizado(), pos.validar_kardex(), pos.proteger_config() from public, anon, authenticated;
revoke all on function pos.hoy(), pos.via_funcion(), pos.inventario_estado(bigint) from public, anon;
grant execute on function pos.hoy(), pos.via_funcion(), pos.inventario_estado(bigint) to authenticated;
-- ====== P01_ventas_credito ======
-- NEXA POS · P01 · clientes, ventas con pago mixto (Efectivo, Tarjeta, Transferencia, Depósito) y saldo a crédito con plazo, abonos y anulación con motivo.
-- Ventas, líneas, pagos y créditos solo nacen dentro de pos.vender (SECURITY INVOKER: las políticas RLS y permisos de quien vende siguen aplicando);
-- los precios salen del catálogo, nunca del equipo. Nada se borra: una venta se anula con motivo y devuelve el inventario; un abono se anula con motivo.
-- Reglas de crédito (pos.config): limite = bloquear | autorizar | avisar; vencidos = bloquear | autorizar | avisar. «autorizar» exige credito.autorizar a quien vende.

create table if not exists pos.clientes (
  id bigint generated always as identity primary key, empresa_id uuid not null, nit text not null default 'CF' check (length(btrim(nit)) between 1 and 20), nombre text not null check (length(btrim(nombre)) between 1 and 150),
  telefono text check (telefono is null or length(telefono) <= 30), correo text check (correo is null or length(correo) <= 120),
  limite_credito numeric(12,2) not null default 0 check (limite_credito >= 0), plazo_dias int not null default 30 check (plazo_dias between 1 and 180), activo boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, id));
create index if not exists clientes_empresa_idx on pos.clientes (empresa_id, actualizado_en desc);
create unique index if not exists clientes_nit_unico on pos.clientes (empresa_id, upper(nit)) where upper(nit) <> 'CF';

create table if not exists pos.ventas (
  id bigint generated always as identity primary key, empresa_id uuid not null, tienda_id bigint not null, numero text, cliente_id bigint, nit text not null default 'CF', nombre_cliente text not null default 'Consumidor final',
  total numeric(12,2) not null check (total >= 0), pagado numeric(12,2) not null default 0, a_credito numeric(12,2) not null default 0, cambio numeric(12,2) not null default 0,
  estado text not null default 'pagada' check (estado in ('pagada', 'credito', 'anulada')), nota text check (nota is null or length(nota) <= 300), aviso text,
  anulada_motivo text, anulada_por uuid, anulada_en timestamptz, creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, id), foreign key (empresa_id, tienda_id) references pos.tiendas (empresa_id, id), foreign key (empresa_id, cliente_id) references pos.clientes (empresa_id, id));
create index if not exists ventas_empresa_idx on pos.ventas (empresa_id, actualizado_en desc);
create index if not exists ventas_tienda_fecha_idx on pos.ventas (tienda_id, creado_en desc);
create table if not exists pos.venta_lineas (
  id bigint generated always as identity primary key, empresa_id uuid not null, venta_id bigint not null, producto_id bigint not null, descripcion text not null, cantidad numeric(12,2) not null check (cantidad > 0),
  precio numeric(12,2) not null check (precio >= 0), subtotal numeric(12,2) not null, creado_en timestamptz not null default now(),
  foreign key (empresa_id, venta_id) references pos.ventas (empresa_id, id), foreign key (empresa_id, producto_id) references pos.productos (empresa_id, id));
create index if not exists venta_lineas_venta_idx on pos.venta_lineas (venta_id);
create table if not exists pos.creditos (
  id bigint generated always as identity primary key, empresa_id uuid not null, venta_id bigint not null unique, cliente_id bigint not null, numero text, monto numeric(12,2) not null check (monto > 0),
  plazo_dias int not null check (plazo_dias between 1 and 180), fecha date not null, vence date not null, estado text not null default 'abierto' check (estado in ('abierto', 'pagado', 'anulado')),
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, id),
  foreign key (empresa_id, venta_id) references pos.ventas (empresa_id, id), foreign key (empresa_id, cliente_id) references pos.clientes (empresa_id, id));
create index if not exists creditos_empresa_idx on pos.creditos (empresa_id, actualizado_en desc);
create index if not exists creditos_abiertos_idx on pos.creditos (empresa_id, vence) where estado = 'abierto';
create table if not exists pos.abonos (
  id bigint generated always as identity primary key, empresa_id uuid not null, credito_id bigint not null, monto numeric(12,2) not null check (monto > 0), recibo text,
  anulado boolean not null default false, anulado_motivo text, anulado_por uuid, anulado_en timestamptz, creado_por uuid, creado_en timestamptz not null default now(),
  unique (empresa_id, id), foreign key (empresa_id, credito_id) references pos.creditos (empresa_id, id));
create index if not exists abonos_credito_idx on pos.abonos (credito_id);
-- cada pago de una venta o de un abono (varias líneas = pago mixto)
create table if not exists pos.pagos (
  id bigint generated always as identity primary key, empresa_id uuid not null, venta_id bigint, abono_id bigint,
  metodo text not null check (metodo in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito')), monto numeric(12,2) not null check (monto > 0), recibido numeric(12,2),
  boleta text check (boleta is null or length(boleta) between 1 and 40), fecha_pago date, verificado boolean, creado_en timestamptz not null default now(),
  check ((venta_id is null) <> (abono_id is null)),
  foreign key (empresa_id, venta_id) references pos.ventas (empresa_id, id), foreign key (empresa_id, abono_id) references pos.abonos (empresa_id, id));
create index if not exists pagos_venta_idx on pos.pagos (venta_id) where venta_id is not null;
create index if not exists pagos_abono_idx on pos.pagos (abono_id) where abono_id is not null;

-- solo las funciones de POS escriben ventas, líneas, créditos, abonos y pagos; nadie los edita después salvo los campos de anulación (también por función)
create or replace function pos.solo_por_funcion() returns trigger language plpgsql set search_path = '' as $$
begin
  if not pos.via_funcion() then raise exception 'POS_HISTORIAL: % se registra y anula solo con las funciones de POS', tg_table_name using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then
    if tg_table_name = 'ventas' then
      if new.estado = 'anulada' and old.estado <> 'anulada' then new.anulada_por := auth.uid(); new.anulada_en := now(); end if;
      new.actualizado_en := now();
    elsif tg_table_name = 'abonos' then
      if new.anulado and not old.anulado then new.anulado_por := auth.uid(); new.anulado_en := now(); end if;
    elsif tg_table_name = 'creditos' then
      new.actualizado_en := now();
    end if;
  end if;
  return new;
end $$;
do $$ declare t text; begin foreach t in array array['ventas','venta_lineas','creditos','abonos','pagos'] loop
  execute format('drop trigger if exists %1$s_solo_funcion on pos.%1$s; create trigger %1$s_solo_funcion before insert or update on pos.%1$s for each row execute function pos.solo_por_funcion()', t);
  execute format('alter table pos.%I enable row level security', t);
end loop; end $$;
drop trigger if exists clientes_tocar on pos.clientes; create trigger clientes_tocar before update on pos.clientes for each row execute function pos.tocar_actualizado();
-- el límite y plazo de crédito los fija solo quien autoriza crédito
create or replace function pos.proteger_cliente() returns trigger language plpgsql set search_path = '' as $$
begin
  if (tg_op = 'INSERT' and (new.limite_credito > 0) or tg_op = 'UPDATE' and (new.limite_credito is distinct from old.limite_credito or new.plazo_dias is distinct from old.plazo_dias))
     and not core_rls.puede(new.empresa_id, 'pos', 'credito.autorizar') then
    raise exception 'POS_SIN_PERMISO: el límite y el plazo de crédito los fija quien tiene credito.autorizar' using errcode = '42501';
  end if;
  new.nit := upper(btrim(new.nit)); return new;
end $$;
drop trigger if exists clientes_proteger on pos.clientes; create trigger clientes_proteger before insert or update on pos.clientes for each row execute function pos.proteger_cliente();
alter table pos.clientes enable row level security;

drop policy if exists clientes_sel on pos.clientes; drop policy if exists clientes_ins on pos.clientes; drop policy if exists clientes_upd on pos.clientes;
create policy clientes_sel on pos.clientes for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'credito.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'clientes.gestionar'))::uuid[]));
create policy clientes_ins on pos.clientes for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'clientes.gestionar'));
create policy clientes_upd on pos.clientes for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'clientes.gestionar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'credito.autorizar'))::uuid[])) with check (core_rls.puede(empresa_id, 'pos', 'clientes.gestionar') or core_rls.puede(empresa_id, 'pos', 'credito.autorizar'));
drop policy if exists ventas_sel on pos.ventas; drop policy if exists ventas_ins on pos.ventas; drop policy if exists ventas_upd on pos.ventas;
create policy ventas_sel on pos.ventas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'credito.ver'))::uuid[]));
create policy ventas_ins on pos.ventas for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
create policy ventas_upd on pos.ventas for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.anular'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[])) with check (core_rls.puede(empresa_id, 'pos', 'ventas.anular') or core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
drop policy if exists lineas_sel on pos.venta_lineas; drop policy if exists lineas_ins on pos.venta_lineas;
create policy lineas_sel on pos.venta_lineas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'credito.ver'))::uuid[]));
create policy lineas_ins on pos.venta_lineas for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
drop policy if exists creditos_sel on pos.creditos; drop policy if exists creditos_ins on pos.creditos; drop policy if exists creditos_upd on pos.creditos;
create policy creditos_sel on pos.creditos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'credito.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.ver'))::uuid[]));
create policy creditos_ins on pos.creditos for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
create policy creditos_upd on pos.creditos for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'credito.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.anular'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[])) with check (core_rls.puede(empresa_id, 'pos', 'credito.cobrar') or core_rls.puede(empresa_id, 'pos', 'ventas.anular') or core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
drop policy if exists abonos_sel on pos.abonos; drop policy if exists abonos_ins on pos.abonos; drop policy if exists abonos_upd on pos.abonos;
create policy abonos_sel on pos.abonos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'credito.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]));
create policy abonos_ins on pos.abonos for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'credito.cobrar'));
create policy abonos_upd on pos.abonos for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.anular'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'credito.cobrar'))::uuid[])) with check (core_rls.puede(empresa_id, 'pos', 'ventas.anular') or core_rls.puede(empresa_id, 'pos', 'credito.cobrar'));
drop policy if exists pagos_sel on pos.pagos; drop policy if exists pagos_ins on pos.pagos;
create policy pagos_sel on pos.pagos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'credito.ver'))::uuid[]));
create policy pagos_ins on pos.pagos for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'ventas.vender') or core_rls.puede(empresa_id, 'pos', 'credito.cobrar'));

-- saldo de cada crédito (respeta RLS de quien consulta)
create or replace view pos.creditos_saldo with (security_invoker = true) as
  select c.id, c.empresa_id, c.numero, c.venta_id, c.cliente_id, c.monto, c.plazo_dias, c.fecha, c.vence, c.estado, c.actualizado_en,
         (c.monto - coalesce((select sum(a.monto) from pos.abonos a where a.credito_id = c.id and not a.anulado), 0))::numeric(12,2) as saldo
  from pos.creditos c;

-- líneas de pago: valida método, boleta, fecha y verificación (como Hotel H08)
create or replace function pos._pagos_validos(p_pagos jsonb) returns jsonb language plpgsql stable set search_path = '' as $$
declare l jsonb; m text; v numeric; out jsonb := '[]'::jsonb; b text; f date;
begin
  if p_pagos is null or jsonb_typeof(p_pagos) <> 'array' then return out; end if;
  if jsonb_array_length(p_pagos) > 6 then raise exception 'POS_PAGO: máximo 6 líneas de pago' using errcode = '22023'; end if;
  for l in select * from jsonb_array_elements(p_pagos) loop
    m := l ->> 'metodo'; v := round(coalesce((l ->> 'monto')::numeric, 0), 2);
    if v <= 0 then continue; end if;
    if m not in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito') then raise exception 'POS_PAGO: método no válido (%)', m using errcode = '22023'; end if;
    b := nullif(btrim(coalesce(l ->> 'boleta', '')), ''); f := nullif(l ->> 'fecha_pago', '')::date;
    if m in ('Transferencia', 'Depósito') then
      if b is null then raise exception 'POS_BOLETA: escribe el número de boleta o de transferencia' using errcode = '23514'; end if;
      if f is null or f > pos.hoy() or f < pos.hoy() - 366 then raise exception 'POS_FECHA_PAGO: indica la fecha del pago (no futura, máximo un año)' using errcode = '23514'; end if;
      out := out || jsonb_build_object('metodo', m, 'monto', v, 'boleta', b, 'fecha_pago', f, 'verificado', coalesce((l ->> 'verificado')::boolean, false));
    else
      out := out || jsonb_build_object('metodo', m, 'monto', v, 'boleta', case when m = 'Tarjeta' then b end);
    end if;
  end loop;
  return out;
end $$;

-- VENDER: una sola llamada registra la venta, sus líneas (precio del catálogo), los pagos, el saldo a crédito y la salida de inventario.
-- p_lineas: [{"producto_id":1,"cantidad":2}]; p_pagos: [{"metodo":"Efectivo","monto":50},{"metodo":"Tarjeta","monto":40,"boleta":"812345"}]
-- Lo que falte de pagar queda a crédito del cliente con p_plazo días (o el plazo del cliente). El efectivo de más se devuelve como cambio.
create or replace function pos.vender(p_tienda bigint, p_lineas jsonb, p_pagos jsonb default '[]'::jsonb, p_cliente bigint default null, p_plazo int default null, p_nota text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare e uuid; cfg jsonb; cli pos.clientes; v pos.ventas; l jsonb; p pos.productos; tot numeric := 0; pg jsonb; pag numeric := 0; ef numeric := 0; resto numeric; v_cambio numeric := 0;
  pl int; cr pos.creditos; usado numeric; vencidos int; v_aviso text := null; regla text; x jsonb; n int := 0; q numeric; apl numeric; tienda pos.tiendas;
begin
  select * into tienda from pos.tiendas where id = p_tienda and activo;
  if tienda.id is null then raise exception 'POS_TIENDA: tienda no encontrada' using errcode = '22023'; end if;
  e := tienda.empresa_id;
  if not core_rls.puede(e, 'pos', 'ventas.vender') then raise exception 'POS_SIN_PERMISO: vender requiere ventas.vender' using errcode = '42501'; end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then raise exception 'POS_VENTA: la venta no tiene productos' using errcode = '22023'; end if;
  if jsonb_array_length(p_lineas) > 300 then raise exception 'POS_VENTA: máximo 300 líneas' using errcode = '22023'; end if;
  select coalesce(datos, '{}'::jsonb) into cfg from pos.config where empresa_id = e;
  if p_cliente is not null then select * into cli from pos.clientes where id = p_cliente and empresa_id = e and activo; if cli.id is null then raise exception 'POS_CLIENTE: cliente no encontrado' using errcode = '22023'; end if; end if;
  perform set_config('pos.via', 'funcion', true);
  insert into pos.ventas (empresa_id, tienda_id, cliente_id, nit, nombre_cliente, total, nota, creado_por)
    values (e, p_tienda, cli.id, coalesce(cli.nit, 'CF'), coalesce(cli.nombre, 'Consumidor final'), 0, nullif(btrim(coalesce(p_nota, '')), ''), auth.uid()) returning * into v;
  for l in select * from jsonb_array_elements(p_lineas) loop
    q := round(coalesce((l ->> 'cantidad')::numeric, 0), 2);
    if q <= 0 then raise exception 'POS_VENTA: cantidad no válida' using errcode = '22023'; end if;
    select * into p from pos.productos where id = (l ->> 'producto_id')::bigint and empresa_id = e and activo;
    if p.id is null then raise exception 'POS_PRODUCTO: producto no encontrado o inactivo' using errcode = '22023'; end if;
    insert into pos.venta_lineas (empresa_id, venta_id, producto_id, descripcion, cantidad, precio, subtotal) values (e, v.id, p.id, p.nombre, q, p.precio, round(q * p.precio, 2));
    tot := tot + round(q * p.precio, 2);
    if coalesce((cfg ->> 'vender_sin_existencia')::boolean, true) is false and coalesce((select sum(k.cantidad) from pos.kardex k where k.tienda_id = p_tienda and k.producto_id = p.id), 0) < q then
      raise exception 'POS_EXISTENCIA: no hay suficiente % en esta tienda', p.nombre using errcode = '23514'; end if;
  end loop;
  -- salida de inventario: un movimiento por producto (si se repite en el ticket, se suma)
  insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit, venta_id, referencia)
    select e, p_tienda, vl.producto_id, 'venta', -sum(vl.cantidad), max(pr.costo), v.id, 'V-' || lpad(v.id::text, 6, '0')
    from pos.venta_lineas vl join pos.productos pr on pr.id = vl.producto_id where vl.venta_id = v.id group by vl.producto_id;
  pg := pos._pagos_validos(p_pagos);
  select coalesce(sum((y ->> 'monto')::numeric), 0), coalesce(sum((y ->> 'monto')::numeric) filter (where y ->> 'metodo' = 'Efectivo'), 0) into pag, ef from jsonb_array_elements(pg) y;
  resto := tot - pag;
  if resto < 0 then
    v_cambio := -resto;
    if v_cambio > ef then raise exception 'POS_PAGO: solo el efectivo puede exceder el total (cambio); tarjeta, transferencia y depósito van por el monto exacto' using errcode = '23514'; end if;
    resto := 0;
  end if;
  -- pagos: el efectivo se registra por lo aplicado (recibido - cambio); el cambio sale de la última línea en efectivo
  apl := v_cambio;
  for x in select y from jsonb_array_elements(pg) y loop
    if x ->> 'metodo' = 'Efectivo' and apl > 0 then
      if (x ->> 'monto')::numeric - apl > 0 then insert into pos.pagos (empresa_id, venta_id, metodo, monto, recibido) values (e, v.id, 'Efectivo', (x ->> 'monto')::numeric - apl, (x ->> 'monto')::numeric); apl := 0;
      else apl := apl - (x ->> 'monto')::numeric; end if;
    else
      insert into pos.pagos (empresa_id, venta_id, metodo, monto, recibido, boleta, fecha_pago, verificado)
        values (e, v.id, x ->> 'metodo', (x ->> 'monto')::numeric, case when x ->> 'metodo' = 'Efectivo' then (x ->> 'monto')::numeric end, x ->> 'boleta', (x ->> 'fecha_pago')::date, (x ->> 'verificado')::boolean);
    end if;
  end loop;
  -- saldo a crédito
  if resto > 0 then
    if cli.id is null or upper(cli.nit) = 'CF' and cli.limite_credito = 0 then raise exception 'POS_CREDITO: falta pagar % y la venta no tiene un cliente con crédito', resto using errcode = '23514'; end if;
    if cli.limite_credito <= 0 then raise exception 'POS_CREDITO: % no tiene crédito autorizado', cli.nombre using errcode = '23514'; end if;
    pl := coalesce(p_plazo, cli.plazo_dias);
    if not (cfg -> 'plazos') @> to_jsonb(pl) then raise exception 'POS_PLAZO: el plazo de % días no está permitido', pl using errcode = '22023'; end if;
    select coalesce(sum(s.saldo), 0), count(*) filter (where s.vence < pos.hoy()) into usado, vencidos from pos.creditos_saldo s where s.cliente_id = cli.id and s.estado = 'abierto' and s.saldo > 0;
    if usado + resto > cli.limite_credito then
      regla := coalesce(cfg ->> 'limite', 'autorizar');
      if regla = 'bloquear' or regla = 'autorizar' and not core_rls.puede(e, 'pos', 'credito.autorizar') then
        raise exception 'POS_CREDITO_LIMITE: % supera su límite (disponible %)%', cli.nombre, greatest(cli.limite_credito - usado, 0), case when regla = 'autorizar' then '; necesita autorización del encargado' else '' end using errcode = '23514'; end if;
      v_aviso := 'Supera el límite de crédito';
    end if;
    if vencidos > 0 then
      regla := coalesce(cfg ->> 'vencidos', 'bloquear');
      if regla = 'bloquear' or regla = 'autorizar' and not core_rls.puede(e, 'pos', 'credito.autorizar') then
        raise exception 'POS_CREDITO_VENCIDO: % tiene % crédito(s) vencido(s)%', cli.nombre, vencidos, case when regla = 'autorizar' then '; necesita autorización del encargado' else '' end using errcode = '23514'; end if;
      v_aviso := concat_ws(' · ', v_aviso, 'Tiene créditos vencidos');
    end if;
    insert into pos.creditos (empresa_id, venta_id, cliente_id, numero, monto, plazo_dias, fecha, vence) values (e, v.id, cli.id, null, resto, pl, pos.hoy(), pos.hoy() + pl) returning * into cr;
    update pos.creditos set numero = 'CR-' || lpad(cr.id::text, 5, '0') where id = cr.id returning * into cr;
  end if;
  update pos.ventas set numero = 'V-' || lpad(v.id::text, 6, '0'), total = tot, pagado = tot - resto, a_credito = resto, cambio = v_cambio, estado = case when resto > 0 then 'credito' else 'pagada' end, aviso = v_aviso where id = v.id returning * into v;
  perform set_config('pos.via', '', true);
  return jsonb_build_object('venta_id', v.id, 'numero', v.numero, 'total', v.total, 'pagado', v.pagado, 'cambio', v.cambio, 'a_credito', v.a_credito,
    'credito_id', cr.id, 'credito', cr.numero, 'vence', cr.vence, 'aviso', v.aviso);
end $$;

-- ABONAR a un crédito (uno o varios métodos); cierra el crédito al llegar a cero
create or replace function pos.abonar(p_credito bigint, p_pagos jsonb) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare c pos.creditos; s numeric; pg jsonb; m numeric; a pos.abonos; x jsonb;
begin
  select * into c from pos.creditos where id = p_credito;
  if c.id is null then raise exception 'POS_CREDITO: crédito no encontrado' using errcode = '22023'; end if;
  if not core_rls.puede(c.empresa_id, 'pos', 'credito.cobrar') then raise exception 'POS_SIN_PERMISO: abonar requiere credito.cobrar' using errcode = '42501'; end if;
  if c.estado <> 'abierto' then raise exception 'POS_CREDITO: el crédito ya está %', c.estado using errcode = '23514'; end if;
  select saldo into s from pos.creditos_saldo where id = c.id;
  pg := pos._pagos_validos(p_pagos); select coalesce(sum((y ->> 'monto')::numeric), 0) into m from jsonb_array_elements(pg) y;
  if m <= 0 then raise exception 'POS_ABONO: indica el monto del abono' using errcode = '22023'; end if;
  if m > s then raise exception 'POS_ABONO: el abono supera el saldo (%)', s using errcode = '23514'; end if;
  perform set_config('pos.via', 'funcion', true);
  insert into pos.abonos (empresa_id, credito_id, monto, creado_por) values (c.empresa_id, c.id, m, auth.uid()) returning * into a;
  update pos.abonos set recibo = 'AB-' || lpad(a.id::text, 6, '0') where id = a.id returning * into a;
  for x in select y from jsonb_array_elements(pg) y loop
    insert into pos.pagos (empresa_id, abono_id, metodo, monto, recibido, boleta, fecha_pago, verificado) values (c.empresa_id, a.id, x ->> 'metodo', (x ->> 'monto')::numeric, case when x ->> 'metodo' = 'Efectivo' then (x ->> 'monto')::numeric end, x ->> 'boleta', (x ->> 'fecha_pago')::date, (x ->> 'verificado')::boolean);
  end loop;
  if m = s then update pos.creditos set estado = 'pagado' where id = c.id; end if;
  perform set_config('pos.via', '', true);
  return jsonb_build_object('abono_id', a.id, 'recibo', a.recibo, 'monto', m, 'saldo', s - m, 'estado', case when m = s then 'pagado' else 'abierto' end);
end $$;

-- ANULAR un abono (motivo obligatorio): el crédito vuelve a quedar abierto con ese saldo
create or replace function pos.anular_abono(p_abono bigint, p_motivo text) returns void language plpgsql security invoker set search_path = '' as $$
declare a pos.abonos;
begin
  select * into a from pos.abonos where id = p_abono;
  if a.id is null then raise exception 'POS_ABONO: abono no encontrado' using errcode = '22023'; end if;
  if not core_rls.puede(a.empresa_id, 'pos', 'ventas.anular') then raise exception 'POS_SIN_PERMISO: anular requiere ventas.anular' using errcode = '42501'; end if;
  if a.anulado then raise exception 'POS_ABONO: ya está anulado' using errcode = '23514'; end if;
  if length(btrim(coalesce(p_motivo, ''))) = 0 then raise exception 'POS_MOTIVO: anular requiere motivo' using errcode = '23514'; end if;
  perform set_config('pos.via', 'funcion', true);
  update pos.abonos set anulado = true, anulado_motivo = btrim(p_motivo) where id = a.id;
  update pos.creditos set estado = 'abierto' where id = a.credito_id and estado = 'pagado';
  perform set_config('pos.via', '', true);
end $$;

-- ANULAR una venta (motivo obligatorio): devuelve el inventario y anula su crédito; si el crédito tiene abonos vigentes, primero se anulan los abonos
create or replace function pos.anular_venta(p_venta bigint, p_motivo text) returns void language plpgsql security invoker set search_path = '' as $$
declare v pos.ventas;
begin
  select * into v from pos.ventas where id = p_venta;
  if v.id is null then raise exception 'POS_VENTA: venta no encontrada' using errcode = '22023'; end if;
  if not core_rls.puede(v.empresa_id, 'pos', 'ventas.anular') then raise exception 'POS_SIN_PERMISO: anular requiere ventas.anular' using errcode = '42501'; end if;
  if v.estado = 'anulada' then raise exception 'POS_VENTA: ya está anulada' using errcode = '23514'; end if;
  if length(btrim(coalesce(p_motivo, ''))) = 0 then raise exception 'POS_MOTIVO: anular requiere motivo' using errcode = '23514'; end if;
  if exists (select 1 from pos.abonos a join pos.creditos c on c.id = a.credito_id where c.venta_id = v.id and not a.anulado) then raise exception 'POS_VENTA: el crédito de esta venta tiene abonos; anúlalos primero' using errcode = '23514'; end if;
  perform set_config('pos.via', 'funcion', true);
  update pos.ventas set estado = 'anulada', anulada_motivo = btrim(p_motivo) where id = v.id;
  update pos.creditos set estado = 'anulado' where venta_id = v.id;
  insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit, venta_id, referencia, motivo)
    select k.empresa_id, k.tienda_id, k.producto_id, 'anulacion', -k.cantidad, k.costo_unit, v.id, 'Anula ' || v.numero, left(btrim(p_motivo), 200) from pos.kardex k where k.venta_id = v.id and k.tipo = 'venta';
  perform set_config('pos.via', '', true);
end $$;

revoke all on pos.clientes, pos.ventas, pos.venta_lineas, pos.creditos, pos.abonos, pos.pagos, pos.creditos_saldo from public, anon, authenticated;
grant select, insert on pos.clientes to authenticated; grant update (nit, nombre, telefono, correo, limite_credito, plazo_dias, activo) on pos.clientes to authenticated;
grant select, insert on pos.ventas, pos.venta_lineas, pos.creditos, pos.abonos, pos.pagos to authenticated;
grant update (numero, total, pagado, a_credito, cambio, estado, aviso, anulada_motivo) on pos.ventas to authenticated;
grant update (numero, estado) on pos.creditos to authenticated; grant update (recibo, anulado, anulado_motivo) on pos.abonos to authenticated;
grant select on pos.creditos_saldo to authenticated;
revoke all on function pos.solo_por_funcion(), pos.proteger_cliente() from public, anon, authenticated;
revoke all on function pos._pagos_validos(jsonb), pos.vender(bigint, jsonb, jsonb, bigint, int, text), pos.abonar(bigint, jsonb), pos.anular_abono(bigint, text), pos.anular_venta(bigint, text) from public, anon;
grant execute on function pos._pagos_validos(jsonb), pos.vender(bigint, jsonb, jsonb, bigint, int, text), pos.abonar(bigint, jsonb), pos.anular_abono(bigint, text), pos.anular_venta(bigint, text) to authenticated;
-- ====== P02_avisos ======
-- NEXA POS · P02 · avisos de cobro e inventario para la campana de Nexa.
-- Recordatorios por crédito abierto según pos.config.recordatorios: a los 15 días de la venta (d15), 3 y 2 días antes de vencer (a3, a2), el día que vence (d0)
-- y, vencido, cada N días hasta que se pague (vencido_cada). Inventario: productos en o bajo el mínimo, un aviso por día y tienda.
-- Se calculan en PostgreSQL al consultar (sin tareas programadas ni tablas de cola); cada aviso tiene una clave fija para marcarlo leído por persona.
-- El envío al celular (notificación push) se conectará después con la función de recordatorios de Nexa usando esta misma función.
create table if not exists pos.avisos_leidos (user_id uuid not null default auth.uid(), clave text not null check (length(clave) <= 120), empresa_id uuid not null, leido_en timestamptz not null default now(), primary key (user_id, clave));
alter table pos.avisos_leidos enable row level security;
drop policy if exists leidos_sel on pos.avisos_leidos; drop policy if exists leidos_ins on pos.avisos_leidos;
create policy leidos_sel on pos.avisos_leidos for select to authenticated using (user_id = (select auth.uid()));
create policy leidos_ins on pos.avisos_leidos for insert to authenticated with check (user_id = (select auth.uid()) and (core_rls.puede(empresa_id, 'pos', 'credito.ver') or core_rls.puede(empresa_id, 'pos', 'catalogo.ver')));
revoke all on pos.avisos_leidos from public, anon, authenticated; grant select, insert on pos.avisos_leidos to authenticated;

-- fechas de recordatorio de un crédito (todas, pasadas y futuras hasta el vencimiento + 120 días)
create or replace function pos.agenda_credito(p_fecha date, p_vence date, p_cfg jsonb) returns table (tipo text, fecha date, texto text) language sql immutable set search_path = '' as $$
  select * from (
    select 'd15', p_fecha + 15, 'Seguimiento a los 15 días de la venta' where coalesce((p_cfg ->> 'd15')::boolean, true) and p_vence - p_fecha > 15
    union all select 'a3', p_vence - 3, 'Faltan 3 días para el vencimiento' where coalesce((p_cfg ->> 'a3')::boolean, true) and p_vence - p_fecha > 3
    union all select 'a2', p_vence - 2, 'Faltan 2 días para el vencimiento' where coalesce((p_cfg ->> 'a2')::boolean, true) and p_vence - p_fecha > 2
    union all select 'd0', p_vence, 'Vence hoy' where coalesce((p_cfg ->> 'd0')::boolean, true)
    union all select 'v' || g, p_vence + g, 'Vencido hace ' || g || ' días' from generate_series(greatest(coalesce((p_cfg ->> 'vencido_cada')::int, 0), 1), 120, greatest(coalesce((p_cfg ->> 'vencido_cada')::int, 0), 1)) g where coalesce((p_cfg ->> 'vencido_cada')::int, 0) > 0
  ) x order by 2
$$;

-- avisos vigentes de una empresa para la persona conectada (solo lo que sus permisos le dejan ver): por crédito, el recordatorio más reciente de los últimos p_dias días
create or replace function pos.avisos(p_empresa uuid, p_dias int default 10) returns table (clave text, tipo text, fecha date, titulo text, detalle text, ref bigint, leido boolean)
language sql stable security invoker set search_path = '' as $$
  with cfg as (select coalesce(datos -> 'recordatorios', '{}'::jsonb) r from pos.config where empresa_id = p_empresa),
  cr as (select s.id, s.numero, s.saldo, s.fecha, s.vence, c.nombre from pos.creditos_saldo s join pos.clientes c on c.id = s.cliente_id where s.empresa_id = p_empresa and s.estado = 'abierto' and s.saldo > 0),
  a as (
    select 'cr:' || cr.id || ':' || g.tipo as clave, 'cobro'::text as tipo, g.fecha, cr.nombre || ' · Q' || to_char(cr.saldo, 'FM999G999G990D00') as titulo, g.texto || ' · ' || cr.numero || ' (vence ' || to_char(cr.vence, 'DD/MM/YYYY') || ')' as detalle, cr.id as ref
    from cr, lateral (select * from pos.agenda_credito(cr.fecha, cr.vence, (select r from cfg)) g0 where g0.fecha between pos.hoy() - greatest(p_dias, 0) and pos.hoy() order by g0.fecha desc limit 1) g
    union all
    select 'inv:' || t.id || ':' || i.producto_id || ':' || pos.hoy(), 'inventario', pos.hoy(), 'Pedir ' || i.nombre, 'Quedan ' || trim_scale(i.existencia)::text || ', mínimo ' || trim_scale(i.minimo)::text || ' · sugerido ' || trim_scale(i.sugerido)::text || ' · ' || t.nombre, i.producto_id
    from pos.tiendas t, lateral pos.inventario_estado(t.id) i where t.empresa_id = p_empresa and t.activo and i.estado = 'pedir' and core_rls.puede(p_empresa, 'pos', 'catalogo.ver'))
  select a.clave, a.tipo, a.fecha, a.titulo, a.detalle, a.ref, exists (select 1 from pos.avisos_leidos l where l.user_id = auth.uid() and l.clave = a.clave) from a order by a.fecha desc, a.tipo, a.titulo
$$;
revoke all on function pos.agenda_credito(date, date, jsonb), pos.avisos(uuid, int) from public, anon;
grant execute on function pos.agenda_credito(date, date, jsonb), pos.avisos(uuid, int) to authenticated;
-- ====== catálogo de CORE (solo si el módulo aún no está registrado) ======
do $m$ begin
  if not exists (select 1 from core.modulos where codigo = 'pos') then perform core.registrar_manifiesto($j${"modulo":"pos","nombre":"NEXA POS","descripcion":"Punto de venta, catálogo, inventario con mínimo y máximo, crédito y cobros","version_api":1,"estado":"beta","permisos":[{"codigo":"catalogo.ver","descripcion":"Ver productos, precios y existencias"},{"codigo":"catalogo.gestionar","descripcion":"Crear y modificar productos, precios, categorías, proveedores y tiendas","sensible":true},{"codigo":"inventario.ajustar","descripcion":"Registrar compras, ajustes y mermas de inventario","sensible":true},{"codigo":"inventario.parametros","descripcion":"Cambiar la cobertura y los días de seguridad del mínimo y máximo"},{"codigo":"ventas.vender","descripcion":"Vender y cobrar en caja"},{"codigo":"ventas.ver","descripcion":"Ver ventas y pagos"},{"codigo":"ventas.anular","descripcion":"Anular ventas con motivo","sensible":true},{"codigo":"clientes.gestionar","descripcion":"Crear y modificar clientes"},{"codigo":"credito.ver","descripcion":"Ver créditos y saldos por cobrar"},{"codigo":"credito.cobrar","descripcion":"Registrar abonos a créditos"},{"codigo":"credito.autorizar","descripcion":"Fijar límites de crédito y autorizar ventas que superan el límite o con créditos vencidos","sensible":true},{"codigo":"config.gestionar","descripcion":"Configurar POS: cobertura de inventario, plazos y recordatorios","sensible":true}],"roles":[{"codigo":"administrador","nombre":"Administrador","permisos":["catalogo.ver","catalogo.gestionar","inventario.ajustar","inventario.parametros","ventas.vender","ventas.ver","ventas.anular","clientes.gestionar","credito.ver","credito.cobrar","credito.autorizar","config.gestionar"]},{"codigo":"encargado","nombre":"Encargado de tienda","permisos":["catalogo.ver","catalogo.gestionar","inventario.ajustar","inventario.parametros","ventas.vender","ventas.ver","ventas.anular","clientes.gestionar","credito.ver","credito.cobrar","credito.autorizar"]},{"codigo":"cajero","nombre":"Cajero","permisos":["catalogo.ver","ventas.vender","ventas.ver","clientes.gestionar","credito.ver","credito.cobrar"]},{"codigo":"bodega","nombre":"Bodega","permisos":["catalogo.ver","inventario.ajustar"]},{"codigo":"cobros","nombre":"Cobros","permisos":["catalogo.ver","ventas.ver","credito.ver","credito.cobrar"]},{"codigo":"lector","nombre":"Lector","permisos":["catalogo.ver","ventas.ver","credito.ver"]}],"eventos":[{"tipo":"pos_venta_registrada","descripcion":"Se registró una venta"}],"hospedaje":"local","esquema":"pos","provisionador":"pos.provisionar_empresa"}$j$::jsonb); end if;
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
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pos' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de pos sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'pos' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de pos (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pos' and (p.prosecdef or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de pos DEFINER o ejecutables por anon', n; end if;
  if has_schema_privilege('anon', 'pos', 'usage') then raise exception 'DESHECHO: anon puede usar el esquema pos'; end if;
  if not exists (select 1 from core.modulos where codigo = 'pos' and esquema = 'pos') then raise exception 'DESHECHO: el módulo pos no quedó en el catálogo'; end if;
end $rv$;
commit;
select jsonb_build_object('paso', 'pos_p00_p02',
  'tablas_pos', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pos' and c.relkind = 'r'),
  'funciones_pos', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pos'),
  'roles_pos', (select count(*) from core.roles where modulo = 'pos' and empresa_id is null),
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
)) as core_verificar_fase0 from m) z)) as pos_p00_p02;
