-- NEXA Restaurantes R12 (16-dic-2026, Carlos aprobó el prototipo de Inventario: «Me parece, públicalo»).
-- Inventario de insumos y platos vendidos:
--   · res.insumos: catálogo por restaurante con su medida: se cuenta en (unidad, lb, litro…), se compra en (presentación + cuánto trae)
--     y equivalencias por tamaño (p. ej. cebolla mediana ≈ 0.5 lb). La existencia solo cambia por movimientos; las compras recalculan el costo promedio.
--   · res.recetas: ficha técnica por plato (cuánto de cada insumo lleva una porción).
--   · res.inv_movimientos: registro permanente (solo se agrega): compra, merma, ajuste por conteo, venta, devolución.
--   · Descuento automático: al enviar una línea a cocina/barra (o servirla directo) se descuentan los insumos de su receta;
--     si se anula antes de que la estación empiece (comanda «nueva»), regresan.
--   · Permiso nuevo «inventario.gestionar» (administrador y encargado de fábrica). Cocina y barra pueden anotar mermas.
-- Las escrituras de existencia van por funciones SECURITY DEFINER con search_path vacío y verificación explícita del permiso
-- (justificación: la existencia y el registro no se pueden editar a mano; el mesero descuenta insumos sin tener permiso sobre ellos).
-- Lecturas: SECURITY INVOKER con RLS. Aditiva e idempotente. Reversión: restaurante/migraciones/R12_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';

-- ---------- permiso ----------
insert into core.permisos (modulo, codigo, descripcion, sensible)
values ('restaurante', 'inventario.gestionar', 'Inventario: insumos, recetas, entradas, mermas y conteo físico', true)
on conflict (modulo, codigo) do nothing;
insert into core.rol_permisos (rol_id, permiso_modulo, permiso_codigo)
select r.id, 'restaurante', 'inventario.gestionar' from core.roles r
where r.empresa_id is null and r.modulo = 'restaurante' and r.codigo in ('administrador', 'encargado')
  and not exists (select 1 from core.rol_permisos rp where rp.rol_id = r.id and rp.permiso_modulo = 'restaurante' and rp.permiso_codigo = 'inventario.gestionar');

-- ---------- tablas ----------
create table if not exists res.insumos (
  id bigint generated always as identity primary key, empresa_id uuid not null,
  nombre text not null check (length(btrim(nombre)) between 1 and 80), categoria text not null default 'General' check (length(btrim(categoria)) between 1 and 40),
  unidad text not null default 'unidad' check (unidad in ('unidad', 'lb', 'oz', 'kg', 'g', 'litro', 'ml', 'botella')),
  existencia numeric(14,3) not null default 0, minimo numeric(14,3) not null default 0 check (minimo >= 0),
  costo numeric(14,4) not null default 0 check (costo >= 0),
  presentacion text check (presentacion is null or length(btrim(presentacion)) between 1 and 40), factor numeric(14,3) not null default 1 check (factor > 0 and factor <= 100000),
  tamanos jsonb not null default '{}'::jsonb check (jsonb_typeof(tamanos) = 'object'),
  proveedor text check (proveedor is null or length(proveedor) <= 80), vence date, activo boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, nombre));

create table if not exists res.recetas (
  empresa_id uuid not null, producto_id bigint not null references res.productos (id) on delete cascade, insumo_id bigint not null references res.insumos (id),
  cantidad numeric(14,4) not null check (cantidad > 0 and cantidad <= 10000), actualizado_en timestamptz not null default now(),
  primary key (producto_id, insumo_id));
create index if not exists recetas_empresa on res.recetas (empresa_id);
create index if not exists recetas_insumo on res.recetas (insumo_id);

