-- NEXA POS · P03–P04 (auditoría de POS aprobada por Carlos el 21-dic-2026): turnos y cierre de caja, devoluciones, clave del encargado, precio por mayor y descuento con tope,
-- reporte de ventas, conteo físico y factura FEL de PRUEBAS en el cobro. GENERADO por pos/herramientas/generar_auto_p03.py desde las migraciones probadas. NO EDITAR A MANO.
-- Solo toca el esquema «pos» (no public, hot, res, pis, her ni FEL). Una transacción; lock_timeout 5 s; si cualquier comprobación falla, todo se deshace.
-- Reversión: pos/migraciones/P_reversion.sql (renombra el esquema a pos_respaldo_AAAAMMDDHHMI, no borra nada).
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
  if to_regclass('core.parametros') is null or to_regprocedure('core_rls.puede(uuid,text,text)') is null or to_regprocedure('core.permisos_de(uuid,uuid,text)') is null then raise exception 'Detenido: NEXA CORE no está instalado'; end if;
  if to_regclass('pos.ventas') is null or to_regprocedure('pos.vender(bigint,jsonb,jsonb,bigint,integer,text)') is null then raise exception 'Detenido: NEXA POS P00–P02 no está instalado'; end if;
end $g$;
-- ====== P03_caja_control ======
-- NEXA POS · P03 (21-dic-2026, auditoría de POS aprobada por Carlos: «Me parece muy bien. Agrega los cambios y públicalo»).
-- Control de caja y de anulaciones, sin tocar lo ya vendido:
--   · Turnos de caja por cajero y tienda: abrir con fondo, cerrar contando billetes y monedas; Nexa calcula lo esperado (fondo + efectivo − devoluciones en efectivo),
--     la diferencia y exige nota si no cuadra. Las ventas y abonos nuevos quedan ligados al turno abierto de quien cobra.
--   · Clave del encargado (4 a 6 números) para que un cajero anule o devuelva con autorización. La clave se guarda con sal y sha256; nadie puede leerla.
--     La comprueba pos.autoriza_clave, la ÚNICA función SECURITY DEFINER de POS (justificación: el cajero debe validar la clave de otra persona sin poder leerla);
--     tope de 5 intentos fallidos cada 15 minutos por persona.
--   · Devolución parcial por producto y cantidad (inventario de regreso, dinero sale del turno). Anular con clave deja quién pidió y quién autorizó.
--   · Precio por mayor (desde N unidades) y descuento por línea con tope por rol (config: descuento_cajero 5 %, descuento_encargado 15 %).
--   · Reporte de ventas por rango (una consulta en PostgreSQL) y conteo físico de inventario en una sola llamada.
-- Aditiva e idempotente: columnas nuevas con valor por omisión, tablas nuevas con RLS, funciones nuevas o reemplazadas con la misma interfaz más parámetros opcionales.

-- ===== columnas nuevas =====
alter table pos.productos add column if not exists precio_mayor numeric(12,2), add column if not exists cantidad_mayor numeric(12,2);
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'productos_mayor_check') then
    alter table pos.productos add constraint productos_mayor_check check ((precio_mayor is null or precio_mayor >= 0) and (cantidad_mayor is null or cantidad_mayor > 0)); end if;
end $c$;
grant update (precio_mayor, cantidad_mayor) on pos.productos to authenticated;
alter table pos.venta_lineas add column if not exists precio_lista numeric(12,2), add column if not exists descuento numeric(5,2) not null default 0;
alter table pos.ventas add column if not exists turno_id bigint, add column if not exists autorizado_por uuid, add column if not exists devuelto numeric(12,2) not null default 0;
alter table pos.abonos add column if not exists turno_id bigint;
create index if not exists ventas_turno_idx on pos.ventas (turno_id) where turno_id is not null;
create index if not exists abonos_turno_idx on pos.abonos (turno_id) where turno_id is not null;
grant update (autorizado_por, devuelto) on pos.ventas to authenticated;

-- kardex: nuevo tipo «devolucion» (entra al inventario; solo lo registra pos.devolver)
alter table pos.kardex drop constraint if exists kardex_tipo_check;
alter table pos.kardex add constraint kardex_tipo_check check (tipo in ('inicial', 'compra', 'ajuste', 'merma', 'venta', 'anulacion', 'devolucion'));
create or replace function pos.validar_kardex() returns trigger language plpgsql set search_path = '' as $$
begin
  new.creado_por := auth.uid(); new.creado_en := now();
  if new.tipo in ('venta', 'anulacion') then
    if not pos.via_funcion() or new.venta_id is null then raise exception 'POS_KARDEX: las salidas por venta solo las registra la venta' using errcode = '42501'; end if;
    if new.tipo = 'venta' and new.cantidad > 0 or new.tipo = 'anulacion' and new.cantidad < 0 then raise exception 'POS_KARDEX: signo no válido' using errcode = '23514'; end if;
  elsif new.tipo = 'devolucion' then
    if not pos.via_funcion() or new.venta_id is not null then raise exception 'POS_KARDEX: las devoluciones solo las registra la devolución' using errcode = '42501'; end if;
    if new.cantidad < 0 then raise exception 'POS_KARDEX: una devolución suma existencia' using errcode = '23514'; end if;
  else
    if new.venta_id is not null then raise exception 'POS_KARDEX: solo las ventas llevan venta_id' using errcode = '23514'; end if;
    if not core_rls.puede(new.empresa_id, 'pos', 'inventario.ajustar') then raise exception 'POS_SIN_PERMISO: registrar compras, ajustes o mermas requiere inventario.ajustar' using errcode = '42501'; end if;
    if new.tipo in ('compra', 'inicial') and new.cantidad < 0 then raise exception 'POS_KARDEX: una compra o inventario inicial suma existencia' using errcode = '23514'; end if;
    if new.tipo = 'merma' and new.cantidad > 0 then raise exception 'POS_KARDEX: una merma resta existencia' using errcode = '23514'; end if;
    if new.tipo in ('ajuste', 'merma') and length(btrim(coalesce(new.motivo, ''))) = 0 then raise exception 'POS_MOTIVO: un ajuste o merma requiere motivo' using errcode = '23514'; end if;
  end if;
  return new;
end $$;

-- ===== turnos de caja =====
create table if not exists pos.turnos (
  id bigint generated always as identity primary key, empresa_id uuid not null, tienda_id bigint not null, usuario_id uuid not null, usuario_nombre text not null default 'Cajero',
  numero text, fondo numeric(12,2) not null check (fondo between 0 and 1000000), abierto_en timestamptz not null default now(),
  estado text not null default 'abierto' check (estado in ('abierto', 'cerrado')), cerrado_en timestamptz, cerrado_por uuid,
  conteo jsonb, contado numeric(12,2), esperado numeric(12,2), diferencia numeric(12,2), nota text check (nota is null or length(nota) <= 300), resumen jsonb,
  actualizado_en timestamptz not null default now(), unique (empresa_id, id), foreign key (empresa_id, tienda_id) references pos.tiendas (empresa_id, id));
create unique index if not exists turnos_uno_abierto on pos.turnos (tienda_id, usuario_id) where estado = 'abierto';
create index if not exists turnos_empresa_idx on pos.turnos (empresa_id, abierto_en desc);

