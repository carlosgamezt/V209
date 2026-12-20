-- NEXA POS · P00 · esquema base del módulo LOCAL de punto de venta sobre NEXA CORE (mismo proyecto de Supabase, esquema propio «pos»).
-- Catálogo (tiendas, categorías, proveedores, productos), inventario por movimientos (kardex inmutable) y regla de mínimo y máximo.
-- No duplica CORE: personas, empresas, roles y permisos vienen de CORE (core_rls). Reglas: empresa_id en toda tabla; RLS con (select core_rls.empresas_con(...));
-- permisos explícitos; funciones SECURITY INVOKER; nada se borra (se desactiva); el kardex no se edita; existencias = suma del kardex (vista security_invoker).
-- Mínimo = venta diaria × (días de entrega + días de seguridad); máximo = mínimo + venta diaria × días de cobertura (7, 15 o 30). Venta diaria = últimos 30 días.
begin;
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
commit;