create table if not exists res.inv_movimientos (
  id bigint generated always as identity primary key, empresa_id uuid not null, insumo_id bigint not null references res.insumos (id),
  tipo text not null check (tipo in ('compra', 'merma', 'ajuste', 'venta', 'devolucion')), cantidad numeric(14,3) not null, costo numeric(14,4) not null default 0,
  detalle text check (detalle is null or length(detalle) <= 200), linea_id bigint, creado_por uuid default auth.uid(), creado_por_nombre text check (creado_por_nombre is null or length(creado_por_nombre) <= 60),
  creado_en timestamptz not null default now());
create index if not exists invmov_empresa on res.inv_movimientos (empresa_id, creado_en desc);
create index if not exists invmov_insumo on res.inv_movimientos (insumo_id, creado_en desc);
create index if not exists invmov_linea on res.inv_movimientos (linea_id) where linea_id is not null;

drop trigger if exists insumos_tocar on res.insumos; create trigger insumos_tocar before update on res.insumos for each row execute function res.tocar();
drop trigger if exists recetas_tocar on res.recetas; create trigger recetas_tocar before update on res.recetas for each row execute function res.tocar();

-- la existencia solo cambia dentro de las funciones de movimiento (marca de transacción)
create or replace function res.validar_insumo() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('res.inv_mov', true), '') <> '1' then new.existencia := 0; end if;
    return new;
  end if;
  if new.empresa_id is distinct from old.empresa_id then raise exception 'MESA_SIN_PERMISO: el insumo no cambia de empresa' using errcode = '42501'; end if;
  if new.existencia is distinct from old.existencia and coalesce(current_setting('res.inv_mov', true), '') <> '1' then
    raise exception 'MESA_SIN_PERMISO: la existencia cambia con entradas, mermas o conteo' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists insumos_validar on res.insumos; create trigger insumos_validar before insert or update on res.insumos for each row execute function res.validar_insumo();

create or replace function res.validar_receta() returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from res.productos p where p.id = new.producto_id and p.empresa_id = new.empresa_id) or not exists (select 1 from res.insumos i where i.id = new.insumo_id and i.empresa_id = new.empresa_id) then
    raise exception 'MESA_DATOS: el plato o el insumo no son de este restaurante' using errcode = '22023'; end if;
  if tg_op = 'UPDATE' and (new.empresa_id, new.producto_id, new.insumo_id) is distinct from (old.empresa_id, old.producto_id, old.insumo_id) then
    raise exception 'MESA_SIN_PERMISO: cambia la cantidad o quita el insumo' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists recetas_validar on res.recetas; create trigger recetas_validar before insert or update on res.recetas for each row execute function res.validar_receta();

