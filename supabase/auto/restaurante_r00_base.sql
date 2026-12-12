-- NEXA MESA · R00 (esquema «res»: mesas, carta, cuentas, comandas de cocina y barra, turnos y pagos). GENERADO por restaurante/herramientas/generar_auto.py desde la migración probada. NO EDITAR A MANO.
-- Módulo LOCAL de NEXA CORE: no toca public (Planes de Acción), hot (Hotel), pos (NEXA POS) ni FEL. Registra el módulo «restaurante» en el catálogo de CORE si no existe; nadie ve datos hasta que el administrador maestro lo active para una empresa y asigne roles.
-- Una transacción; lock_timeout 5 s; si cualquier comprobación falla (CORE ausente, verificación de CORE, cambio en public, tabla sin RLS, permiso de anon, función DEFINER), todo se deshace.
-- Reversión: restaurante/migraciones/R00_reversion.sql (mueve los datos a res_respaldo_r00, no borra nada). La Data API necesita además exponer el esquema «res» (paso manual en el Dashboard).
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
-- ====== R00_base ======
-- NEXA MESA · R00 · módulo LOCAL «restaurante» de NEXA CORE (mismo proyecto de Supabase, esquema propio «res»).
-- Salón (mesas), carta (productos con estación cocina/barra), cuentas, líneas, comandas para pantallas de cocina y barra, turnos de caja y pagos.
-- Reglas: empresa_id en toda tabla; RLS con (select res.emp('permiso')) (una evaluación por consulta); permisos explícitos por columna; funciones SECURITY INVOKER (la RLS de quien llama manda);
-- disparadores que fijan precio y nombre desde la carta (el cliente no pone precios) y que validan cada cambio de estado según el permiso real; aprovisionamiento idempotente; sincronización incremental por actualizado_en.
-- No toca public (Planes de Acción), hot (Hotel), pos (NEXA POS) ni FEL. pos_producto_id queda nulo para enlazar con el catálogo de NEXA POS en una fase posterior.
create schema if not exists res;
revoke all on schema res from public, anon; grant usage on schema res to authenticated;

create or replace function res.emp(p_permiso text) returns uuid[] language sql stable set search_path = '' as $$ select (core_rls.empresas_con('restaurante', p_permiso))::uuid[] $$;
create or replace function res.puede(p_empresa uuid, p_permiso text) returns boolean language sql stable set search_path = '' as $$ select core_rls.puede(p_empresa, 'restaurante', p_permiso) $$;
create or replace function res.tocar() returns trigger language plpgsql set search_path = '' as $$ begin new.actualizado_en := now(); return new; end $$;

create table if not exists res.config (empresa_id uuid primary key, datos jsonb not null default '{"propina":10,"cocina":[10,15],"barra":[4,7]}'::jsonb, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now());

create table if not exists res.mesas (
  id bigint generated always as identity primary key, empresa_id uuid not null, codigo text not null check (length(btrim(codigo)) between 1 and 12), zona text not null default 'Salón' check (length(zona) between 1 and 40),
  sillas int not null default 4 check (sillas between 0 and 40), redonda boolean not null default false, orden int not null default 0, activa boolean not null default true,
  estado text not null default 'libre' check (estado in ('libre', 'ocupada', 'cuenta', 'limpiar')), cuenta_id bigint,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, codigo));

create table if not exists res.productos (
  id bigint generated always as identity primary key, empresa_id uuid not null, nombre text not null check (length(btrim(nombre)) between 1 and 80), categoria text not null default 'General' check (length(categoria) between 1 and 40),
  precio numeric(12,2) not null check (precio >= 0), estacion text check (estacion in ('cocina', 'barra')), modificadores jsonb not null default '[]'::jsonb check (jsonb_typeof(modificadores) = 'array'),
  activo boolean not null default true, agotado boolean not null default false, orden int not null default 0, pos_producto_id bigint,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(), unique (empresa_id, nombre));

create table if not exists res.turnos (
  id bigint generated always as identity primary key, empresa_id uuid not null, abierto_por uuid not null default auth.uid(), abierto_por_nombre text, abierto_en timestamptz not null default now(),
  fondo numeric(12,2) not null default 0 check (fondo >= 0), cerrado_en timestamptz, cerrado_por uuid, contado numeric(12,2), resumen jsonb, actualizado_en timestamptz not null default now());
create unique index if not exists turnos_uno_abierto on res.turnos (empresa_id) where cerrado_en is null;

create table if not exists res.cuentas (
  id bigint generated always as identity primary key, empresa_id uuid not null, mesa_id bigint references res.mesas (id), etiqueta text not null check (length(etiqueta) between 1 and 40),
  comensales int not null default 1 check (comensales between 1 and 60), mesero_id uuid not null default auth.uid(), mesero_nombre text,
  estado text not null default 'abierta' check (estado in ('abierta', 'cuenta', 'cerrada')), abierta_en timestamptz not null default now(), cerrada_en timestamptz, actualizado_en timestamptz not null default now());
create index if not exists cuentas_abiertas on res.cuentas (empresa_id, estado) where estado <> 'cerrada';

create table if not exists res.comandas (
  id bigint generated always as identity primary key, empresa_id uuid not null, cuenta_id bigint not null references res.cuentas (id), estacion text not null check (estacion in ('cocina', 'barra')),
  etiqueta text not null, mesero_nombre text, estado text not null default 'nueva' check (estado in ('nueva', 'preparando', 'lista')),
  creada_en timestamptz not null default now(), lista_en timestamptz, actualizado_en timestamptz not null default now());