-- ===== devoluciones =====
create table if not exists pos.devoluciones (
  id bigint generated always as identity primary key, empresa_id uuid not null, venta_id bigint not null, tienda_id bigint not null, turno_id bigint, numero text,
  total numeric(12,2) not null check (total > 0), metodo text not null default 'Efectivo' check (metodo in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito')),
  motivo text not null check (length(btrim(motivo)) between 1 and 200), autorizado_por uuid, creado_por uuid, creado_en timestamptz not null default now(),
  unique (empresa_id, id), foreign key (empresa_id, venta_id) references pos.ventas (empresa_id, id));
create index if not exists devoluciones_venta_idx on pos.devoluciones (venta_id);
create index if not exists devoluciones_turno_idx on pos.devoluciones (turno_id) where turno_id is not null;
create table if not exists pos.devolucion_lineas (
  id bigint generated always as identity primary key, empresa_id uuid not null, devolucion_id bigint not null, venta_linea_id bigint not null references pos.venta_lineas (id), producto_id bigint not null,
  cantidad numeric(12,2) not null check (cantidad > 0), subtotal numeric(12,2) not null check (subtotal >= 0),
  foreign key (empresa_id, devolucion_id) references pos.devoluciones (empresa_id, id));
create index if not exists devolucion_lineas_linea_idx on pos.devolucion_lineas (venta_linea_id);

-- ===== clave del encargado =====
create table if not exists pos.claves (empresa_id uuid not null, user_id uuid not null default auth.uid(), sal text not null, hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  actualizado_en timestamptz not null default now(), primary key (empresa_id, user_id));
create table if not exists pos.clave_intentos (id bigint generated always as identity primary key, user_id uuid not null, empresa_id uuid not null, ok boolean not null, en timestamptz not null default now());
create index if not exists clave_intentos_idx on pos.clave_intentos (user_id, en desc);

-- solo las funciones escriben turnos y devoluciones (misma marca que ventas)
do $$ declare t text; begin foreach t in array array['turnos','devoluciones','devolucion_lineas'] loop
  execute format('drop trigger if exists %1$s_solo_funcion on pos.%1$s; create trigger %1$s_solo_funcion before insert or update on pos.%1$s for each row execute function pos.solo_por_funcion()', t);
  execute format('alter table pos.%I enable row level security', t);
end loop; end $$;
drop trigger if exists turnos_tocar on pos.turnos; create trigger turnos_tocar before update on pos.turnos for each row execute function pos.tocar_actualizado();
alter table pos.claves enable row level security; alter table pos.clave_intentos enable row level security;

drop policy if exists turnos_sel on pos.turnos; drop policy if exists turnos_ins on pos.turnos; drop policy if exists turnos_upd on pos.turnos;
create policy turnos_sel on pos.turnos for select to authenticated using (usuario_id = (select auth.uid()) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.anular'))::uuid[]));
create policy turnos_ins on pos.turnos for insert to authenticated with check (usuario_id = (select auth.uid()) and core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
create policy turnos_upd on pos.turnos for update to authenticated using (usuario_id = (select auth.uid()) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.anular'))::uuid[]))
  with check (usuario_id = (select auth.uid()) or core_rls.puede(empresa_id, 'pos', 'ventas.anular'));
drop policy if exists devol_sel on pos.devoluciones; drop policy if exists devol_ins on pos.devoluciones; drop policy if exists devol_upd on pos.devoluciones;
create policy devol_sel on pos.devoluciones for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]));
create policy devol_ins on pos.devoluciones for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
create policy devol_upd on pos.devoluciones for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[])) with check (core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
drop policy if exists devlin_sel on pos.devolucion_lineas; drop policy if exists devlin_ins on pos.devolucion_lineas;
create policy devlin_sel on pos.devolucion_lineas for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]));
create policy devlin_ins on pos.devolucion_lineas for insert to authenticated with check (core_rls.puede(empresa_id, 'pos', 'ventas.vender'));
drop policy if exists claves_sel on pos.claves; drop policy if exists claves_ins on pos.claves; drop policy if exists claves_upd on pos.claves;
create policy claves_sel on pos.claves for select to authenticated using (user_id = (select auth.uid()));
create policy claves_ins on pos.claves for insert to authenticated with check (user_id = (select auth.uid()) and core_rls.puede(empresa_id, 'pos', 'ventas.anular'));
create policy claves_upd on pos.claves for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and core_rls.puede(empresa_id, 'pos', 'ventas.anular'));

revoke all on pos.turnos, pos.devoluciones, pos.devolucion_lineas, pos.claves, pos.clave_intentos from public, anon, authenticated;
grant select, insert on pos.turnos, pos.devoluciones, pos.devolucion_lineas to authenticated;
grant update (numero, estado, cerrado_en, cerrado_por, conteo, contado, esperado, diferencia, nota, resumen) on pos.turnos to authenticated; grant update (numero, total) on pos.devoluciones to authenticated;
-- de la clave solo se ve si existe y cuándo se cambió; el hash y la sal nunca se leen desde la app
grant select (empresa_id, user_id, actualizado_en) on pos.claves to authenticated; grant insert (empresa_id, user_id, sal, hash) on pos.claves to authenticated; grant update (sal, hash, actualizado_en) on pos.claves to authenticated;

-- nombre visible de quien está conectado (para el turno y el reporte), sin leer CORE
create or replace function pos._nombre_actual() returns text language sql stable set search_path = '' as $$
  select left(coalesce(nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'nombre'), ''), nullif(split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 1), ''), 'Cajero'), 60) $$;
-- turno abierto de quien llama en una tienda
create or replace function pos._turno_de(p_tienda bigint) returns bigint language sql stable set search_path = '' as $$
  select id from pos.turnos where tienda_id = p_tienda and usuario_id = auth.uid() and estado = 'abierto' $$;

-- resumen de un turno: ventas, pagos por método, abonos, devoluciones y efectivo esperado (una consulta)
create or replace function pos.turno_resumen(p_turno bigint) returns jsonb language sql stable security invoker set search_path = '' as $$
  with t as (select * from pos.turnos where id = p_turno),
  pv as (select p.metodo, sum(p.monto) m from pos.pagos p join pos.ventas v on v.id = p.venta_id where v.turno_id = p_turno and v.estado <> 'anulada' group by p.metodo),
  pa as (select p.metodo, sum(p.monto) m from pos.pagos p join pos.abonos a on a.id = p.abono_id where a.turno_id = p_turno and not a.anulado group by p.metodo),
  dv as (select metodo, sum(total) m, count(*) n from pos.devoluciones where turno_id = p_turno group by metodo),
  vs as (select count(*) filter (where estado <> 'anulada') n, coalesce(sum(total) filter (where estado <> 'anulada'), 0) tot, count(*) filter (where estado = 'anulada') an,
                coalesce(sum(total) filter (where estado = 'anulada'), 0) an_tot, coalesce(sum(a_credito) filter (where estado <> 'anulada'), 0) cred from pos.ventas where turno_id = p_turno),
  me as (select m.metodo, coalesce((select m from pv where pv.metodo = m.metodo), 0) ventas, coalesce((select m from pa where pa.metodo = m.metodo), 0) abonos, coalesce((select m from dv where dv.metodo = m.metodo), 0) devoluciones
         from (values ('Efectivo'), ('Tarjeta'), ('Transferencia'), ('Depósito')) m (metodo))
  select jsonb_build_object('turno_id', t.id, 'numero', t.numero, 'estado', t.estado, 'usuario', t.usuario_nombre, 'abierto_en', t.abierto_en, 'cerrado_en', t.cerrado_en, 'fondo', t.fondo,
    'ventas', vs.n, 'vendido', vs.tot, 'a_credito', vs.cred, 'anuladas', vs.an, 'anulado', vs.an_tot,
    'devoluciones', coalesce((select sum(n) from dv), 0), 'devuelto', coalesce((select sum(m) from dv), 0),
    'metodos', (select jsonb_agg(jsonb_build_object('metodo', metodo, 'ventas', ventas, 'abonos', abonos, 'devoluciones', devoluciones, 'neto', ventas + abonos - devoluciones) order by metodo = 'Efectivo' desc, metodo) from me),
    'efectivo_esperado', t.fondo + (select ventas + abonos - devoluciones from me where metodo = 'Efectivo'),
    'contado', t.contado, 'diferencia', t.diferencia, 'nota', t.nota)
  from t, vs $$;