-- ---------- RLS ----------
alter table res.insumos enable row level security; alter table res.recetas enable row level security; alter table res.inv_movimientos enable row level security;
drop policy if exists insumos_sel on res.insumos; drop policy if exists insumos_ins on res.insumos; drop policy if exists insumos_upd on res.insumos;
drop policy if exists recetas_sel on res.recetas; drop policy if exists recetas_ins on res.recetas; drop policy if exists recetas_upd on res.recetas; drop policy if exists recetas_del on res.recetas;
drop policy if exists invmov_sel on res.inv_movimientos;
create policy insumos_sel on res.insumos for select to authenticated using (empresa_id = any ((select res.emp('inventario.gestionar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[])
  or empresa_id = any ((select res.emp('cocina.operar'))::uuid[]) or empresa_id = any ((select res.emp('barra.operar'))::uuid[]));
create policy insumos_ins on res.insumos for insert to authenticated with check (res.puede(empresa_id, 'inventario.gestionar'));
create policy insumos_upd on res.insumos for update to authenticated using (empresa_id = any ((select res.emp('inventario.gestionar'))::uuid[])) with check (res.puede(empresa_id, 'inventario.gestionar'));
create policy recetas_sel on res.recetas for select to authenticated using (empresa_id = any ((select res.emp('inventario.gestionar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[]) or empresa_id = any ((select res.emp('carta.gestionar'))::uuid[]));
create policy recetas_ins on res.recetas for insert to authenticated with check (res.puede(empresa_id, 'inventario.gestionar') or res.puede(empresa_id, 'carta.gestionar'));
create policy recetas_upd on res.recetas for update to authenticated using (empresa_id = any ((select res.emp('inventario.gestionar'))::uuid[]) or empresa_id = any ((select res.emp('carta.gestionar'))::uuid[]))
  with check (res.puede(empresa_id, 'inventario.gestionar') or res.puede(empresa_id, 'carta.gestionar'));
create policy recetas_del on res.recetas for delete to authenticated using (empresa_id = any ((select res.emp('inventario.gestionar'))::uuid[]) or empresa_id = any ((select res.emp('carta.gestionar'))::uuid[]));
create policy invmov_sel on res.inv_movimientos for select to authenticated using (empresa_id = any ((select res.emp('inventario.gestionar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[]));

revoke all on res.insumos, res.recetas, res.inv_movimientos from public, anon, authenticated;
grant select on res.insumos, res.recetas, res.inv_movimientos to authenticated;
grant insert (empresa_id, nombre, categoria, unidad, minimo, costo, presentacion, factor, tamanos, proveedor, vence, activo) on res.insumos to authenticated;
grant update (nombre, categoria, unidad, minimo, costo, presentacion, factor, tamanos, proveedor, vence, activo) on res.insumos to authenticated;
grant insert (empresa_id, producto_id, insumo_id, cantidad) on res.recetas to authenticated; grant update (cantidad) on res.recetas to authenticated; grant delete on res.recetas to authenticated;

-- ---------- movimientos manuales: compra, merma, ajuste por conteo ----------
-- p_lineas: compra [{insumo, cantidad, costo}] (cantidad y costo en la unidad del insumo); merma [{insumo, cantidad}]; ajuste [{insumo, contado}]
create or replace function res.inv_mov(p_empresa uuid, p_tipo text, p_lineas jsonb, p_detalle text, p_nombre text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare x jsonb; i record; c numeric; co numeric; n int := 0; valor numeric := 0; fuerte int := 0; det text := nullif(btrim(coalesce(p_detalle, '')), '');
begin
  if auth.uid() is null then raise exception 'MESA_SIN_PERMISO: inicia sesión' using errcode = '42501'; end if;
  if p_tipo not in ('compra', 'merma', 'ajuste') then raise exception 'MESA_DATOS: tipo de movimiento no válido' using errcode = '22023'; end if;
  if p_tipo = 'merma' then
    if not (res.puede(p_empresa, 'inventario.gestionar') or res.puede(p_empresa, 'cocina.operar') or res.puede(p_empresa, 'barra.operar')) then raise exception 'MESA_SIN_PERMISO: anotar mermas requiere cocina, barra o inventario' using errcode = '42501'; end if;
    if det is null or length(det) < 3 then raise exception 'MESA_MOTIVO: escribe el motivo de la merma' using errcode = '22023'; end if;
  elsif not res.puede(p_empresa, 'inventario.gestionar') then raise exception 'MESA_SIN_PERMISO: requiere el permiso de inventario' using errcode = '42501'; end if;
  if jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 or jsonb_array_length(p_lineas) > 300 then raise exception 'MESA_DATOS: agrega de 1 a 300 insumos' using errcode = '22023'; end if;
  perform set_config('res.inv_mov', '1', true);
  for x in select * from jsonb_array_elements(p_lineas) loop
    select * into i from res.insumos where id = (x->>'insumo')::bigint and empresa_id = p_empresa for update;
    if i is null then raise exception 'MESA_DATOS: ese insumo no es de este restaurante' using errcode = '22023'; end if;
    if p_tipo = 'compra' then
      c := (x->>'cantidad')::numeric; co := coalesce((x->>'costo')::numeric, i.costo);
      if c is null or c <= 0 or c > 1000000 or co < 0 or co > 1000000 then raise exception 'MESA_DATOS: cantidad o costo no válidos (%)', i.nombre using errcode = '22023'; end if;
      update res.insumos set existencia = existencia + c,
        costo = case when greatest(i.existencia, 0) + c > 0 then round((greatest(i.existencia, 0) * i.costo + c * co) / (greatest(i.existencia, 0) + c), 4) else co end where id = i.id;
      insert into res.inv_movimientos (empresa_id, insumo_id, tipo, cantidad, costo, detalle, creado_por_nombre) values (p_empresa, i.id, 'compra', c, co, left(det, 200), left(p_nombre, 60));
      valor := valor + c * co;
    elsif p_tipo = 'merma' then
      c := (x->>'cantidad')::numeric;
      if c is null or c <= 0 or c > 1000000 then raise exception 'MESA_DATOS: cantidad no válida (%)', i.nombre using errcode = '22023'; end if;
      update res.insumos set existencia = existencia - c where id = i.id;
      insert into res.inv_movimientos (empresa_id, insumo_id, tipo, cantidad, costo, detalle, creado_por_nombre) values (p_empresa, i.id, 'merma', -c, i.costo, left(det, 200), left(p_nombre, 60));
      valor := valor + c * i.costo;
    else
      c := (x->>'contado')::numeric;
      if c is null or c < 0 or c > 1000000 then raise exception 'MESA_DATOS: conteo no válido (%)', i.nombre using errcode = '22023'; end if;
      if c = i.existencia then continue; end if;
      if i.existencia > 0 and abs(c - i.existencia) / i.existencia > 0.05 then fuerte := fuerte + 1; end if;
      update res.insumos set existencia = c where id = i.id;
      insert into res.inv_movimientos (empresa_id, insumo_id, tipo, cantidad, costo, detalle, creado_por_nombre)
      values (p_empresa, i.id, 'ajuste', c - i.existencia, i.costo, left(coalesce(det || ' · ', '') || 'contado ' || trim(to_char(c, 'FM999999990.###')) || ', sistema ' || trim(to_char(i.existencia, 'FM999999990.###')), 200), left(p_nombre, 60));
      valor := valor + (c - i.existencia) * i.costo;
    end if;
    n := n + 1;
  end loop;
  if p_tipo = 'ajuste' and fuerte > 0 and (det is null or length(det) < 3) then raise exception 'MESA_MOTIVO: % insumos difieren más de 5 %%; escribe una nota', fuerte using errcode = '22023'; end if;
  perform set_config('res.inv_mov', '', true);
  return jsonb_build_object('movimientos', n, 'valor', round(valor, 2));
end $$;

-- ---------- descuento automático por venta (disparador de res.lineas) ----------
create or replace function res.inv_por_linea() returns trigger language plpgsql security definer set search_path = '' as $$
declare r record; k text;
begin
  if old.estado = 'nuevo' and new.estado in ('enviado', 'servido') then
    if not exists (select 1 from res.recetas where producto_id = new.producto_id) then return null; end if;
    perform set_config('res.inv_mov', '1', true);
    for r in select rc.insumo_id, rc.cantidad * new.cantidad as c, i.costo from res.recetas rc join res.insumos i on i.id = rc.insumo_id where rc.producto_id = new.producto_id and i.empresa_id = new.empresa_id loop
      update res.insumos set existencia = existencia - r.c where id = r.insumo_id;
      insert into res.inv_movimientos (empresa_id, insumo_id, tipo, cantidad, costo, detalle, linea_id, creado_por_nombre) values (new.empresa_id, r.insumo_id, 'venta', -r.c, r.costo, left(new.cantidad || ' × ' || new.nombre, 200), new.id, 'Venta');
    end loop;
    perform set_config('res.inv_mov', '', true);
  elsif new.estado = 'anulado' and old.estado = 'enviado' and old.comanda_id is not null
        and exists (select 1 from res.comandas k where k.id = old.comanda_id and k.estado = 'nueva')
        and exists (select 1 from res.inv_movimientos m where m.linea_id = new.id and m.tipo = 'venta')
        and not exists (select 1 from res.inv_movimientos m where m.linea_id = new.id and m.tipo = 'devolucion') then
    perform set_config('res.inv_mov', '1', true);
    for r in select m.insumo_id, -sum(m.cantidad) as c, max(m.costo) as costo from res.inv_movimientos m where m.linea_id = new.id and m.tipo = 'venta' group by m.insumo_id loop
      update res.insumos set existencia = existencia + r.c where id = r.insumo_id;
      insert into res.inv_movimientos (empresa_id, insumo_id, tipo, cantidad, costo, detalle, linea_id, creado_por_nombre) values (new.empresa_id, r.insumo_id, 'devolucion', r.c, r.costo, left('Anulado antes de preparar: ' || new.nombre, 200), new.id, 'Venta');
    end loop;
    perform set_config('res.inv_mov', '', true);
  end if;
  return null;
end $$;
drop trigger if exists lineas_inventario on res.lineas;
create trigger lineas_inventario after update of estado on res.lineas for each row when (old.estado is distinct from new.estado) execute function res.inv_por_linea();

-- ---------- lecturas (SECURITY INVOKER) ----------
-- platos vendidos en el periodo y en el periodo anterior del mismo largo (líneas enviadas o servidas, no anuladas)
create or replace function res.inv_ranking(p_empresa uuid, p_desde timestamptz, p_hasta timestamptz) returns jsonb language plpgsql stable set search_path = '' as $$
declare largo interval := p_hasta - p_desde;
begin
  if not (res.puede(p_empresa, 'inventario.gestionar') or res.puede(p_empresa, 'reportes.ver')) then raise exception 'MESA_SIN_PERMISO: requiere ver reportes o inventario' using errcode = '42501'; end if;
  if p_hasta <= p_desde or largo > interval '400 days' then raise exception 'MESA_DATOS: el periodo va de 1 día a 400 días' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('p', producto_id, 'u', u, 'v', v, 'ua', ua, 'va', va)) from (
    select l.producto_id,
      sum(l.cantidad) filter (where l.creado_en >= p_desde) as u, sum(l.cantidad * l.precio) filter (where l.creado_en >= p_desde) as v,
      coalesce(sum(l.cantidad) filter (where l.creado_en < p_desde), 0) as ua, coalesce(sum(l.cantidad * l.precio) filter (where l.creado_en < p_desde), 0) as va
    from res.lineas l where l.empresa_id = p_empresa and l.estado in ('enviado', 'listo', 'servido') and l.creado_en >= p_desde - largo and l.creado_en < p_hasta
    group by l.producto_id) q), '[]'::jsonb);
end $$;

-- consumo por ventas de los últimos N días por insumo y resumen diario de ventas descontadas
create or replace function res.inv_consumo(p_empresa uuid, p_dias int) returns jsonb language plpgsql stable set search_path = '' as $$
declare d int := least(greatest(coalesce(p_dias, 7), 1), 90);
begin
  if not (res.puede(p_empresa, 'inventario.gestionar') or res.puede(p_empresa, 'reportes.ver')) then raise exception 'MESA_SIN_PERMISO: requiere ver reportes o inventario' using errcode = '42501'; end if;
  return jsonb_build_object(
    'insumos', coalesce((select jsonb_object_agg(insumo_id::text, c) from (select insumo_id, -sum(cantidad) as c from res.inv_movimientos where empresa_id = p_empresa and tipo in ('venta', 'devolucion') and creado_en >= now() - make_interval(days => d) group by insumo_id) q), '{}'::jsonb),
    'dias', coalesce((select jsonb_agg(jsonb_build_object('dia', dia, 'lineas', n, 'valor', v) order by dia desc) from (
      select to_char(creado_en at time zone 'America/Guatemala', 'YYYY-MM-DD') as dia, count(distinct linea_id) as n, round(-sum(cantidad * costo), 2) as v
      from res.inv_movimientos where empresa_id = p_empresa and tipo = 'venta' and creado_en >= now() - make_interval(days => d) group by 1) q), '[]'::jsonb));
end $$;

revoke all on function res.inv_mov(uuid, text, jsonb, text, text), res.inv_ranking(uuid, timestamptz, timestamptz), res.inv_consumo(uuid, int) from public, anon;
grant execute on function res.inv_mov(uuid, text, jsonb, text, text), res.inv_ranking(uuid, timestamptz, timestamptz), res.inv_consumo(uuid, int) to authenticated;
revoke all on function res.inv_por_linea(), res.validar_insumo(), res.validar_receta() from public, anon, authenticated;

-- ---------- La Casa del Marisco: catálogo inicial de insumos (existencia 0: se carga con el primer conteo) y recetas de sus platos ----------
do $s$
declare e uuid; n int;
begin
  select count(*) into n from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo' where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja';
  if n <> 1 then raise notice 'R12: La Casa del Marisco no es única (%), sin catálogo inicial', n; return; end if;
  select em.id into e from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo' where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja';
  if exists (select 1 from res.insumos where empresa_id = e) then return; end if;
  perform set_config('res.inv_mov', '1', true);
  insert into res.insumos (empresa_id, nombre, categoria, unidad, minimo, costo, presentacion, factor, tamanos, proveedor)
  select e, v.n, v.c, v.u, v.m, v.co, v.pr, v.f, v.t::jsonb, null from (values
    ('Camarón mediano','Mariscos','lb',10,48,null,1,'{}'), ('Filete de tilapia','Mariscos','lb',8,32,null,1,'{}'), ('Mojarra entera 24 oz','Mariscos','unidad',12,28,null,1,'{}'),
    ('Pulpo','Mariscos','lb',3,65,null,1,'{}'), ('Calamar en anillos','Mariscos','lb',4,38,null,1,'{}'), ('Mejillón','Mariscos','lb',3,30,null,1,'{}'),
    ('Pechuga de pollo','Carnes','lb',8,16,null,1,'{}'), ('Puyaso / lomito de res','Carnes','lb',6,58,null,1,'{"porción de 8 oz":0.5}'), ('Chorizo','Carnes','unidad',20,3.5,'paquete',10,'{}'),
    ('Huevo','Abarrotes','unidad',60,1.25,'cartón',30,'{}'), ('Frijol volteado','Abarrotes','lb',6,7,'bolsa',5,'{}'), ('Arroz','Abarrotes','lb',15,5,'arroba',25,'{}'),
    ('Pasta fettuccine','Abarrotes','lb',4,9,null,1,'{}'), ('Empanizador','Abarrotes','lb',2,12,'bolsa',2,'{}'), ('Aceite','Abarrotes','litro',6,22,'galón',3.78,'{}'),
    ('Tortilla','Panadería','unidad',150,0.35,'ciento',100,'{}'), ('Pan francés','Panadería','unidad',30,0.75,'docena',12,'{}'),
    ('Crema','Lácteos','lb',4,18,null,1,'{}'), ('Queso fresco','Lácteos','lb',3,24,null,1,'{}'), ('Crema para cocinar','Lácteos','litro',3,32,null,1,'{}'), ('Yogurt natural','Lácteos','litro',2,26,null,1,'{}'),
    ('Plátano','Verduras y frutas','unidad',20,2,null,1,'{}'), ('Papa','Verduras y frutas','lb',15,4,'red',50,'{"pequeña":0.25,"mediana":0.4,"grande":0.6}'),
    ('Limón','Verduras y frutas','unidad',100,0.4,'ciento',100,'{}'), ('Tomate','Verduras y frutas','lb',10,6,'caja',45,'{"pequeño":0.2,"mediano":0.33,"grande":0.5}'),
    ('Cebolla','Verduras y frutas','lb',8,5,'red',25,'{"pequeña":0.33,"mediana":0.5,"grande":0.75}'), ('Aguacate','Verduras y frutas','unidad',15,6,null,1,'{}'),
    ('Naranja','Verduras y frutas','unidad',40,1,'ciento',100,'{}'), ('Fruta para smoothie','Verduras y frutas','lb',4,14,null,1,'{}'),
    ('Salsa diabla (preparada aquí)','Producción propia','litro',1,40,null,1,'{}'),
    ('Cerveza Gallo','Bebidas de reventa','botella',72,9.5,'caja',24,'{}'), ('Cerveza Corona','Bebidas de reventa','botella',48,13,'caja',24,'{}'),
    ('Gaseosa botella','Bebidas de reventa','botella',48,5,'fardo',12,'{}'), ('Agua pura 750 ml','Bebidas de reventa','botella',24,3.5,'fardo',12,'{}')
  ) as v(n, c, u, m, co, pr, f, t);
  perform set_config('res.inv_mov', '', true);
  insert into res.recetas (empresa_id, producto_id, insumo_id, cantidad)
  select e, p.id, i.id, r.q from (values
    ('Motuleño','Huevo',2),('Motuleño','Tortilla',2),('Motuleño','Frijol volteado',0.25),('Motuleño','Plátano',1),('Motuleño','Crema',0.06),('Motuleño','Queso fresco',0.06),('Motuleño','Tomate',0.15),
    ('Desayuno de la abuelita','Huevo',2),('Desayuno de la abuelita','Frijol volteado',0.25),('Desayuno de la abuelita','Plátano',1),('Desayuno de la abuelita','Crema',0.06),('Desayuno de la abuelita','Queso fresco',0.06),('Desayuno de la abuelita','Pan francés',2),
    ('Asado de la abuelita','Puyaso / lomito de res',0.25),('Asado de la abuelita','Frijol volteado',0.25),('Asado de la abuelita','Plátano',1),('Asado de la abuelita','Crema',0.06),('Asado de la abuelita','Tortilla',2),('Asado de la abuelita','Cebolla',0.1),
    ('Buffet desayuno','Huevo',2),('Buffet desayuno','Frijol volteado',0.3),('Buffet desayuno','Plátano',1),('Buffet desayuno','Pan francés',2),('Buffet desayuno','Crema',0.08),('Buffet desayuno','Queso fresco',0.08),('Buffet desayuno','Fruta para smoothie',0.25),('Buffet desayuno','Naranja',2),
    ('Buffet desayuno infantil','Huevo',1),('Buffet desayuno infantil','Frijol volteado',0.15),('Buffet desayuno infantil','Plátano',0.5),('Buffet desayuno infantil','Pan francés',1),('Buffet desayuno infantil','Fruta para smoothie',0.15),('Buffet desayuno infantil','Naranja',1),
    ('Filete de tilapia a la diabla','Filete de tilapia',0.5),('Filete de tilapia a la diabla','Salsa diabla (preparada aquí)',0.1),('Filete de tilapia a la diabla','Arroz',0.25),('Filete de tilapia a la diabla','Aguacate',0.5),('Filete de tilapia a la diabla','Limón',2),('Filete de tilapia a la diabla','Tortilla',3),
    ('Mojarra frita 24 oz','Mojarra entera 24 oz',1),('Mojarra frita 24 oz','Aceite',0.25),('Mojarra frita 24 oz','Arroz',0.25),('Mojarra frita 24 oz','Aguacate',0.5),('Mojarra frita 24 oz','Tortilla',3),('Mojarra frita 24 oz','Limón',2),
    ('Alfredo con camarón','Pasta fettuccine',0.3),('Alfredo con camarón','Crema para cocinar',0.15),('Alfredo con camarón','Camarón mediano',0.3),('Alfredo con camarón','Queso fresco',0.05),('Alfredo con camarón','Pan francés',2),
    ('Alfredo con pollo','Pasta fettuccine',0.3),('Alfredo con pollo','Crema para cocinar',0.15),('Alfredo con pollo','Pechuga de pollo',0.3),('Alfredo con pollo','Queso fresco',0.05),('Alfredo con pollo','Pan francés',2),
    ('Ceviche de camarón mediano','Camarón mediano',0.35),('Ceviche de camarón mediano','Limón',8),('Ceviche de camarón mediano','Tomate',0.15),('Ceviche de camarón mediano','Cebolla',0.1),('Ceviche de camarón mediano','Aguacate',0.5),
    ('Camarones al ajillo','Camarón mediano',0.55),('Camarones al ajillo','Aceite',0.05),('Camarones al ajillo','Arroz',0.25),('Camarones al ajillo','Papa',0.3),('Camarones al ajillo','Limón',2),
    ('Camarones empanizados','Camarón mediano',0.5),('Camarones empanizados','Empanizador',0.1),('Camarones empanizados','Aceite',0.1),('Camarones empanizados','Papa',0.35),('Camarones empanizados','Limón',2),
    ('Calamar al ajillo','Calamar en anillos',0.4),('Calamar al ajillo','Aceite',0.05),('Calamar al ajillo','Arroz',0.25),('Calamar al ajillo','Limón',2),
    ('Pulpo con camarón empanizado','Pulpo',0.5),('Pulpo con camarón empanizado','Camarón mediano',0.4),('Pulpo con camarón empanizado','Empanizador',0.1),('Pulpo con camarón empanizado','Aceite',0.1),('Pulpo con camarón empanizado','Papa',0.35),
    ('Mejillones al ajillo','Mejillón',0.7),('Mejillones al ajillo','Aceite',0.05),('Mejillones al ajillo','Pan francés',3),('Mejillones al ajillo','Limón',2),
    ('Caldo de mariscos mediano','Camarón mediano',0.2),('Caldo de mariscos mediano','Filete de tilapia',0.2),('Caldo de mariscos mediano','Mejillón',0.2),('Caldo de mariscos mediano','Calamar en anillos',0.1),('Caldo de mariscos mediano','Tomate',0.2),('Caldo de mariscos mediano','Cebolla',0.1),('Caldo de mariscos mediano','Limón',2),('Caldo de mariscos mediano','Tortilla',3),
    ('Lomito 8 oz','Puyaso / lomito de res',0.55),('Lomito 8 oz','Papa',0.4),('Lomito 8 oz','Frijol volteado',0.2),('Lomito 8 oz','Tortilla',3),('Lomito 8 oz','Aguacate',0.5),
    ('Smoothies','Fruta para smoothie',0.35),('Smoothies','Yogurt natural',0.15),
    ('Jugo de naranja grande','Naranja',5),
    ('Cerveza Gallo','Cerveza Gallo',1),('Cerveza Corona','Cerveza Corona',1),('Gaseosa botella','Gaseosa botella',1),('Agua pura en botella 750 ml','Agua pura 750 ml',1)
  ) as r(pn, inn, q)
  join res.productos p on p.empresa_id = e and p.nombre = r.pn
  join res.insumos i on i.empresa_id = e and i.nombre = r.inn
  on conflict (producto_id, insumo_id) do nothing;
end $s$;

select jsonb_build_object('paso', 'restaurante_r12_inventario',
  'permiso', exists (select 1 from core.permisos where modulo = 'restaurante' and codigo = 'inventario.gestionar'),
  'roles_con_permiso', (select count(*) from core.rol_permisos rp join core.roles r on r.id = rp.rol_id where r.empresa_id is null and r.modulo = 'restaurante' and rp.permiso_codigo = 'inventario.gestionar'),
  'tablas_rls', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'res' and c.relname in ('insumos', 'recetas', 'inv_movimientos') and c.relrowsecurity),
  'anon', (select count(*) from information_schema.role_table_grants where table_schema = 'res' and table_name in ('insumos', 'recetas', 'inv_movimientos') and grantee = 'anon'),
  'marisco_insumos', (select count(*) from res.insumos i join core.empresas em on em.id = i.empresa_id where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja'),
  'marisco_recetas', (select count(*) from res.recetas r join core.empresas em on em.id = r.empresa_id where em.nombre_comercial = 'La Casa del Marisco' and em.estado <> 'baja')) as restaurante_r12;
commit;