create index if not exists comandas_pantalla on res.comandas (empresa_id, estacion, actualizado_en desc);

create table if not exists res.pagos (
  id bigint generated always as identity primary key, empresa_id uuid not null, cuenta_id bigint not null references res.cuentas (id), turno_id bigint not null references res.turnos (id),
  consumo numeric(12,2) not null check (consumo > 0), propina numeric(12,2) not null default 0 check (propina >= 0), total numeric(12,2) not null,
  metodo text not null check (metodo in ('efectivo', 'tarjeta', 'transferencia', 'mixto')), detalle jsonb not null default '{}'::jsonb,
  nit text not null default 'CF' check (length(nit) between 1 and 20), nombre text, creado_por uuid not null default auth.uid(), creado_por_nombre text, creado_en timestamptz not null default now(),
  fel_serie text check (fel_serie ~ '^[A-Z0-9]{4,20}$'), fel_numero text check (fel_numero ~ '^[0-9]{4,12}$'), fel_en timestamptz, fel_por uuid,
  check (total = consumo + propina), check ((fel_serie is null) = (fel_numero is null)));
create index if not exists pagos_turno on res.pagos (empresa_id, turno_id);

create table if not exists res.lineas (
  id bigint generated always as identity primary key, empresa_id uuid not null, cuenta_id bigint not null references res.cuentas (id), producto_id bigint not null references res.productos (id),
  nombre text not null, precio numeric(12,2) not null, cantidad int not null default 1 check (cantidad between 1 and 99), modificadores text not null default '' check (length(modificadores) <= 200),
  nota text not null default '' check (length(nota) <= 140), asiento int not null default 1 check (asiento between 0 and 60), estacion text,
  estado text not null default 'nuevo' check (estado in ('nuevo', 'enviado', 'listo', 'servido', 'anulado')), hecho boolean not null default false,
  comanda_id bigint references res.comandas (id), pago_id bigint references res.pagos (id), motivo text check (length(motivo) <= 140), anulado_por uuid,
  creado_por uuid not null default auth.uid(), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now());
create index if not exists lineas_cuenta on res.lineas (cuenta_id);
create index if not exists lineas_comanda on res.lineas (comanda_id) where comanda_id is not null;
create index if not exists lineas_sync on res.lineas (empresa_id, actualizado_en desc);

-- ---------- disparadores: tocar actualizado_en ----------
do $t$ declare x text; begin
  foreach x in array array['config', 'mesas', 'productos', 'turnos', 'cuentas', 'comandas', 'lineas'] loop
    execute format('drop trigger if exists %1$s_tocar on res.%1$s; create trigger %1$s_tocar before update on res.%1$s for each row execute function res.tocar()', x);
  end loop;
end $t$;

-- ---------- disparadores de validación (SECURITY INVOKER: usan los permisos reales de quien escribe) ----------
create or replace function res.validar_mesa() returns trigger language plpgsql set search_path = '' as $$
begin
  if not res.puede(old.empresa_id, 'carta.gestionar') and (new.codigo, new.zona, new.sillas, new.redonda, new.orden, new.activa) is distinct from (old.codigo, old.zona, old.sillas, old.redonda, old.orden, old.activa) then
    raise exception 'MESA_SIN_PERMISO: solo quien gestiona la carta cambia código, zona o sillas de la mesa' using errcode = '42501'; end if;
  if new.empresa_id is distinct from old.empresa_id then raise exception 'MESA_SIN_PERMISO: la mesa no cambia de empresa' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists mesas_validar on res.mesas; create trigger mesas_validar before update on res.mesas for each row execute function res.validar_mesa();

create or replace function res.validar_producto() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.empresa_id is distinct from old.empresa_id then raise exception 'MESA_SIN_PERMISO: el producto no cambia de empresa' using errcode = '42501'; end if;
  if res.puede(old.empresa_id, 'carta.gestionar') then return new; end if;
  if (new.nombre, new.categoria, new.precio, new.estacion, new.modificadores, new.activo, new.orden, new.pos_producto_id) is distinct from (old.nombre, old.categoria, old.precio, old.estacion, old.modificadores, old.activo, old.orden, old.pos_producto_id) then
    raise exception 'MESA_SIN_PERMISO: cocina y barra solo marcan agotado o disponible' using errcode = '42501'; end if;
  if not ((old.estacion = 'cocina' and res.puede(old.empresa_id, 'cocina.operar')) or (old.estacion = 'barra' and res.puede(old.empresa_id, 'barra.operar'))) then
    raise exception 'MESA_SIN_PERMISO: solo la estación de ese producto lo marca agotado' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists productos_validar on res.productos; create trigger productos_validar before update on res.productos for each row execute function res.validar_producto();

create or replace function res.validar_cuenta() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.mesero_id := auth.uid(); new.estado := 'abierta'; new.cerrada_en := null;
    if new.mesa_id is not null and not exists (select 1 from res.mesas m where m.id = new.mesa_id and m.empresa_id = new.empresa_id and m.activa) then raise exception 'MESA_DATOS: la mesa no existe en esta empresa' using errcode = '22023'; end if;
    return new;
  end if;
  if (new.empresa_id, new.mesa_id, new.mesero_id, new.abierta_en) is distinct from (old.empresa_id, old.mesa_id, old.mesero_id, old.abierta_en) then raise exception 'MESA_SIN_PERMISO: esos datos de la cuenta no cambian' using errcode = '42501'; end if;
  if old.estado = 'cerrada' then raise exception 'MESA_CERRADA: la cuenta ya está cobrada' using errcode = '22023'; end if;
  if new.estado = 'cerrada' and not res.puede(old.empresa_id, 'caja.cobrar') then raise exception 'MESA_SIN_PERMISO: solo caja cierra una cuenta' using errcode = '42501'; end if;
  if new.estado = 'cerrada' then new.cerrada_en := now(); end if;
  return new;