create or replace function pos.abrir_turno(p_tienda bigint, p_fondo numeric) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare td pos.tiendas; t pos.turnos;
begin
  select * into td from pos.tiendas where id = p_tienda and activo;
  if td.id is null then raise exception 'POS_TIENDA: tienda no encontrada' using errcode = '22023'; end if;
  if not core_rls.puede(td.empresa_id, 'pos', 'ventas.vender') then raise exception 'POS_SIN_PERMISO: abrir caja requiere ventas.vender' using errcode = '42501'; end if;
  if p_fondo is null or p_fondo < 0 or p_fondo > 1000000 then raise exception 'POS_FONDO: escribe el fondo inicial (0 si no hay)' using errcode = '22023'; end if;
  select * into t from pos.turnos where tienda_id = p_tienda and usuario_id = auth.uid() and estado = 'abierto';
  if t.id is not null then return pos.turno_resumen(t.id); end if;
  perform set_config('pos.via', 'funcion', true);
  insert into pos.turnos (empresa_id, tienda_id, usuario_id, usuario_nombre, fondo) values (td.empresa_id, p_tienda, auth.uid(), pos._nombre_actual(), round(p_fondo, 2)) returning * into t;
  update pos.turnos set numero = 'T-' || lpad(t.id::text, 5, '0') where id = t.id;
  perform set_config('pos.via', '', true);
  return pos.turno_resumen(t.id);
end $$;

-- turno abierto de quien llama (null si no tiene)
create or replace function pos.turno_actual(p_tienda bigint) returns jsonb language sql stable security invoker set search_path = '' as $$
  select pos.turno_resumen(pos._turno_de(p_tienda)) where pos._turno_de(p_tienda) is not null $$;