end $$;
drop trigger if exists cuentas_validar on res.cuentas; create trigger cuentas_validar before insert or update on res.cuentas for each row execute function res.validar_cuenta();

create or replace function res.validar_linea() returns trigger language plpgsql set search_path = '' as $$
declare p record; c record; est_ok boolean;
begin
  if tg_op = 'INSERT' then
    select * into c from res.cuentas where id = new.cuenta_id;
    if c is null or c.empresa_id <> new.empresa_id or c.estado = 'cerrada' then raise exception 'MESA_DATOS: la cuenta no está abierta' using errcode = '22023'; end if;
    select * into p from res.productos where id = new.producto_id;
    if p is null or p.empresa_id <> new.empresa_id or not p.activo then raise exception 'MESA_DATOS: ese producto no está en la carta' using errcode = '22023'; end if;
    if p.agotado then raise exception 'MESA_AGOTADO: % está agotado', p.nombre using errcode = '22023'; end if;
    new.nombre := p.nombre; new.precio := p.precio; new.estacion := p.estacion; new.estado := 'nuevo'; new.hecho := false; new.comanda_id := null; new.pago_id := null; new.motivo := null; new.anulado_por := null; new.creado_por := auth.uid();
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.estado <> 'nuevo' then raise exception 'MESA_ENVIADO: lo que ya se envió se anula con motivo, no se borra' using errcode = '42501'; end if;
    return old;
  end if;
  if (new.empresa_id, new.cuenta_id, new.producto_id, new.nombre, new.precio, new.estacion, new.creado_por, new.creado_en) is distinct from (old.empresa_id, old.cuenta_id, old.producto_id, old.nombre, old.precio, old.estacion, old.creado_por, old.creado_en) then
    raise exception 'MESA_SIN_PERMISO: el producto y el precio de una línea no cambian' using errcode = '42501'; end if;
  if old.estado = 'anulado' then raise exception 'MESA_ANULADO: la línea está anulada' using errcode = '22023'; end if;
  if old.estado <> 'nuevo' and (new.cantidad, new.modificadores, new.nota, new.asiento) is distinct from (old.cantidad, old.modificadores, old.nota, old.asiento) then
    raise exception 'MESA_ENVIADO: lo que ya se envió no se edita' using errcode = '42501'; end if;
  est_ok := (old.estacion = 'cocina' and res.puede(old.empresa_id, 'cocina.operar')) or (old.estacion = 'barra' and res.puede(old.empresa_id, 'barra.operar'));
  if new.pago_id is distinct from old.pago_id then
    if old.pago_id is not null or not res.puede(old.empresa_id, 'caja.cobrar') then raise exception 'MESA_SIN_PERMISO: solo caja marca una línea como pagada' using errcode = '42501'; end if;
  end if;
  if new.hecho is distinct from old.hecho and not est_ok then raise exception 'MESA_SIN_PERMISO: solo la estación tacha sus platos' using errcode = '42501'; end if;
  if new.estado is distinct from old.estado then
    if new.estado = 'anulado' then
      if old.pago_id is not null then raise exception 'MESA_PAGADO: esa línea ya está cobrada' using errcode = '22023'; end if;
      if not res.puede(old.empresa_id, 'comanda.anular') then raise exception 'MESA_SIN_PERMISO: anular un plato enviado requiere al encargado' using errcode = '42501'; end if;
      if length(btrim(coalesce(new.motivo, ''))) < 3 then raise exception 'MESA_MOTIVO: escribe el motivo de la anulación' using errcode = '22023'; end if;
      new.anulado_por := auth.uid();
    elsif old.estado = 'nuevo' and new.estado = 'enviado' then
      if new.comanda_id is null or not res.puede(old.empresa_id, 'comanda.tomar') then raise exception 'MESA_SIN_PERMISO: enviar requiere tomar comandas' using errcode = '42501'; end if;
    elsif old.estado = 'nuevo' and new.estado = 'servido' and old.estacion is null then
      if not res.puede(old.empresa_id, 'comanda.tomar') then raise exception 'MESA_SIN_PERMISO: requiere tomar comandas' using errcode = '42501'; end if;
    elsif (old.estado = 'enviado' and new.estado = 'listo') or (old.estado = 'listo' and new.estado = 'enviado') then
      if not est_ok then raise exception 'MESA_SIN_PERMISO: solo la estación marca listo' using errcode = '42501'; end if;
    elsif old.estado in ('enviado', 'listo') and new.estado = 'servido' then
      if not res.puede(old.empresa_id, 'comanda.tomar') then raise exception 'MESA_SIN_PERMISO: solo el mesero marca servido' using errcode = '42501'; end if;
    else raise exception 'MESA_ESTADO: cambio de estado no permitido (% a %)', old.estado, new.estado using errcode = '22023';
    end if;
  elsif new.motivo is distinct from old.motivo or new.anulado_por is distinct from old.anulado_por then raise exception 'MESA_SIN_PERMISO: el motivo solo se escribe al anular' using errcode = '42501';
  end if;
  if new.comanda_id is distinct from old.comanda_id and not (old.estado = 'nuevo' and new.estado = 'enviado' and old.comanda_id is null) then raise exception 'MESA_SIN_PERMISO: la comanda de una línea no cambia' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists lineas_validar on res.lineas; create trigger lineas_validar before insert or update or delete on res.lineas for each row execute function res.validar_linea();