-- CERRAR turno: conteo por denominación {"200":3,"100":5,...}; la diferencia se calcula aquí; nota obligatoria si no cuadra
create or replace function pos.cerrar_turno(p_turno bigint, p_conteo jsonb, p_nota text default null) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare t pos.turnos; r jsonb; k text; c numeric; tot numeric := 0; esp numeric; dif numeric;
begin
  select * into t from pos.turnos where id = p_turno;
  if t.id is null then raise exception 'POS_TURNO: turno no encontrado' using errcode = '22023'; end if;
  if t.usuario_id is distinct from auth.uid() and not core_rls.puede(t.empresa_id, 'pos', 'ventas.anular') then raise exception 'POS_SIN_PERMISO: solo quien abrió el turno o el encargado lo cierra' using errcode = '42501'; end if;
  if t.estado <> 'abierto' then raise exception 'POS_TURNO: el turno ya está cerrado' using errcode = '23514'; end if;
  if p_conteo is null or jsonb_typeof(p_conteo) <> 'object' then raise exception 'POS_CONTEO: cuenta el efectivo de la gaveta' using errcode = '22023'; end if;
  for k, c in select key, round(coalesce(nullif(value #>> '{}', ''), '0')::numeric, 0) from jsonb_each(p_conteo) loop
    if k not in ('200', '100', '50', '20', '10', '5', '1', '0.50', '0.25', '0.10', '0.05', '0.01') then raise exception 'POS_CONTEO: denominación no válida (%)', k using errcode = '22023'; end if;
    if c < 0 or c > 100000 then raise exception 'POS_CONTEO: cantidad no válida' using errcode = '22023'; end if;
    tot := tot + c * k::numeric;
  end loop;
  r := pos.turno_resumen(t.id); esp := (r ->> 'efectivo_esperado')::numeric; dif := round(tot - esp, 2);
  if dif <> 0 and length(btrim(coalesce(p_nota, ''))) = 0 then raise exception 'POS_NOTA: la caja no cuadra (diferencia %); escribe qué pasó', dif using errcode = '23514'; end if;
  perform set_config('pos.via', 'funcion', true);
  update pos.turnos set estado = 'cerrado', cerrado_en = now(), cerrado_por = auth.uid(), conteo = p_conteo, contado = round(tot, 2), esperado = esp, diferencia = dif,
    nota = nullif(left(btrim(coalesce(p_nota, '')), 300), ''), resumen = r where id = t.id;
  perform set_config('pos.via', '', true);
  return pos.turno_resumen(t.id);
end $$;

-- ===== clave del encargado =====
create or replace function pos.fijar_clave(p_empresa uuid, p_clave text) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare s text; h text;
begin
  if not core_rls.puede(p_empresa, 'pos', 'ventas.anular') then raise exception 'POS_SIN_PERMISO: la clave de autorización es para el encargado o administrador' using errcode = '42501'; end if;
  if coalesce(p_clave, '') !~ '^[0-9]{4,6}$' then raise exception 'POS_CLAVE: la clave debe tener de 4 a 6 números' using errcode = '22023'; end if;
  if p_clave ~ '^(.)\1+$' or position(p_clave in '0123456789') > 0 or position(p_clave in '9876543210') > 0 then raise exception 'POS_CLAVE: evita números repetidos o seguidos (1234, 0000)' using errcode = '22023'; end if;
  s := md5(random()::text || clock_timestamp()::text || coalesce(auth.uid()::text, '')); h := encode(sha256(convert_to(s || p_clave, 'UTF8')), 'hex');
  update pos.claves set sal = s, hash = h, actualizado_en = now() where empresa_id = p_empresa and user_id = auth.uid();
  if not found then insert into pos.claves (empresa_id, user_id, sal, hash) values (p_empresa, auth.uid(), s, h); end if;
  return jsonb_build_object('ok', true);
end $$;
create or replace function pos.tiene_clave(p_empresa uuid) returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from pos.claves where empresa_id = p_empresa and user_id = auth.uid()) $$;

-- ÚNICA función DEFINER de POS: compara la clave escrita con las claves de quienes pueden anular en la empresa, sin revelar ninguna.
-- Solo responde a quien vende en esa empresa; cada intento queda registrado; 5 fallos en 15 minutos bloquean a quien intenta.
create or replace function pos.autoriza_clave(p_empresa uuid, p_clave text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; fallos int;
begin
  if auth.uid() is null or not core_rls.puede(p_empresa, 'pos', 'ventas.vender') then return jsonb_build_object('ok', false, 'error', 'POS_SIN_PERMISO: no vendes en esta empresa'); end if;
  select count(*) into fallos from pos.clave_intentos where user_id = auth.uid() and not ok and en > now() - interval '15 minutes';
  if fallos >= 5 then return jsonb_build_object('ok', false, 'error', 'POS_CLAVE_BLOQUEADA: demasiados intentos; espera 15 minutos'); end if;
  if coalesce(p_clave, '') ~ '^[0-9]{4,6}$' then
    select c.user_id into u from pos.claves c
     where c.empresa_id = p_empresa and c.hash = encode(sha256(convert_to(c.sal || p_clave, 'UTF8')), 'hex') and 'ventas.anular' = any (core.permisos_de(p_empresa, c.user_id, 'pos')) limit 1;
  end if;
  insert into pos.clave_intentos (user_id, empresa_id, ok) values (auth.uid(), p_empresa, u is not null);
  if u is null then return jsonb_build_object('ok', false, 'error', 'POS_CLAVE: la clave del encargado no es correcta'); end if;
  return jsonb_build_object('ok', true, 'autoriza', u);
end $$;

-- ===== VENDER (misma llamada de siempre + turno, precio por mayor y descuento por línea con tope por rol) =====
create or replace function pos.vender(p_tienda bigint, p_lineas jsonb, p_pagos jsonb default '[]'::jsonb, p_cliente bigint default null, p_plazo int default null, p_nota text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare e uuid; cfg jsonb; cli pos.clientes; v pos.ventas; l jsonb; p pos.productos; tot numeric := 0; pg jsonb; pag numeric := 0; ef numeric := 0; resto numeric; v_cambio numeric := 0;
  pl int; cr pos.creditos; usado numeric; vencidos int; v_aviso text := null; regla text; x jsonb; q numeric; apl numeric; tienda pos.tiendas; tr bigint; d numeric; tope numeric; pu numeric; st numeric;
begin
  select * into tienda from pos.tiendas where id = p_tienda and activo;
  if tienda.id is null then raise exception 'POS_TIENDA: tienda no encontrada' using errcode = '22023'; end if;
  e := tienda.empresa_id;
  if not core_rls.puede(e, 'pos', 'ventas.vender') then raise exception 'POS_SIN_PERMISO: vender requiere ventas.vender' using errcode = '42501'; end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then raise exception 'POS_VENTA: la venta no tiene productos' using errcode = '22023'; end if;
  if jsonb_array_length(p_lineas) > 300 then raise exception 'POS_VENTA: máximo 300 líneas' using errcode = '22023'; end if;
  select coalesce(datos, '{}'::jsonb) into cfg from pos.config where empresa_id = e;
  tr := pos._turno_de(p_tienda);
  if tr is null and coalesce((cfg ->> 'exigir_turno')::boolean, true) then raise exception 'POS_TURNO: abre tu turno de caja antes de vender' using errcode = '23514'; end if;
  tope := case when core_rls.puede(e, 'pos', 'ventas.anular') then coalesce((cfg ->> 'descuento_encargado')::numeric, 15) else coalesce((cfg ->> 'descuento_cajero')::numeric, 5) end;
  if p_cliente is not null then select * into cli from pos.clientes where id = p_cliente and empresa_id = e and activo; if cli.id is null then raise exception 'POS_CLIENTE: cliente no encontrado' using errcode = '22023'; end if; end if;
  perform set_config('pos.via', 'funcion', true);
  insert into pos.ventas (empresa_id, tienda_id, cliente_id, nit, nombre_cliente, total, nota, creado_por, turno_id)
    values (e, p_tienda, cli.id, coalesce(cli.nit, 'CF'), coalesce(cli.nombre, 'Consumidor final'), 0, nullif(btrim(coalesce(p_nota, '')), ''), auth.uid(), tr) returning * into v;
  for l in select * from jsonb_array_elements(p_lineas) loop
    q := round(coalesce((l ->> 'cantidad')::numeric, 0), 2);
    if q <= 0 then raise exception 'POS_VENTA: cantidad no válida' using errcode = '22023'; end if;
    d := round(coalesce((l ->> 'descuento')::numeric, 0), 2);
    if d < 0 or d > 100 then raise exception 'POS_DESCUENTO: descuento no válido' using errcode = '22023'; end if;
    if d > tope then raise exception 'POS_DESCUENTO: tu tope de descuento es % %%', trim_scale(tope) using errcode = '42501'; end if;
    select * into p from pos.productos where id = (l ->> 'producto_id')::bigint and empresa_id = e and activo;
    if p.id is null then raise exception 'POS_PRODUCTO: producto no encontrado o inactivo' using errcode = '22023'; end if;
    pu := case when p.precio_mayor is not null and p.cantidad_mayor is not null and q >= p.cantidad_mayor then p.precio_mayor else p.precio end;
    st := round(q * pu * (100 - d) / 100, 2);
    insert into pos.venta_lineas (empresa_id, venta_id, producto_id, descripcion, cantidad, precio, subtotal, precio_lista, descuento) values (e, v.id, p.id, p.nombre, q, pu, st, p.precio, d);
    tot := tot + st;
    if coalesce((cfg ->> 'vender_sin_existencia')::boolean, true) is false and coalesce((select sum(k.cantidad) from pos.kardex k where k.tienda_id = p_tienda and k.producto_id = p.id), 0) < q then
      raise exception 'POS_EXISTENCIA: no hay suficiente % en esta tienda', p.nombre using errcode = '23514'; end if;
  end loop;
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
    'credito_id', cr.id, 'credito', cr.numero, 'vence', cr.vence, 'aviso', v.aviso, 'turno_id', tr);
end $$;

-- ABONAR: igual que antes; el abono queda en el turno abierto de quien cobra (si tiene uno)
create or replace function pos.abonar(p_credito bigint, p_pagos jsonb) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare c pos.creditos; s numeric; pg jsonb; m numeric; a pos.abonos; x jsonb; tr bigint;
begin
  select * into c from pos.creditos where id = p_credito;
  if c.id is null then raise exception 'POS_CREDITO: crédito no encontrado' using errcode = '22023'; end if;
  if not core_rls.puede(c.empresa_id, 'pos', 'credito.cobrar') then raise exception 'POS_SIN_PERMISO: abonar requiere credito.cobrar' using errcode = '42501'; end if;
  if c.estado <> 'abierto' then raise exception 'POS_CREDITO: el crédito ya está %', c.estado using errcode = '23514'; end if;
  select saldo into s from pos.creditos_saldo where id = c.id;
  pg := pos._pagos_validos(p_pagos); select coalesce(sum((y ->> 'monto')::numeric), 0) into m from jsonb_array_elements(pg) y;
  if m <= 0 then raise exception 'POS_ABONO: indica el monto del abono' using errcode = '22023'; end if;
  if m > s then raise exception 'POS_ABONO: el abono supera el saldo (%)', s using errcode = '23514'; end if;
  select id into tr from pos.turnos where usuario_id = auth.uid() and empresa_id = c.empresa_id and estado = 'abierto' order by abierto_en desc limit 1;
  perform set_config('pos.via', 'funcion', true);
  insert into pos.abonos (empresa_id, credito_id, monto, creado_por, turno_id) values (c.empresa_id, c.id, m, auth.uid(), tr) returning * into a;
  update pos.abonos set recibo = 'AB-' || lpad(a.id::text, 6, '0') where id = a.id returning * into a;
  for x in select y from jsonb_array_elements(pg) y loop
    insert into pos.pagos (empresa_id, abono_id, metodo, monto, recibido, boleta, fecha_pago, verificado) values (c.empresa_id, a.id, x ->> 'metodo', (x ->> 'monto')::numeric, case when x ->> 'metodo' = 'Efectivo' then (x ->> 'monto')::numeric end, x ->> 'boleta', (x ->> 'fecha_pago')::date, (x ->> 'verificado')::boolean);
  end loop;
  if m = s then update pos.creditos set estado = 'pagado' where id = c.id; end if;
  perform set_config('pos.via', '', true);
  return jsonb_build_object('abono_id', a.id, 'recibo', a.recibo, 'monto', m, 'saldo', s - m, 'estado', case when m = s then 'pagado' else 'abierto' end, 'turno_id', tr);
end $$;

-- ANULAR con clave: quien tiene ventas.anular anula directo; un cajero necesita la clave de un encargado. Clave incorrecta = respuesta {ok:false} (el intento queda registrado).
create or replace function pos.anular_con_clave(p_venta bigint, p_motivo text, p_clave text default null) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v pos.ventas; aut uuid; r jsonb;
begin
  select * into v from pos.ventas where id = p_venta;
  if v.id is null then raise exception 'POS_VENTA: venta no encontrada' using errcode = '22023'; end if;
  if v.estado = 'anulada' then raise exception 'POS_VENTA: ya está anulada' using errcode = '23514'; end if;
  if length(btrim(coalesce(p_motivo, ''))) = 0 then raise exception 'POS_MOTIVO: anular requiere motivo' using errcode = '23514'; end if;
  if exists (select 1 from pos.abonos a join pos.creditos c on c.id = a.credito_id where c.venta_id = v.id and not a.anulado) then raise exception 'POS_VENTA: el crédito de esta venta tiene abonos; anúlalos primero' using errcode = '23514'; end if;
  if exists (select 1 from pos.devoluciones d where d.venta_id = v.id) then raise exception 'POS_VENTA: esta venta ya tiene devoluciones; devuelve el resto en lugar de anular' using errcode = '23514'; end if;
  if core_rls.puede(v.empresa_id, 'pos', 'ventas.anular') then aut := auth.uid();
  elsif core_rls.puede(v.empresa_id, 'pos', 'ventas.vender') then
    r := pos.autoriza_clave(v.empresa_id, p_clave);
    if not (r ->> 'ok')::boolean then return r; end if;
    aut := (r ->> 'autoriza')::uuid;
  else raise exception 'POS_SIN_PERMISO: anular requiere ventas.anular o la clave del encargado' using errcode = '42501'; end if;
  perform set_config('pos.via', 'funcion', true);
  update pos.ventas set estado = 'anulada', anulada_motivo = btrim(p_motivo), autorizado_por = aut where id = v.id;
  update pos.creditos set estado = 'anulado' where venta_id = v.id;
  insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit, venta_id, referencia, motivo)
    select k.empresa_id, k.tienda_id, k.producto_id, 'anulacion', -k.cantidad, k.costo_unit, v.id, 'Anula ' || v.numero, left(btrim(p_motivo), 200) from pos.kardex k where k.venta_id = v.id and k.tipo = 'venta';
  perform set_config('pos.via', '', true);
  return jsonb_build_object('ok', true, 'autorizado_por', aut);
end $$;
-- la anulación de siempre (encargado) pasa por la misma lógica
create or replace function pos.anular_venta(p_venta bigint, p_motivo text) returns void language plpgsql security invoker set search_path = '' as $$
declare v pos.ventas; r jsonb;
begin
  select * into v from pos.ventas where id = p_venta;
  if v.id is null then raise exception 'POS_VENTA: venta no encontrada' using errcode = '22023'; end if;
  if not core_rls.puede(v.empresa_id, 'pos', 'ventas.anular') then raise exception 'POS_SIN_PERMISO: anular requiere ventas.anular' using errcode = '42501'; end if;
  r := pos.anular_con_clave(p_venta, p_motivo, null);
end $$;

-- DEVOLVER parte de una venta pagada: p_lineas [{"linea_id":1,"cantidad":1}]. El inventario regresa y el dinero sale del turno abierto de quien devuelve.
create or replace function pos.devolver(p_venta bigint, p_lineas jsonb, p_motivo text, p_clave text default null, p_metodo text default 'Efectivo') returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v pos.ventas; cfg jsonb; aut uuid; r jsonb; l jsonb; vl pos.venta_lineas; q numeric; ya numeric; tot numeric := 0; dv pos.devoluciones; tr bigint; sub numeric;
begin
  select * into v from pos.ventas where id = p_venta;
  if v.id is null then raise exception 'POS_VENTA: venta no encontrada' using errcode = '22023'; end if;
  if not core_rls.puede(v.empresa_id, 'pos', 'ventas.vender') and not core_rls.puede(v.empresa_id, 'pos', 'ventas.anular') then raise exception 'POS_SIN_PERMISO: devolver requiere ventas.vender' using errcode = '42501'; end if;
  if v.estado <> 'pagada' then raise exception 'POS_DEVOLUCION: solo se devuelve una venta pagada (una venta a crédito se anula)' using errcode = '23514'; end if;
  if length(btrim(coalesce(p_motivo, ''))) = 0 then raise exception 'POS_MOTIVO: la devolución requiere motivo' using errcode = '23514'; end if;
  if coalesce(p_metodo, '') not in ('Efectivo', 'Tarjeta', 'Transferencia', 'Depósito') then raise exception 'POS_PAGO: método no válido' using errcode = '22023'; end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 or jsonb_array_length(p_lineas) > 300 then raise exception 'POS_DEVOLUCION: elige qué productos se devuelven' using errcode = '22023'; end if;
  select coalesce(datos, '{}'::jsonb) into cfg from pos.config where empresa_id = v.empresa_id;
  tr := pos._turno_de(v.tienda_id);
  if tr is null and p_metodo = 'Efectivo' and coalesce((cfg ->> 'exigir_turno')::boolean, true) then raise exception 'POS_TURNO: abre tu turno de caja para devolver efectivo' using errcode = '23514'; end if;
  if core_rls.puede(v.empresa_id, 'pos', 'ventas.anular') then aut := auth.uid();
  else
    r := pos.autoriza_clave(v.empresa_id, p_clave);
    if not (r ->> 'ok')::boolean then return r; end if;
    aut := (r ->> 'autoriza')::uuid;
  end if;
  perform set_config('pos.via', 'funcion', true);
  insert into pos.devoluciones (empresa_id, venta_id, tienda_id, turno_id, total, metodo, motivo, autorizado_por, creado_por) values (v.empresa_id, v.id, v.tienda_id, tr, 0.01, p_metodo, left(btrim(p_motivo), 200), aut, auth.uid()) returning * into dv;
  for l in select * from jsonb_array_elements(p_lineas) loop
    q := round(coalesce((l ->> 'cantidad')::numeric, 0), 2);
    if q <= 0 then continue; end if;
    select * into vl from pos.venta_lineas where id = (l ->> 'linea_id')::bigint and venta_id = v.id;
    if vl.id is null then raise exception 'POS_DEVOLUCION: ese producto no es de esta venta' using errcode = '22023'; end if;
    select coalesce(sum(cantidad), 0) into ya from pos.devolucion_lineas where venta_linea_id = vl.id;
    if q > vl.cantidad - ya then raise exception 'POS_DEVOLUCION: de % solo quedan % por devolver', vl.descripcion, trim_scale(vl.cantidad - ya) using errcode = '23514'; end if;
    sub := round(vl.subtotal * q / vl.cantidad, 2);
    insert into pos.devolucion_lineas (empresa_id, devolucion_id, venta_linea_id, producto_id, cantidad, subtotal) values (v.empresa_id, dv.id, vl.id, vl.producto_id, q, sub);
    insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit, referencia, motivo)
      values (v.empresa_id, v.tienda_id, vl.producto_id, 'devolucion', q, (select max(k.costo_unit) from pos.kardex k where k.venta_id = v.id and k.producto_id = vl.producto_id and k.tipo = 'venta'), 'Dev D-' || lpad(dv.id::text, 5, '0') || ' de ' || v.numero, left(btrim(p_motivo), 200));
    tot := tot + sub;
  end loop;
  if tot <= 0 then raise exception 'POS_DEVOLUCION: elige qué productos se devuelven' using errcode = '22023'; end if;
  update pos.devoluciones set total = tot, numero = 'D-' || lpad(dv.id::text, 5, '0') where id = dv.id returning * into dv;
  update pos.ventas set devuelto = devuelto + tot where id = v.id;
  perform set_config('pos.via', '', true);
  return jsonb_build_object('ok', true, 'devolucion_id', dv.id, 'numero', dv.numero, 'total', dv.total, 'metodo', dv.metodo, 'autorizado_por', aut, 'turno_id', tr);
end $$;

-- REPORTE de ventas de una tienda entre dos fechas (Guatemala): totales, ganancia bruta, por día, por cajero, por método y más vendidos. Una sola consulta.
create or replace function pos.reporte_ventas(p_tienda bigint, p_desde date, p_hasta date) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare e uuid; r jsonb;
begin
  select empresa_id into e from pos.tiendas where id = p_tienda;
  if e is null then raise exception 'POS_TIENDA: tienda no encontrada' using errcode = '22023'; end if;
  if not core_rls.puede(e, 'pos', 'ventas.ver') then raise exception 'POS_SIN_PERMISO: ver ventas requiere ventas.ver' using errcode = '42501'; end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then raise exception 'POS_RANGO: elige un rango de hasta un año' using errcode = '22023'; end if;
  with v as (select v.*, (v.creado_en at time zone 'America/Guatemala')::date dia from pos.ventas v where v.tienda_id = p_tienda and v.creado_en >= (p_desde::timestamp at time zone 'America/Guatemala') and v.creado_en < ((p_hasta + 1)::timestamp at time zone 'America/Guatemala')),
  ok as (select * from v where estado <> 'anulada'),
  costo as (select k.venta_id, -sum(k.cantidad * coalesce(k.costo_unit, 0)) c from pos.kardex k where k.venta_id in (select id from ok) and k.tipo = 'venta' group by k.venta_id),
  dev as (select d.venta_id, sum(d.total) t, sum((select sum(dl.cantidad * coalesce((select max(k.costo_unit) from pos.kardex k where k.venta_id = d.venta_id and k.producto_id = dl.producto_id and k.tipo = 'venta'), 0)) from pos.devolucion_lineas dl where dl.devolucion_id = d.id)) c
          from pos.devoluciones d where d.venta_id in (select id from ok) group by d.venta_id),
  neto as (select ok.*, ok.total - coalesce(dev.t, 0) vendido, coalesce(costo.c, 0) - coalesce(dev.c, 0) costo, coalesce(t.usuario_nombre, 'Sin turno') cajero
           from ok left join costo on costo.venta_id = ok.id left join dev on dev.venta_id = ok.id left join pos.turnos t on t.id = ok.turno_id),
  lin as (select vl.producto_id, max(vl.descripcion) nombre, sum(vl.cantidad) u, sum(vl.subtotal) m from pos.venta_lineas vl where vl.venta_id in (select id from ok) group by vl.producto_id)
  select jsonb_build_object('desde', p_desde, 'hasta', p_hasta,
    'vendido', coalesce((select sum(vendido) from neto), 0), 'costo', coalesce((select sum(costo) from neto), 0), 'ganancia', coalesce((select sum(vendido - costo) from neto), 0),
    'ventas', (select count(*) from ok), 'ticket', coalesce((select round(avg(total), 2) from ok), 0), 'a_credito', coalesce((select sum(a_credito) from ok), 0),
    'anuladas', (select count(*) from v where estado = 'anulada'), 'anulado', coalesce((select sum(total) from v where estado = 'anulada'), 0),
    'devoluciones', coalesce((select count(*) from pos.devoluciones d where d.venta_id in (select id from ok)), 0), 'devuelto', coalesce((select sum(t) from dev), 0),
    'por_dia', coalesce((select jsonb_agg(jsonb_build_object('dia', dia, 'vendido', s, 'ventas', n) order by dia) from (select dia, sum(vendido) s, count(*) n from neto group by dia) x), '[]'::jsonb),
    'por_cajero', coalesce((select jsonb_agg(jsonb_build_object('cajero', cajero, 'vendido', s, 'ventas', n, 'ganancia', g) order by s desc) from (select cajero, sum(vendido) s, count(*) n, sum(vendido - costo) g from neto group by cajero) x), '[]'::jsonb),
    'por_metodo', coalesce((select jsonb_agg(jsonb_build_object('metodo', metodo, 'monto', s, 'ventas', n) order by s desc) from (select p.metodo, sum(p.monto) s, count(distinct p.venta_id) n from pos.pagos p where p.venta_id in (select id from ok) group by p.metodo) x), '[]'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('producto_id', producto_id, 'nombre', nombre, 'unidades', u, 'monto', m) order by m desc) from (select * from lin order by m desc limit 10) x), '[]'::jsonb))
  into r;
  return r;