create or replace function res.validar_comanda() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from res.cuentas c where c.id = new.cuenta_id and c.empresa_id = new.empresa_id and c.estado <> 'cerrada') then raise exception 'MESA_DATOS: la cuenta no está abierta' using errcode = '22023'; end if;
    new.estado := 'nueva'; new.lista_en := null; return new;
  end if;
  if (new.empresa_id, new.cuenta_id, new.estacion, new.etiqueta, new.creada_en) is distinct from (old.empresa_id, old.cuenta_id, old.estacion, old.etiqueta, old.creada_en) then raise exception 'MESA_SIN_PERMISO: esos datos de la comanda no cambian' using errcode = '42501'; end if;
  if new.estado = 'lista' and old.estado <> 'lista' then new.lista_en := now(); elsif new.estado <> 'lista' then new.lista_en := null; end if;
  return new;
end $$;
drop trigger if exists comandas_validar on res.comandas; create trigger comandas_validar before insert or update on res.comandas for each row execute function res.validar_comanda();

create or replace function res.validar_pago() returns trigger language plpgsql set search_path = '' as $$
begin
  new.creado_por := auth.uid(); new.creado_en := now();
  if not exists (select 1 from res.turnos t where t.id = new.turno_id and t.empresa_id = new.empresa_id and t.cerrado_en is null) then raise exception 'MESA_TURNO: abre el turno de caja antes de cobrar' using errcode = '22023'; end if;
  return new;
end $$;
drop trigger if exists pagos_validar on res.pagos; create trigger pagos_validar before insert on res.pagos for each row execute function res.validar_pago();

-- Factura FEL de un cobro: la certifica NEXA FEL (mismo motor y permisos de siempre); aquí solo se anota serie y número UNA vez (registro permanente).
create or replace function res.validar_pago_fel() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.fel_serie is not null then raise exception 'MESA_FACTURADO: este cobro ya tiene su factura anotada' using errcode = '22023'; end if;
  if new.fel_serie is null or new.fel_numero is null then raise exception 'MESA_DATOS: escribe la serie y el número de la factura' using errcode = '22023'; end if;
  new.fel_en := now(); new.fel_por := auth.uid();
  return new;
end $$;
drop trigger if exists pagos_fel on res.pagos; create trigger pagos_fel before update on res.pagos for each row execute function res.validar_pago_fel();

create or replace function res.validar_turno() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.abierto_por := auth.uid(); new.abierto_en := now(); new.cerrado_en := null; new.cerrado_por := null; new.contado := null; new.resumen := null; return new; end if;
  if old.cerrado_en is not null then raise exception 'MESA_TURNO: el turno ya está cerrado' using errcode = '22023'; end if;
  if (new.empresa_id, new.abierto_por, new.abierto_en, new.fondo) is distinct from (old.empresa_id, old.abierto_por, old.abierto_en, old.fondo) then raise exception 'MESA_SIN_PERMISO: esos datos del turno no cambian' using errcode = '42501'; end if;
  if new.cerrado_en is not null then new.cerrado_en := now(); new.cerrado_por := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists turnos_validar on res.turnos; create trigger turnos_validar before insert or update on res.turnos for each row execute function res.validar_turno();

-- ---------- RLS ----------
alter table res.config enable row level security; alter table res.mesas enable row level security; alter table res.productos enable row level security; alter table res.turnos enable row level security;
alter table res.cuentas enable row level security; alter table res.comandas enable row level security; alter table res.pagos enable row level security; alter table res.lineas enable row level security;
do $p$ declare r record; begin for r in select policyname, tablename from pg_policies where schemaname = 'res' loop execute format('drop policy %I on res.%I', r.policyname, r.tablename); end loop; end $p$;

create policy config_sel on res.config for select to authenticated using (empresa_id = any ((select res.emp('salon.ver'))::uuid[]) or empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]) or empresa_id = any ((select res.emp('cocina.operar'))::uuid[]) or empresa_id = any ((select res.emp('barra.operar'))::uuid[]) or empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('carta.gestionar'))::uuid[]));
create policy config_upd on res.config for update to authenticated using (empresa_id = any ((select res.emp('carta.gestionar'))::uuid[])) with check (res.puede(empresa_id, 'carta.gestionar'));

create policy mesas_sel on res.mesas for select to authenticated using (empresa_id = any ((select res.emp('salon.ver'))::uuid[]) or empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]) or empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('carta.gestionar'))::uuid[]));
create policy mesas_ins on res.mesas for insert to authenticated with check (res.puede(empresa_id, 'carta.gestionar'));
create policy mesas_upd on res.mesas for update to authenticated using (empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]) or empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('carta.gestionar'))::uuid[]))
  with check (res.puede(empresa_id, 'comanda.tomar') or res.puede(empresa_id, 'caja.cobrar') or res.puede(empresa_id, 'carta.gestionar'));

create policy productos_sel on res.productos for select to authenticated using (empresa_id = any ((select res.emp('salon.ver'))::uuid[]) or empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]) or empresa_id = any ((select res.emp('cocina.operar'))::uuid[]) or empresa_id = any ((select res.emp('barra.operar'))::uuid[]) or empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('carta.gestionar'))::uuid[]));
create policy productos_ins on res.productos for insert to authenticated with check (res.puede(empresa_id, 'carta.gestionar'));
create policy productos_upd on res.productos for update to authenticated using (empresa_id = any ((select res.emp('carta.gestionar'))::uuid[]) or empresa_id = any ((select res.emp('cocina.operar'))::uuid[]) or empresa_id = any ((select res.emp('barra.operar'))::uuid[]))
  with check (res.puede(empresa_id, 'carta.gestionar') or res.puede(empresa_id, 'cocina.operar') or res.puede(empresa_id, 'barra.operar'));

create policy cuentas_sel on res.cuentas for select to authenticated using (empresa_id = any ((select res.emp('salon.ver'))::uuid[]) or empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]) or empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[]));
create policy cuentas_ins on res.cuentas for insert to authenticated with check (res.puede(empresa_id, 'comanda.tomar'));
create policy cuentas_upd on res.cuentas for update to authenticated using (empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]) or empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]))
  with check (res.puede(empresa_id, 'comanda.tomar') or res.puede(empresa_id, 'caja.cobrar'));

create policy lineas_sel on res.lineas for select to authenticated using (empresa_id = any ((select res.emp('salon.ver'))::uuid[]) or empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]) or empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[])
  or (estacion = 'cocina' and estado <> 'nuevo' and empresa_id = any ((select res.emp('cocina.operar'))::uuid[]))
  or (estacion = 'barra' and estado <> 'nuevo' and empresa_id = any ((select res.emp('barra.operar'))::uuid[])));
create policy lineas_ins on res.lineas for insert to authenticated with check (res.puede(empresa_id, 'comanda.tomar'));
create policy lineas_upd on res.lineas for update to authenticated using (empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]) or empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('comanda.anular'))::uuid[])
  or (estacion = 'cocina' and empresa_id = any ((select res.emp('cocina.operar'))::uuid[])) or (estacion = 'barra' and empresa_id = any ((select res.emp('barra.operar'))::uuid[])))
  with check (res.puede(empresa_id, 'comanda.tomar') or res.puede(empresa_id, 'caja.cobrar') or res.puede(empresa_id, 'comanda.anular') or res.puede(empresa_id, 'cocina.operar') or res.puede(empresa_id, 'barra.operar'));
create policy lineas_del on res.lineas for delete to authenticated using (empresa_id = any ((select res.emp('comanda.tomar'))::uuid[]));

create policy comandas_sel on res.comandas for select to authenticated using (empresa_id = any ((select res.emp('salon.ver'))::uuid[]) or empresa_id = any ((select res.emp('comanda.tomar'))::uuid[])
  or (estacion = 'cocina' and empresa_id = any ((select res.emp('cocina.operar'))::uuid[])) or (estacion = 'barra' and empresa_id = any ((select res.emp('barra.operar'))::uuid[])));
create policy comandas_ins on res.comandas for insert to authenticated with check (res.puede(empresa_id, 'comanda.tomar'));
create policy comandas_upd on res.comandas for update to authenticated using ((estacion = 'cocina' and empresa_id = any ((select res.emp('cocina.operar'))::uuid[])) or (estacion = 'barra' and empresa_id = any ((select res.emp('barra.operar'))::uuid[])))
  with check ((estacion = 'cocina' and res.puede(empresa_id, 'cocina.operar')) or (estacion = 'barra' and res.puede(empresa_id, 'barra.operar')));