end $$;

-- CONTEO físico: p_items [{"producto_id":1,"contado":16}]; registra un ajuste por cada diferencia (motivo obligatorio). Una sola llamada.
create or replace function pos.ajustar_conteo(p_tienda bigint, p_items jsonb, p_motivo text) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare e uuid; it jsonb; p pos.productos; ex numeric; c numeric; n int := 0; falt numeric := 0; sobr numeric := 0;
begin
  select empresa_id into e from pos.tiendas where id = p_tienda and activo;
  if e is null then raise exception 'POS_TIENDA: tienda no encontrada' using errcode = '22023'; end if;
  if not core_rls.puede(e, 'pos', 'inventario.ajustar') then raise exception 'POS_SIN_PERMISO: el conteo requiere inventario.ajustar' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_motivo, ''))) = 0 then raise exception 'POS_MOTIVO: el conteo requiere motivo' using errcode = '23514'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 2000 then raise exception 'POS_CONTEO: no hay productos contados' using errcode = '22023'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    c := round(coalesce((it ->> 'contado')::numeric, -1), 2);
    if c < 0 then raise exception 'POS_CONTEO: cantidad contada no válida' using errcode = '22023'; end if;
    select * into p from pos.productos where id = (it ->> 'producto_id')::bigint and empresa_id = e;
    if p.id is null then raise exception 'POS_PRODUCTO: producto no encontrado' using errcode = '22023'; end if;
    select coalesce(sum(cantidad), 0) into ex from pos.kardex where tienda_id = p_tienda and producto_id = p.id;
    if c <> ex then
      insert into pos.kardex (empresa_id, tienda_id, producto_id, tipo, cantidad, costo_unit, referencia, motivo) values (e, p_tienda, p.id, 'ajuste', c - ex, p.costo, 'Conteo físico', left(btrim(p_motivo), 200));
      n := n + 1;
      if c < ex then falt := falt + (ex - c) * p.costo; else sobr := sobr + (c - ex) * p.costo; end if;
    end if;
  end loop;
  return jsonb_build_object('ajustados', n, 'faltante', round(falt, 2), 'sobrante', round(sobr, 2));