create policy pagos_sel on res.pagos for select to authenticated using (empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('caja.operar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[]));
create policy pagos_ins on res.pagos for insert to authenticated with check (res.puede(empresa_id, 'caja.cobrar'));
create policy pagos_upd on res.pagos for update to authenticated using (empresa_id = any ((select res.emp('caja.cobrar'))::uuid[])) with check (res.puede(empresa_id, 'caja.cobrar'));

create policy turnos_sel on res.turnos for select to authenticated using (empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('caja.operar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[]));
create policy turnos_ins on res.turnos for insert to authenticated with check (res.puede(empresa_id, 'caja.operar'));
create policy turnos_upd on res.turnos for update to authenticated using (empresa_id = any ((select res.emp('caja.operar'))::uuid[])) with check (res.puede(empresa_id, 'caja.operar'));

-- ---------- permisos por columna (sin exposición automática) ----------
revoke all on all tables in schema res from public, anon, authenticated;
grant select on res.config, res.mesas, res.productos, res.turnos, res.cuentas, res.comandas, res.pagos, res.lineas to authenticated;
grant update (datos) on res.config to authenticated;
grant insert (empresa_id, codigo, zona, sillas, redonda, orden, activa) on res.mesas to authenticated; grant update (codigo, zona, sillas, redonda, orden, activa, estado, cuenta_id) on res.mesas to authenticated;
grant insert (empresa_id, nombre, categoria, precio, estacion, modificadores, activo, orden, pos_producto_id) on res.productos to authenticated; grant update (nombre, categoria, precio, estacion, modificadores, activo, agotado, orden, pos_producto_id) on res.productos to authenticated;
grant insert (empresa_id, mesa_id, etiqueta, comensales, mesero_nombre) on res.cuentas to authenticated; grant update (etiqueta, comensales, mesero_nombre, estado) on res.cuentas to authenticated;
grant insert (empresa_id, cuenta_id, estacion, etiqueta, mesero_nombre) on res.comandas to authenticated; grant update (estado) on res.comandas to authenticated;
grant insert (empresa_id, cuenta_id, producto_id, cantidad, modificadores, nota, asiento) on res.lineas to authenticated; grant update (cantidad, modificadores, nota, asiento, estado, hecho, comanda_id, pago_id, motivo) on res.lineas to authenticated; grant delete on res.lineas to authenticated;
grant insert (empresa_id, cuenta_id, turno_id, consumo, propina, total, metodo, detalle, nit, nombre, creado_por_nombre) on res.pagos to authenticated;
grant update (fel_serie, fel_numero) on res.pagos to authenticated;
grant insert (empresa_id, abierto_por_nombre, fondo) on res.turnos to authenticated; grant update (cerrado_en, contado, resumen) on res.turnos to authenticated;

-- ---------- operaciones (SECURITY INVOKER: cada paso pasa por la RLS y los disparadores de quien llama) ----------
create or replace function res.abrir_cuenta(p_empresa uuid, p_mesa bigint, p_comensales int, p_mesero text, p_etiqueta text default null) returns bigint language plpgsql set search_path = '' as $$
declare m record; v bigint; cod text;
begin
  if p_mesa is not null then
    select * into m from res.mesas where id = p_mesa and empresa_id = p_empresa for update;
    if m is null then raise exception 'MESA_DATOS: la mesa no existe' using errcode = '22023'; end if;
    if m.estado in ('ocupada', 'cuenta') and m.cuenta_id is not null then return m.cuenta_id; end if;
    if m.estado = 'limpiar' then raise exception 'MESA_LIMPIAR: la mesa está por limpiar' using errcode = '22023'; end if;
    cod := m.codigo;
  end if;
  insert into res.cuentas (empresa_id, mesa_id, etiqueta, comensales, mesero_nombre) values (p_empresa, p_mesa, coalesce(nullif(btrim(p_etiqueta), ''), cod, 'Para llevar'), greatest(1, coalesce(p_comensales, 1)), left(p_mesero, 60)) returning id into v;
  if p_mesa is not null then update res.mesas set estado = 'ocupada', cuenta_id = v where id = p_mesa; end if;
  return v;
end $$;

create or replace function res.enviar(p_cuenta bigint) returns jsonb language plpgsql set search_path = '' as $$
declare c record; e text; cid bigint; n int; r jsonb := '{}'::jsonb;
begin
  select * into c from res.cuentas where id = p_cuenta for update;
  if c is null or c.estado = 'cerrada' then raise exception 'MESA_DATOS: la cuenta no está abierta' using errcode = '22023'; end if;
  foreach e in array array['cocina', 'barra'] loop
    select count(*) into n from res.lineas where cuenta_id = p_cuenta and estado = 'nuevo' and estacion = e;
    if n > 0 then
      insert into res.comandas (empresa_id, cuenta_id, estacion, etiqueta, mesero_nombre) values (c.empresa_id, p_cuenta, e, c.etiqueta, c.mesero_nombre) returning id into cid;
      update res.lineas set estado = 'enviado', comanda_id = cid where cuenta_id = p_cuenta and estado = 'nuevo' and estacion = e;
      r := r || jsonb_build_object(e, n);
    end if;
  end loop;
  update res.lineas set estado = 'servido' where cuenta_id = p_cuenta and estado = 'nuevo' and estacion is null;
  get diagnostics n = row_count; if n > 0 then r := r || jsonb_build_object('directo', n); end if;
  return r;
end $$;

create or replace function res.comanda_estado(p_comanda bigint, p_estado text) returns void language plpgsql set search_path = '' as $$
declare c record;
begin
  select * into c from res.comandas where id = p_comanda for update;
  if c is null then raise exception 'MESA_DATOS: la comanda no existe' using errcode = '22023'; end if;
  if p_estado not in ('preparando', 'lista') then raise exception 'MESA_ESTADO: estado no válido' using errcode = '22023'; end if;
  update res.comandas set estado = p_estado where id = p_comanda;
  if not found then raise exception 'MESA_SIN_PERMISO: esa comanda no es de tu estación' using errcode = '42501'; end if;
  if p_estado = 'lista' then update res.lineas set estado = 'listo', hecho = true where comanda_id = p_comanda and estado = 'enviado';
  else update res.lineas set estado = 'enviado', hecho = false where comanda_id = p_comanda and estado = 'listo'; end if;
end $$;

create or replace function res.saldo(p_cuenta bigint) returns numeric language sql stable set search_path = '' as $$
  select coalesce((select sum(precio * cantidad) from res.lineas where cuenta_id = p_cuenta and estado in ('enviado', 'listo', 'servido')), 0)
       - coalesce((select sum(consumo) from res.pagos where cuenta_id = p_cuenta), 0) $$;

create or replace function res.cobrar(p_cuenta bigint, p_lineas bigint[], p_consumo numeric, p_propina numeric, p_metodo text, p_detalle jsonb, p_nit text, p_nombre text, p_cajero text) returns jsonb language plpgsql set search_path = '' as $$
declare c record; t bigint; s numeric; v numeric; pid bigint; ef numeric;
begin
  select * into c from res.cuentas where id = p_cuenta for update;
  if c is null or c.estado = 'cerrada' then raise exception 'MESA_CERRADA: la cuenta ya está cobrada' using errcode = '22023'; end if;
  if exists (select 1 from res.lineas where cuenta_id = p_cuenta and estado = 'nuevo') then raise exception 'MESA_POR_ENVIAR: hay productos sin enviar en esta cuenta' using errcode = '22023'; end if;
  select id into t from res.turnos where empresa_id = c.empresa_id and cerrado_en is null;
  if t is null then raise exception 'MESA_TURNO: abre el turno de caja antes de cobrar' using errcode = '22023'; end if;
  s := res.saldo(p_cuenta);
  if coalesce(array_length(p_lineas, 1), 0) > 0 then
    select coalesce(sum(precio * cantidad), 0) into v from res.lineas where cuenta_id = p_cuenta and id = any (p_lineas) and estado in ('enviado', 'listo', 'servido') and pago_id is null;
    if (select count(*) from res.lineas where cuenta_id = p_cuenta and id = any (p_lineas) and estado in ('enviado', 'listo', 'servido') and pago_id is null) <> (select count(distinct x) from unnest(p_lineas) x) then
      raise exception 'MESA_DATOS: alguna línea ya está pagada o no es de esta cuenta' using errcode = '22023'; end if;
  else v := round(coalesce(p_consumo, 0), 2);
  end if;
  v := least(v, s);
  if v <= 0 then raise exception 'MESA_DATOS: no hay nada por cobrar' using errcode = '22023'; end if;
  if coalesce(p_propina, 0) < 0 or coalesce(p_propina, 0) > v * 0.5 then raise exception 'MESA_PROPINA: la propina no es válida' using errcode = '22023'; end if;
  if p_metodo = 'efectivo' and (p_detalle ->> 'recibido') is not null and (p_detalle ->> 'recibido')::numeric < v + coalesce(p_propina, 0) then raise exception 'MESA_PAGO: el efectivo recibido no alcanza' using errcode = '22023'; end if;
  if p_metodo = 'mixto' then
    ef := coalesce((p_detalle ->> 'efectivo')::numeric, 0) + coalesce((p_detalle ->> 'tarjeta')::numeric, 0) + coalesce((p_detalle ->> 'transferencia')::numeric, 0);
    if abs(ef - (v + coalesce(p_propina, 0))) > 0.009 then raise exception 'MESA_PAGO: las partes del pago mixto no suman el total' using errcode = '22023'; end if;
  end if;
  insert into res.pagos (empresa_id, cuenta_id, turno_id, consumo, propina, total, metodo, detalle, nit, nombre, creado_por_nombre)
    values (c.empresa_id, p_cuenta, t, v, round(coalesce(p_propina, 0), 2), v + round(coalesce(p_propina, 0), 2), p_metodo, coalesce(p_detalle, '{}'::jsonb), upper(coalesce(nullif(btrim(p_nit), ''), 'CF')), nullif(btrim(p_nombre), ''), left(p_cajero, 60)) returning id into pid;
  if coalesce(array_length(p_lineas, 1), 0) > 0 then update res.lineas set pago_id = pid where cuenta_id = p_cuenta and id = any (p_lineas); end if;
  s := res.saldo(p_cuenta);
  if s <= 0.004 then
    update res.lineas set pago_id = pid where cuenta_id = p_cuenta and pago_id is null and estado in ('enviado', 'listo', 'servido');
    update res.cuentas set estado = 'cerrada' where id = p_cuenta;
    if c.mesa_id is not null then update res.mesas set estado = 'limpiar', cuenta_id = null where id = c.mesa_id and cuenta_id = p_cuenta; end if;
  end if;
  return jsonb_build_object('pago', pid, 'consumo', v, 'propina', round(coalesce(p_propina, 0), 2), 'saldo', greatest(s, 0), 'cerrada', s <= 0.004);
end $$;

create or replace function res.turno_cerrar(p_turno bigint, p_contado numeric) returns jsonb language plpgsql set search_path = '' as $$
declare t record; r jsonb;
begin
  select * into t from res.turnos where id = p_turno for update;
  if t is null or t.cerrado_en is not null then raise exception 'MESA_TURNO: el turno no está abierto' using errcode = '22023'; end if;
  select jsonb_build_object('fondo', t.fondo, 'cuentas', count(distinct cuenta_id), 'pagos', count(*), 'consumo', coalesce(sum(consumo), 0), 'propinas', coalesce(sum(propina), 0),
    'efectivo', coalesce(sum(case metodo when 'efectivo' then total when 'mixto' then coalesce((detalle ->> 'efectivo')::numeric, 0) else 0 end), 0),
    'tarjeta', coalesce(sum(case metodo when 'tarjeta' then total when 'mixto' then coalesce((detalle ->> 'tarjeta')::numeric, 0) else 0 end), 0),
    'transferencia', coalesce(sum(case metodo when 'transferencia' then total when 'mixto' then coalesce((detalle ->> 'transferencia')::numeric, 0) else 0 end), 0))
    into r from res.pagos where turno_id = p_turno;
  r := r || jsonb_build_object('esperado', t.fondo + (r ->> 'efectivo')::numeric, 'contado', p_contado, 'diferencia', coalesce(p_contado, 0) - (t.fondo + (r ->> 'efectivo')::numeric),
    'abiertas', (select count(*) from res.cuentas where empresa_id = t.empresa_id and estado <> 'cerrada'));
  update res.turnos set cerrado_en = now(), contado = p_contado, resumen = r where id = p_turno;
  if not found then raise exception 'MESA_SIN_PERMISO: cerrar el turno requiere operar la caja' using errcode = '42501'; end if;
  return r;
end $$;

-- Realtime: cocina, barra, salón y caja reciben los cambios al instante sin sondeo (estándar §6). Solo si existe la publicación de Supabase; idempotente.
-- La RLS de cada tabla decide qué filas recibe cada persona (Realtime evalúa las políticas con el token de quien escucha). pagos, turnos y config NO se publican.
do $rt$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['lineas', 'comandas', 'productos', 'mesas', 'cuentas'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'res' and tablename = t) then execute format('alter publication supabase_realtime add table res.%I', t); end if;
    end loop;
  end if;
end $rt$;

create or replace function res.pago_fel(p_pago bigint, p_serie text, p_numero text) returns jsonb language plpgsql set search_path = '' as $$
declare r record;
begin
  update res.pagos set fel_serie = upper(btrim(p_serie)), fel_numero = btrim(p_numero) where id = p_pago returning id, fel_serie, fel_numero, fel_en into r;
  if r is null then raise exception 'MESA_PERMISO: no puedes anotar facturas de este cobro' using errcode = '42501'; end if;
  return jsonb_build_object('pago', r.id, 'fel_serie', r.fel_serie, 'fel_numero', r.fel_numero, 'fel_en', r.fel_en);
end $$;

-- Aprovisionamiento por empresa: lo llama CORE al activar el módulo; idempotente; no toca datos existentes.
create or replace function res.provisionar_empresa(p_empresa uuid) returns void language sql as $$ insert into res.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing $$;

revoke all on all functions in schema res from public, anon;
revoke all on function res.provisionar_empresa(uuid), res.tocar(), res.validar_mesa(), res.validar_producto(), res.validar_cuenta(), res.validar_linea(), res.validar_comanda(), res.validar_pago(), res.validar_pago_fel(), res.validar_turno() from authenticated;
grant execute on function res.emp(text), res.puede(uuid, text), res.saldo(bigint), res.abrir_cuenta(uuid, bigint, int, text, text), res.enviar(bigint), res.comanda_estado(bigint, text),
  res.cobrar(bigint, bigint[], numeric, numeric, text, jsonb, text, text, text), res.turno_cerrar(bigint, numeric), res.pago_fel(bigint, text, text) to authenticated;
-- ====== catálogo de CORE (solo si el módulo aún no está registrado) ======
do $m$ begin
  if not exists (select 1 from core.modulos where codigo = 'restaurante') then perform core.registrar_manifiesto($j${"modulo":"restaurante","nombre":"NEXA Mesa","descripcion":"Restaurantes: salón, comandas, cocina, barra y caja","version_api":1,"estado":"beta","permisos":[{"codigo":"salon.ver","descripcion":"Ver el salón, las mesas y las cuentas"},{"codigo":"comanda.tomar","descripcion":"Abrir mesas, tomar y enviar comandas, marcar servido"},{"codigo":"cocina.operar","descripcion":"Pantalla de cocina: preparar comida y marcar agotados"},{"codigo":"barra.operar","descripcion":"Pantalla de barra: preparar bebidas y marcar agotados"},{"codigo":"caja.cobrar","descripcion":"Cobrar cuentas, dividir y registrar propina"},{"codigo":"caja.operar","descripcion":"Abrir y cerrar el turno de caja"},{"codigo":"comanda.anular","descripcion":"Anular platos ya enviados, con motivo","sensible":true},{"codigo":"carta.gestionar","descripcion":"Gestionar carta, precios, mesas y configuración","sensible":true},{"codigo":"reportes.ver","descripcion":"Ver ventas, propinas y cierres"}],"roles":[{"codigo":"administrador","nombre":"Administrador","permisos":["salon.ver","comanda.tomar","cocina.operar","barra.operar","caja.cobrar","caja.operar","comanda.anular","carta.gestionar","reportes.ver"]},{"codigo":"encargado","nombre":"Encargado de turno","permisos":["salon.ver","comanda.tomar","cocina.operar","barra.operar","caja.cobrar","caja.operar","comanda.anular","reportes.ver"]},{"codigo":"mesero","nombre":"Mesero","permisos":["salon.ver","comanda.tomar"]},{"codigo":"cocina","nombre":"Cocina","permisos":["cocina.operar"]},{"codigo":"bartender","nombre":"Bartender","permisos":["barra.operar"]},{"codigo":"cajero","nombre":"Cajero","permisos":["salon.ver","caja.cobrar","caja.operar","reportes.ver"]},{"codigo":"lector","nombre":"Lector","permisos":["salon.ver","reportes.ver"]}],"eventos":[{"tipo":"restaurante_cuenta_cobrada","descripcion":"Se cobró una cuenta del restaurante"}],"hospedaje":"local","esquema":"res","provisionador":"res.provisionar_empresa"}$j$::jsonb); end if;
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
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'res' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de res sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'res' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de res (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'res' and (p.prosecdef or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de res DEFINER o ejecutables por anon', n; end if;
  if has_schema_privilege('anon', 'res', 'usage') then raise exception 'DESHECHO: anon puede usar el esquema res'; end if;
  if not exists (select 1 from core.modulos where codigo = 'restaurante' and esquema = 'res') then raise exception 'DESHECHO: el módulo restaurante no quedó en el catálogo'; end if;
end $rv$;
commit;
select jsonb_build_object('paso', 'restaurante_r00_base',
  'tablas_res', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'res' and c.relkind = 'r'),
  'funciones_res', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'res'),
  'roles_restaurante', (select count(*) from core.roles where modulo = 'restaurante' and empresa_id is null),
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
)) as core_verificar_fase0 from m) z)) as restaurante_r00_base;