end $$;

revoke all on function pos._nombre_actual(), pos._turno_de(bigint), pos.turno_resumen(bigint), pos.abrir_turno(bigint, numeric), pos.turno_actual(bigint), pos.cerrar_turno(bigint, jsonb, text),
  pos.fijar_clave(uuid, text), pos.tiene_clave(uuid), pos.autoriza_clave(uuid, text), pos.anular_con_clave(bigint, text, text), pos.devolver(bigint, jsonb, text, text, text),
  pos.reporte_ventas(bigint, date, date), pos.ajustar_conteo(bigint, jsonb, text) from public, anon;
grant execute on function pos._nombre_actual(), pos._turno_de(bigint), pos.turno_resumen(bigint), pos.abrir_turno(bigint, numeric), pos.turno_actual(bigint), pos.cerrar_turno(bigint, jsonb, text),
  pos.fijar_clave(uuid, text), pos.tiene_clave(uuid), pos.autoriza_clave(uuid, text), pos.anular_con_clave(bigint, text, text), pos.devolver(bigint, jsonb, text, text, text),
  pos.reporte_ventas(bigint, date, date), pos.ajustar_conteo(bigint, jsonb, text) to authenticated;
-- ====== P04_fel_pruebas ======
-- NEXA POS · P04 (21-dic-2026, auditoría aprobada por Carlos): factura FEL de PRUEBAS (Digifact TEST) integrada en el cobro, consulta de NIT/DPI y envío por WhatsApp,
-- igual que NEXA Pisos PI01 y Restaurantes: la función «pos-fel» usa el MOTOR DE FEL (copia en hotel-fel/_fel) con sus garantías (preparar, huella del emisor, un solo envío, conciliar si es incierto).
--   · pos.fel_documentos / fel_operaciones / fel_artefactos / fel_bitacora / fel_envios: solo los escribe la función; authenticated solo LEE documentos y envíos de sus empresas.
--   · pos.fel_habilitadas: empresas que pueden usar Digifact TEST (toda empresa con POS activo; solo PRUEBAS, nunca producción).
--   · pos.fel_contexto(venta): SECURITY INVOKER; qué se factura y quién puede lo decide la sesión de quien llama (RLS + core_rls.puede).
--   · pos.fel_marcar(venta, serie, número): solo la función del servidor la ejecuta.
-- Aditiva e idempotente. No toca Planes de Acción, Hotel, Restaurantes, Pisos ni NEXA FEL.
alter table pos.ventas add column if not exists fel_serie text, add column if not exists fel_numero text;

set local lock_timeout = '5s';
do $g$ begin
  if to_regclass('pos.ventas') is null or to_regclass('pos.turnos') is null then raise exception 'Detenido: P04 requiere NEXA POS P00–P03'; end if;
end $g$;

create table if not exists pos.fel_habilitadas (empresa_id uuid primary key, nota text, creado_en timestamptz not null default now());

create table if not exists pos.fel_documentos (
  id uuid primary key default gen_random_uuid(), empresa_id uuid not null, venta_id bigint not null references pos.ventas (id),
  receptor jsonb not null check (jsonb_typeof(receptor) = 'object' and receptor ->> 'tipoId' in ('NIT', 'CUI', 'CF')),
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array' and jsonb_array_length(lineas) between 1 and 200),
  total numeric(12,2) not null check (total > 0),
  estado_fiscal text not null default 'ninguno' check (estado_fiscal in ('ninguno', 'certificado')),
  autorizacion text, serie text, numero text, fecha_certificacion text,
  ambiente text not null default 'test' check (ambiente = 'test'),
  creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, id), unique (venta_id),
  check (estado_fiscal = 'ninguno' or (autorizacion is not null and serie is not null and numero is not null))
);
create table if not exists pos.fel_operaciones (
  id uuid primary key, empresa_id uuid not null, documento_id uuid not null, referencia uuid not null unique,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'), huella_emisor text not null, fecha_emision text not null, establecimiento integer not null, total text not null,
  estado text not null check (estado in ('preparada', 'enviando', 'certificada', 'rechazada', 'desconocida', 'no_enviada')),
  creada_ms bigint not null, actualizada_ms bigint not null, actor_id uuid not null,
  intento_del_documento integer not null default 0, intentos_conciliacion integer not null default 0, renovaciones integer not null default 0 check (renovaciones between 0 and 3),
  resultado jsonb, proveedor text not null default 'digifact' check (proveedor = 'digifact'), ambiente text not null default 'test' check (ambiente = 'test'),
  creado_en timestamptz not null default now(),
  foreign key (empresa_id, documento_id) references pos.fel_documentos (empresa_id, id)
);
create unique index if not exists fel_op_una_que_bloquea_uq on pos.fel_operaciones (documento_id) where estado in ('enviando', 'certificada', 'desconocida');
create unique index if not exists fel_op_autorizacion_uq on pos.fel_operaciones (empresa_id, (resultado ->> 'autorizacion')) where estado = 'certificada';
create index if not exists fel_op_documento_idx on pos.fel_operaciones (empresa_id, documento_id);
create table if not exists pos.fel_artefactos (
  id bigint generated always as identity primary key, empresa_id uuid not null, documento_id uuid not null, operacion_id uuid not null references pos.fel_operaciones (id),
  tipo text not null check (tipo in ('xml', 'pdf')), nombre text not null, mime text not null check (mime in ('application/xml', 'application/pdf')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'), tamano integer not null check (tamano between 1 and 5242880), contenido bytea not null,
  creado_en timestamptz not null default now(), unique (operacion_id, tipo)
);
create table if not exists pos.fel_bitacora (
  id bigint generated always as identity primary key, empresa_id uuid not null, actor_id uuid, evento text not null check (length(evento) <= 80),
  detalle jsonb not null default '{}'::jsonb, creado_en timestamptz not null default now()
);
create index if not exists fel_bitacora_empresa_idx on pos.fel_bitacora (empresa_id, creado_en desc);
-- envíos por WhatsApp: el teléfono se guarda completo solo para poder reintentar; la pantalla muestra los últimos 4 dígitos
create table if not exists pos.fel_envios (
  id bigint generated always as identity primary key, empresa_id uuid not null, documento_id uuid not null references pos.fel_documentos (id),
  canal text not null default 'whatsapp' check (canal = 'whatsapp'), telefono text not null check (telefono ~ '^[1-9][0-9]{7,14}$'),
  estado text not null check (estado in ('aceptado', 'rechazado', 'fallido')), codigo text, mensaje_id text, actor_id uuid, creado_en timestamptz not null default now()
);
create index if not exists fel_envios_doc_idx on pos.fel_envios (documento_id, creado_en desc);

create or replace function pos.fel_guardia_operacion() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'POS_FEL: las operaciones fiscales no se borran' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.documento_id, new.referencia, new.hash, new.huella_emisor, new.fecha_emision, new.establecimiento, new.total, new.creada_ms, new.actor_id, new.intento_del_documento, new.proveedor, new.ambiente)
     is distinct from (old.id, old.empresa_id, old.documento_id, old.referencia, old.hash, old.huella_emisor, old.fecha_emision, old.establecimiento, old.total, old.creada_ms, old.actor_id, old.intento_del_documento, old.proveedor, old.ambiente) then
    raise exception 'POS_FEL: los datos de una operación preparada no cambian' using errcode = '42501';
  end if;
  if old.estado in ('certificada', 'rechazada', 'no_enviada') then raise exception 'POS_FEL: la operación «%» ya está cerrada', old.estado using errcode = '42501'; end if;
  if not ((old.estado = 'preparada' and new.estado in ('preparada', 'enviando', 'no_enviada'))
       or (old.estado = 'enviando' and new.estado in ('certificada', 'rechazada', 'desconocida', 'no_enviada'))
       or (old.estado = 'desconocida' and new.estado in ('desconocida', 'certificada'))) then
    raise exception 'POS_FEL: transición no válida % → %', old.estado, new.estado using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists fel_guardia_operacion on pos.fel_operaciones;
create trigger fel_guardia_operacion before update or delete on pos.fel_operaciones for each row execute function pos.fel_guardia_operacion();
create or replace function pos.fel_guardia_documento() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'POS_FEL: los documentos fiscales no se borran' using errcode = '42501'; end if;
  if old.estado_fiscal = 'certificado' then raise exception 'POS_FEL: un documento certificado no cambia' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.venta_id, new.ambiente) is distinct from (old.id, old.empresa_id, old.venta_id, old.ambiente) then raise exception 'POS_FEL: el documento no cambia de venta' using errcode = '42501'; end if;
  if (new.receptor, new.lineas, new.total) is distinct from (old.receptor, old.lineas, old.total)
     and exists (select 1 from pos.fel_operaciones o where o.documento_id = old.id and o.estado in ('enviando', 'certificada', 'desconocida')) then
    raise exception 'POS_FEL: el documento ya se envió a Digifact; no se modifica' using errcode = '42501';
  end if;
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists fel_guardia_documento on pos.fel_documentos;
create trigger fel_guardia_documento before update or delete on pos.fel_documentos for each row execute function pos.fel_guardia_documento();
create or replace function pos.fel_solo_insercion() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'POS_FEL: % es de solo inserción', tg_table_name using errcode = '42501'; end $$;
drop trigger if exists fel_artefactos_solo_insercion on pos.fel_artefactos;
create trigger fel_artefactos_solo_insercion before update or delete on pos.fel_artefactos for each row execute function pos.fel_solo_insercion();
drop trigger if exists fel_bitacora_solo_insercion on pos.fel_bitacora;
create trigger fel_bitacora_solo_insercion before update or delete on pos.fel_bitacora for each row execute function pos.fel_solo_insercion();
drop trigger if exists fel_envios_solo_insercion on pos.fel_envios;
create trigger fel_envios_solo_insercion before update or delete on pos.fel_envios for each row execute function pos.fel_solo_insercion();

alter table pos.fel_habilitadas enable row level security; alter table pos.fel_documentos enable row level security; alter table pos.fel_operaciones enable row level security;
alter table pos.fel_artefactos enable row level security; alter table pos.fel_bitacora enable row level security; alter table pos.fel_envios enable row level security;
revoke all on pos.fel_habilitadas, pos.fel_documentos, pos.fel_operaciones, pos.fel_artefactos, pos.fel_bitacora, pos.fel_envios from public, anon, authenticated;
grant select (id, empresa_id, venta_id, receptor, total, estado_fiscal, autorizacion, serie, numero, fecha_certificacion, ambiente, creado_en) on pos.fel_documentos to authenticated;
grant select (id, empresa_id, documento_id, estado, codigo, creado_en) on pos.fel_envios to authenticated;
drop policy if exists fel_doc_sel on pos.fel_documentos; drop policy if exists fel_env_sel on pos.fel_envios;
create policy fel_doc_sel on pos.fel_documentos for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.ver'))::uuid[]));
create policy fel_env_sel on pos.fel_envios for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.vender'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('pos', 'ventas.ver'))::uuid[]));

-- lo que se factura: la venta tal como la ve quien llama (RLS). Precio de la línea = precio aplicado (por mayor si tocó); el descuento de la línea va en quetzales.
create or replace function pos.fel_contexto(p_venta bigint) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v record; v_lin jsonb; v_suma numeric; tel text;
begin
  select id, empresa_id, estado, numero, total, devuelto, nit, nombre_cliente, cliente_id into v from pos.ventas where id = p_venta;
  if v.id is null then raise exception 'POS_NO_EXISTE: venta no encontrada' using errcode = 'P0002'; end if;
  if v.estado = 'anulada' then raise exception 'POS_FEL: una venta anulada no se factura' using errcode = '42501'; end if;
  if v.devuelto > 0 then raise exception 'POS_FEL: esta venta tiene devoluciones; factúrala antes de devolver' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('tipo', 'Bien', 'descripcion', left(descripcion, 120), 'cantidad', trim_scale(cantidad)::text, 'precioUnitario', (precio::numeric(12,2))::text,
           'descuento', (greatest(round(cantidad * precio, 2) - subtotal, 0)::numeric(12,2))::text) order by id), '[]'::jsonb), coalesce(sum(subtotal), 0)
    into v_lin, v_suma from pos.venta_lineas where venta_id = v.id;
  if jsonb_array_length(v_lin) = 0 or abs(v_suma - v.total) > 0.005 then
    v_lin := jsonb_build_array(jsonb_build_object('tipo', 'Bien', 'descripcion', 'Productos varios', 'cantidad', '1', 'precioUnitario', (v.total::numeric(12,2))::text, 'descuento', '0'));
  end if;
  if v.cliente_id is not null then select telefono into tel from pos.clientes where id = v.cliente_id; end if;
  return jsonb_build_object('empresa_id', v.empresa_id, 'venta_id', v.id, 'actor', auth.uid(), 'etiqueta', 'Venta ' || v.numero,
    'puede_certificar', core_rls.puede(v.empresa_id, 'pos', 'ventas.vender'), 'puede_ver', core_rls.puede(v.empresa_id, 'pos', 'ventas.vender') or core_rls.puede(v.empresa_id, 'pos', 'ventas.ver'),
    'total', v.total, 'nit', v.nit, 'nombre', v.nombre_cliente, 'telefono', tel, 'lineas', v_lin);
end $$;
-- para consultar un NIT antes de cobrar: solo dice si quien llama vende en esa empresa
create or replace function pos.fel_contexto_empresa(p_empresa uuid) returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('empresa_id', p_empresa, 'actor', auth.uid(), 'puede_certificar', core_rls.puede(p_empresa, 'pos', 'ventas.vender'), 'puede_ver', core_rls.puede(p_empresa, 'pos', 'ventas.vender')) $$;
-- anota serie y número en la venta (una sola vez) cuando la factura quedó certificada; la llama solo la función del servidor
create or replace function pos.fel_marcar(p_venta bigint, p_serie text, p_numero text) returns boolean language plpgsql set search_path = '' as $$
declare n int;
begin
  perform set_config('pos.via', 'funcion', true);
  update pos.ventas v set fel_serie = upper(p_serie), fel_numero = p_numero
   where v.id = p_venta and v.fel_serie is null and p_serie ~* '^[A-Z0-9]{4,20}$' and p_numero ~ '^[0-9]{4,12}$'
     and exists (select 1 from pos.fel_documentos d where d.venta_id = v.id and d.empresa_id = v.empresa_id and d.estado_fiscal = 'certificado' and upper(d.serie) = upper(p_serie) and d.numero = p_numero);
  get diagnostics n = row_count;
  perform set_config('pos.via', '', true);
  return n > 0;
end $$;
-- al activar el módulo para una empresa: configuración, tienda principal y factura de PRUEBAS habilitada
create or replace function pos.provisionar_empresa(p_empresa uuid) returns void language sql as $$
  insert into pos.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing;
  insert into pos.tiendas (empresa_id, nombre) select p_empresa, 'Tienda principal' where not exists (select 1 from pos.tiendas where empresa_id = p_empresa);
  insert into pos.fel_habilitadas (empresa_id, nota) values (p_empresa, 'Al activar NEXA POS (factura de PRUEBAS)') on conflict (empresa_id) do nothing; $$;
revoke all on function pos.fel_contexto(bigint), pos.fel_contexto_empresa(uuid), pos.fel_marcar(bigint, text, text), pos.provisionar_empresa(uuid) from public, anon;
revoke all on function pos.fel_marcar(bigint, text, text), pos.provisionar_empresa(uuid) from authenticated;
grant execute on function pos.fel_contexto(bigint), pos.fel_contexto_empresa(uuid) to authenticated;
revoke all on function pos.fel_guardia_operacion(), pos.fel_guardia_documento(), pos.fel_solo_insercion() from public, anon, authenticated;

insert into pos.fel_habilitadas (empresa_id, nota)
select mo.empresa_id, 'Empresa con NEXA POS activo (factura de PRUEBAS)' from core.empresa_modulos mo where mo.modulo = 'pos' and mo.estado = 'activo'
on conflict (empresa_id) do nothing;

do $v$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pos' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de pos sin RLS', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pos' and (p.prosecdef and p.proname <> 'autoriza_clave' or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de pos DEFINER (fuera de autoriza_clave) o ejecutables por anon', n; end if;
  select count(*) into n from information_schema.role_table_grants where table_schema = 'pos' and table_name in ('fel_habilitadas', 'fel_artefactos', 'fel_bitacora', 'fel_operaciones') and grantee in ('authenticated', 'anon', 'PUBLIC');
  if n > 0 then raise exception 'DESHECHO: authenticated o anon con acceso a tablas internas de la factura'; end if;
  if has_function_privilege('authenticated', 'pos.fel_marcar(bigint, text, text)', 'execute') then raise exception 'DESHECHO: authenticated puede marcar facturas'; end if;
end $v$;
select jsonb_build_object('paso', 'pos_p04_fel_pruebas', 'tablas_fel', (select count(*) from pg_tables where schemaname = 'pos' and tablename like 'fel\_%'),
  'empresas_habilitadas', (select count(*) from pos.fel_habilitadas)) as pos_p04;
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
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pos' and (p.prosecdef and p.proname <> 'autoriza_clave' or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de pos DEFINER (fuera de autoriza_clave) o ejecutables por anon', n; end if;
  if has_schema_privilege('anon', 'pos', 'usage') then raise exception 'DESHECHO: anon puede usar el esquema pos'; end if;
  if has_column_privilege('authenticated', 'pos.claves', 'hash', 'select') or has_column_privilege('authenticated', 'pos.claves', 'sal', 'select') then raise exception 'DESHECHO: la clave del encargado sería legible'; end if;
  if has_table_privilege('authenticated', 'pos.clave_intentos', 'select') or has_table_privilege('authenticated', 'pos.clave_intentos', 'insert') then raise exception 'DESHECHO: los intentos de clave serían accesibles'; end if;
  if (select proconfig from pg_proc where oid = 'pos.autoriza_clave(uuid,text)'::regprocedure) is distinct from array['search_path=""'] then raise exception 'DESHECHO: autoriza_clave sin search_path fijo'; end if;
end $rv$;
commit;
select jsonb_build_object('paso', 'pos_p03_p04',
  'tablas_pos', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pos' and c.relkind = 'r'),
  'funciones_pos', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pos'),
  'turnos', (select count(*) from pos.turnos), 'fel_habilitadas', (select count(*) from pos.fel_habilitadas),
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
)) as core_verificar_fase0 from m) z)) as pos_p03_p04;
