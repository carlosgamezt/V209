-- NEXA · R01 · Nexa Herrería (estantes): esquema propio «her» no expuesto + funciones en api. Escrito siguiendo el formato de gastos_g01; fuente: herreria/R01_herreria.sql.
-- Aditivo e idempotente; no toca public, CORE, Hotel, Gastos ni FEL. Funciones SECURITY DEFINER con search_path vacío (como gastos y CORE: el esquema no está expuesto y cada función autoriza por miembro del negocio).
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: herreria/R01_reversion.sql (conserva los datos).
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
-- ====== R01_herreria ======
-- Nexa Herrería (estantes), 9-dic-2026, pedido de Carlos: app oficial dentro de Nexa para Herrería La Bendición.
-- Esquema propio «her» NO expuesto en la Data API (sin uso para anon ni authenticated); la pantalla usa solo funciones en api.
-- Acceso: miembros del negocio (her.miembros: dueño o ayudante) y el creador (administrador de plataforma activo), que además da los accesos.
-- El ayudante no ve precios ni dinero. Aditivo e idempotente; no toca public, CORE, Hotel, Gastos ni FEL. Nada se borra: se desactiva o se anula.
-- La factura FEL NO se certifica aquí: la emite NEXA FEL (producción) y aquí solo se anota su serie y número.
create schema if not exists her;
revoke all on schema her from public, anon, authenticated;

create table if not exists her.negocios (
  id bigint generated always as identity primary key,
  nombre text not null unique check (length(btrim(nombre)) between 1 and 120),
  sig_pedido int not null default 1, sig_recibo int not null default 1,
  creado_en timestamptz not null default now()
);
create table if not exists her.miembros (
  negocio_id bigint not null references her.negocios (id), user_id uuid not null,
  rol text not null check (rol in ('dueno', 'ayudante')), activo boolean not null default true,
  creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  primary key (negocio_id, user_id)
);
create table if not exists her.productos (
  id bigint generated always as identity primary key, negocio_id bigint not null references her.negocios (id),
  tipo text not null check (tipo in ('B', 'S')), nombre text not null check (length(btrim(nombre)) between 1 and 120),
  alto numeric(6, 2) check (alto is null or alto > 0 and alto < 100), ancho numeric(6, 2) check (ancho is null or ancho > 0 and ancho < 100), fondo numeric(6, 2) check (fondo is null or fondo > 0 and fondo < 100),
  niveles int check (niveles is null or niveles between 1 and 50), color text check (color is null or length(color) <= 30),
  precio numeric(12, 2) not null check (precio >= 0 and precio < 10000000), existencia int not null default 0 check (existencia >= 0 and existencia < 1000000),
  activo boolean not null default true, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now()
);
create table if not exists her.clientes (
  id bigint generated always as identity primary key, negocio_id bigint not null references her.negocios (id),
  nombre text not null check (length(btrim(nombre)) between 1 and 120), telefono text check (telefono is null or length(telefono) <= 30), nit text not null default 'CF' check (nit ~ '^(CF|[0-9]{1,15}-?[0-9K])$'),
  activo boolean not null default true, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now()
);
create table if not exists her.pedidos (
  id bigint generated always as identity primary key, negocio_id bigint not null references her.negocios (id), numero int not null,
  cliente_id bigint references her.clientes (id), descripcion text not null check (length(btrim(descripcion)) between 1 and 200), lugar text check (lugar is null or length(lugar) <= 200),
  fecha_entrega date, estado text not null default 'cot' check (estado in ('cot', 'apr', 'fab', 'lis', 'ent', 'anu')),
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array'), total numeric(12, 2) not null check (total >= 0),
  historial jsonb not null default '[]'::jsonb,
  fel_pend boolean not null default false, fel_nit text, fel_nombre text, fel_serie text, fel_numero text, fel_fecha date,
  creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (negocio_id, numero)
);
create table if not exists her.ventas (
  id bigint generated always as identity primary key, negocio_id bigint not null references her.negocios (id), fecha date not null,
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array'), total numeric(12, 2) not null check (total > 0),
  documento text not null check (documento in ('recibo', 'fel')), recibo int,
  fel_pend boolean not null default false, fel_nit text, fel_nombre text, fel_serie text, fel_numero text, fel_fecha date,
  creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now()
);
create table if not exists her.cobros (
  id bigint generated always as identity primary key, negocio_id bigint not null references her.negocios (id),
  pedido_id bigint references her.pedidos (id), venta_id bigint references her.ventas (id), recibo int,
  fecha date not null, monto numeric(12, 2) not null check (monto > 0 and monto < 10000000),
  forma text not null check (forma in ('Efectivo', 'Transferencia', 'Tarjeta', 'Depósito')),
  creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  check ((pedido_id is null) <> (venta_id is null))
);
create index if not exists her_productos_idx on her.productos (negocio_id, actualizado_en);
create index if not exists her_clientes_idx on her.clientes (negocio_id, actualizado_en);
create index if not exists her_pedidos_idx on her.pedidos (negocio_id, actualizado_en);
create index if not exists her_ventas_idx on her.ventas (negocio_id, actualizado_en);
create index if not exists her_cobros_idx on her.cobros (negocio_id, actualizado_en);
create index if not exists her_cobros_pedido_idx on her.cobros (pedido_id);
create index if not exists her_miembros_usuario_idx on her.miembros (user_id);
alter table her.negocios enable row level security; alter table her.miembros enable row level security; alter table her.productos enable row level security;
alter table her.clientes enable row level security; alter table her.pedidos enable row level security; alter table her.ventas enable row level security; alter table her.cobros enable row level security;
revoke all on all tables in schema her from public, anon, authenticated;
revoke all on all sequences in schema her from public, anon, authenticated;

-- El primer negocio (configuración, no datos de ejemplo): el creador da acceso a Damián desde la pantalla.
insert into her.negocios (nombre) values ('Herrería La Bendición') on conflict (nombre) do nothing;

-- ---------- ayudantes internos (no ejecutables por nadie fuera de las funciones) ----------
create or replace function her.hoy() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'America/Guatemala')::date $$;
create or replace function her.es_creador() returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from core.plataforma_admins a where a.user_id = auth.uid() and a.activo) $$;
-- Contexto de quien llama: negocio y rol. El creador entra como dueño al primer negocio si no es miembro.
create or replace function her.ctx(out negocio bigint, out rol text) language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'HER_SIN_ACCESO' using errcode = '42501'; end if;
  select m.negocio_id, m.rol into negocio, rol from her.miembros m where m.user_id = auth.uid() and m.activo order by m.negocio_id limit 1;
  if negocio is null and her.es_creador() then select n.id, 'dueno' into negocio, rol from her.negocios n order by n.id limit 1; end if;
  if negocio is null then raise exception 'HER_SIN_ACCESO' using errcode = '42501'; end if;
end $$;
create or replace function her.dueno() returns bigint language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from her.ctx();
  if c.rol <> 'dueno' then raise exception 'HER_SOLO_DUENO' using errcode = '42501'; end if;
  return c.negocio;
end $$;
-- Líneas: [{t:B|S, n, med?, c>0, p>=0, pid?}] normalizadas y validadas (máx. 50); el total se calcula aquí, nunca se confía en el cliente.
create or replace function her.lineas(p jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare r jsonb := '[]'::jsonb; x jsonb; c numeric; pr numeric;
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) = 0 or jsonb_array_length(p) > 50 then raise exception 'HER_LINEAS_INVALIDAS' using errcode = '22023'; end if;
  for x in select * from jsonb_array_elements(p) loop
    c := (x ->> 'c')::numeric; pr := (x ->> 'p')::numeric;
    if coalesce(x ->> 't', '') not in ('B', 'S') or length(btrim(coalesce(x ->> 'n', ''))) not between 1 and 120 or length(coalesce(x ->> 'med', '')) > 120
       or c is null or c <= 0 or c > 100000 or pr is null or pr < 0 or pr >= 10000000 then raise exception 'HER_LINEAS_INVALIDAS' using errcode = '22023'; end if;
    r := r || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('t', x ->> 't', 'n', btrim(x ->> 'n'), 'med', nullif(btrim(coalesce(x ->> 'med', '')), ''), 'c', round(c, 2), 'p', round(pr, 2),
                                                                'pid', case when (x ->> 'pid') ~ '^[0-9]{1,18}$' then (x ->> 'pid')::bigint end)));
  end loop;
  return r;
end $$;
create or replace function her.total(p jsonb) returns numeric language sql immutable set search_path = '' as $$
  select coalesce(round(sum((e ->> 'c')::numeric * (e ->> 'p')::numeric), 2), 0) from jsonb_array_elements(p) e $$;
create or replace function her.evento(h jsonb, t text) returns jsonb language sql stable set search_path = '' as $$
  select h || jsonb_build_array(jsonb_build_array(her.hoy(), t)) $$;
create or replace function her.sig_recibo(p_negocio bigint) returns int language sql security definer set search_path = '' as $$
  update her.negocios set sig_recibo = sig_recibo + 1 where id = p_negocio returning sig_recibo - 1 $$;
revoke all on function her.hoy(), her.es_creador(), her.ctx(), her.dueno(), her.lineas(jsonb), her.total(jsonb), her.evento(jsonb, text), her.sig_recibo(bigint) from public, anon, authenticated;

-- ---------- lectura incremental ----------
-- Con p_desde solo lo cambiado después. El ayudante recibe solo pedidos aprobados en adelante, sin precios, y productos sin precio.
create or replace function api.her_estado(p_desde timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; d boolean; n her.negocios;
begin
  select * into c from her.ctx(); d := c.rol = 'dueno';
  select * into n from her.negocios where id = c.negocio;
  return jsonb_build_object('ahora', now(), 'hoy', her.hoy(), 'negocio', jsonb_build_object('id', n.id, 'nombre', n.nombre), 'rol', c.rol, 'creador', her.es_creador(),
    'productos', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', p.id, 't', p.tipo, 'n', p.nombre, 'al', p.alto, 'an', p.ancho, 'fo', p.fondo, 'ni', p.niveles, 'col', p.color,
        'p', case when d then p.precio end, 'ex', p.existencia, 'activo', p.activo)) order by p.tipo, p.nombre)
      from her.productos p where p.negocio_id = c.negocio and (p_desde is null and p.activo or p_desde is not null and p.actualizado_en > p_desde)), '[]'::jsonb),
    'clientes', case when d then coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'n', k.nombre, 'tel', k.telefono, 'nit', k.nit, 'activo', k.activo) order by k.nombre)
      from her.clientes k where k.negocio_id = c.negocio and (p_desde is null and k.activo or p_desde is not null and k.actualizado_en > p_desde)), '[]'::jsonb) else '[]'::jsonb end,
    'pedidos', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', x.id, 'num', x.numero, 'cli', x.cliente_id, 'desc', x.descripcion, 'lugar', x.lugar, 'inst', x.fecha_entrega, 'est', x.estado,
        'it', case when d then x.lineas else (select coalesce(jsonb_agg(e - 'p'), '[]'::jsonb) from jsonb_array_elements(x.lineas) e) end, 'total', case when d then x.total end, 'log', case when d then x.historial else (select coalesce(jsonb_agg(jsonb_build_array(h -> 0, regexp_replace(h ->> 1, '\s*Q[0-9][0-9,]*\.[0-9]{2}', '', 'g'))), '[]'::jsonb) from jsonb_array_elements(x.historial) h) end,
        'felPend', case when d then x.fel_pend end, 'felNit', case when d then x.fel_nit end, 'felNom', case when d then x.fel_nombre end,
        'fac', case when d and x.fel_serie is not null then jsonb_build_object('serie', x.fel_serie, 'num', x.fel_numero, 'f', x.fel_fecha, 'nit', x.fel_nit, 'nom', x.fel_nombre) end)) order by x.numero)
      from her.pedidos x where x.negocio_id = c.negocio and (d or x.estado in ('apr', 'fab', 'lis', 'ent')) and (p_desde is null or x.actualizado_en > p_desde)), '[]'::jsonb),
    'ventas', case when d then coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', v.id, 'f', v.fecha, 'it', v.lineas, 'total', v.total, 'doc', v.documento, 'recibo', v.recibo, 'felPend', v.fel_pend, 'felNit', v.fel_nit, 'felNom', v.fel_nombre,
        'fac', case when v.fel_serie is not null then jsonb_build_object('serie', v.fel_serie, 'num', v.fel_numero, 'f', v.fel_fecha, 'nit', v.fel_nit, 'nom', v.fel_nombre) end)) order by v.id)
      from her.ventas v where v.negocio_id = c.negocio and (p_desde is null or v.actualizado_en > p_desde)), '[]'::jsonb) else '[]'::jsonb end,
    'cobros', case when d then coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', o.id, 'pedido', o.pedido_id, 'venta', o.venta_id, 'recibo', o.recibo, 'f', o.fecha, 'm', o.monto, 'fp', o.forma)) order by o.id)
      from her.cobros o where o.negocio_id = c.negocio and (p_desde is null or o.actualizado_en > p_desde)), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- ---------- catálogo ----------
create or replace function api.her_producto_guardar(p jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
declare ng bigint := her.dueno(); r bigint; t text := p ->> 't';
begin
  if t not in ('B', 'S') then raise exception 'HER_DATOS_INVALIDOS' using errcode = '22023'; end if;
  if (p ->> 'id') is null then
    insert into her.productos (negocio_id, tipo, nombre, alto, ancho, fondo, niveles, color, precio, existencia)
      values (ng, t, btrim(p ->> 'n'), (p ->> 'al')::numeric, (p ->> 'an')::numeric, (p ->> 'fo')::numeric, (p ->> 'ni')::int, nullif(btrim(coalesce(p ->> 'col', '')), ''), round((p ->> 'p')::numeric, 2), coalesce((p ->> 'ex')::int, 0)) returning id into r;
  else
    update her.productos set tipo = t, nombre = btrim(p ->> 'n'), alto = (p ->> 'al')::numeric, ancho = (p ->> 'an')::numeric, fondo = (p ->> 'fo')::numeric, niveles = (p ->> 'ni')::int,
      color = nullif(btrim(coalesce(p ->> 'col', '')), ''), precio = round((p ->> 'p')::numeric, 2), activo = coalesce((p ->> 'activo')::boolean, true), actualizado_en = now()
      where id = (p ->> 'id')::bigint and negocio_id = ng returning id into r;
    if r is null then raise exception 'HER_NO_EXISTE' using errcode = 'P0002'; end if;
  end if;
  return r;
end $$;
-- «＋ Fabriqué»: suma a la existencia lo terminado (dueño o ayudante). Solo suma; restar es por venta.
create or replace function api.her_existencia_sumar(p_id bigint, p_cantidad int) returns int language plpgsql security definer set search_path = '' as $$
declare c record; r int;
begin
  select * into c from her.ctx();
  if p_cantidad is null or p_cantidad < 1 or p_cantidad > 10000 then raise exception 'HER_DATOS_INVALIDOS' using errcode = '22023'; end if;
  update her.productos set existencia = existencia + p_cantidad, actualizado_en = now() where id = p_id and negocio_id = c.negocio and tipo = 'B' and activo returning existencia into r;
  if r is null then raise exception 'HER_NO_EXISTE' using errcode = 'P0002'; end if;
  return r;
end $$;

-- ---------- clientes ----------
create or replace function api.her_cliente_guardar(p jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
declare ng bigint := her.dueno(); r bigint; v_nit text := upper(coalesce(nullif(btrim(p ->> 'nit'), ''), 'CF'));
begin
  if (p ->> 'id') is null then
    insert into her.clientes (negocio_id, nombre, telefono, nit) values (ng, btrim(p ->> 'n'), nullif(btrim(coalesce(p ->> 'tel', '')), ''), v_nit) returning id into r;
  else
    update her.clientes set nombre = btrim(p ->> 'n'), telefono = nullif(btrim(coalesce(p ->> 'tel', '')), ''), nit = v_nit, activo = coalesce((p ->> 'activo')::boolean, true), actualizado_en = now()
      where id = (p ->> 'id')::bigint and negocio_id = ng returning id into r;
    if r is null then raise exception 'HER_NO_EXISTE' using errcode = 'P0002'; end if;
  end if;
  return r;
end $$;

-- ---------- pedidos ----------
-- Crear o editar una cotización (solo mientras está en «cot»).
create or replace function api.her_pedido_guardar(p jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
declare ng bigint := her.dueno(); l jsonb := her.lineas(p -> 'it'); r bigint; cli bigint := (p ->> 'cli')::bigint; num int;
begin
  if cli is not null and not exists (select 1 from her.clientes where id = cli and negocio_id = ng) then raise exception 'HER_NO_EXISTE' using errcode = 'P0002'; end if;
  if (p ->> 'id') is null then
    update her.negocios set sig_pedido = sig_pedido + 1 where id = ng returning sig_pedido - 1 into num;
    insert into her.pedidos (negocio_id, numero, cliente_id, descripcion, lugar, lineas, total, historial, creado_por)
      values (ng, num, cli, btrim(p ->> 'desc'), nullif(btrim(coalesce(p ->> 'lugar', '')), ''), l, her.total(l), her.evento('[]'::jsonb, 'Cotización creada'), auth.uid()) returning id into r;
  else
    update her.pedidos set cliente_id = cli, descripcion = btrim(p ->> 'desc'), lugar = nullif(btrim(coalesce(p ->> 'lugar', '')), ''), lineas = l, total = her.total(l),
      historial = her.evento(historial, 'Cotización modificada'), actualizado_en = now()
      where id = (p ->> 'id')::bigint and negocio_id = ng and estado = 'cot' returning id into r;
    if r is null then raise exception 'HER_NO_EDITABLE' using errcode = 'P0002'; end if;
  end if;
  return r;
end $$;
-- Cambiar el estado. Ayudante: solo fab→lis y lis→ent. Dueño: avanzar, anular (sin cobros) o anotar el envío de la cotización (p_estado = 'envio').
create or replace function api.her_pedido_estado(p_id bigint, p_estado text, p_fecha date default null) returns text language plpgsql security definer set search_path = '' as $$
declare c record; x her.pedidos; txt text;
begin
  select * into c from her.ctx();
  select * into x from her.pedidos where id = p_id and negocio_id = c.negocio for update;
  if x.id is null then raise exception 'HER_NO_EXISTE' using errcode = 'P0002'; end if;
  if p_estado = 'envio' and c.rol = 'dueno' then
    update her.pedidos set historial = her.evento(historial, 'Cotización enviada por WhatsApp'), actualizado_en = now() where id = x.id; return x.estado;
  end if;
  if not ((x.estado, p_estado) in (('fab', 'lis'), ('lis', 'ent')) or c.rol = 'dueno' and ((x.estado, p_estado) in (('cot', 'apr'), ('apr', 'fab'), ('fab', 'lis'), ('lis', 'ent'))
          or p_estado = 'anu' and x.estado <> 'anu' and not exists (select 1 from her.cobros where pedido_id = x.id))) then
    raise exception 'HER_ESTADO_INVALIDO' using errcode = '22023';
  end if;
  txt := case p_estado when 'apr' then 'Aprobado' when 'fab' then 'Pasó a fabricación' when 'lis' then 'Listo para entregar' when 'ent' then 'Entregado al cliente' else 'Anulado' end;
  update her.pedidos set estado = p_estado, fecha_entrega = coalesce(p_fecha, fecha_entrega), historial = her.evento(historial, txt), actualizado_en = now() where id = x.id;
  return p_estado;
end $$;
-- Cobro con recibo (anticipo o saldo). Nunca más que el saldo. Con p_aprobar, una cotización pasa a «Aprobado».
create or replace function api.her_cobrar(p_pedido bigint, p_monto numeric, p_forma text, p_aprobar boolean default false, p_fecha_entrega date default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare ng bigint := her.dueno(); x her.pedidos; saldo numeric; rec int; m numeric := round(p_monto, 2);
begin
  select * into x from her.pedidos where id = p_pedido and negocio_id = ng for update;
  if x.id is null or x.estado = 'anu' then raise exception 'HER_NO_EXISTE' using errcode = 'P0002'; end if;
  if x.estado = 'cot' and not p_aprobar then raise exception 'HER_ESTADO_INVALIDO' using errcode = '22023'; end if;
  saldo := x.total - coalesce((select sum(monto) from her.cobros where pedido_id = x.id), 0);
  if m is null or m <= 0 or m > saldo then raise exception 'HER_MONTO_INVALIDO' using errcode = '22023'; end if;
  rec := her.sig_recibo(ng);
  insert into her.cobros (negocio_id, pedido_id, recibo, fecha, monto, forma, creado_por) values (ng, x.id, rec, her.hoy(), m, p_forma, auth.uid());
  update her.pedidos set estado = case when x.estado = 'cot' then 'apr' else estado end, fecha_entrega = coalesce(p_fecha_entrega, fecha_entrega),
    historial = her.evento(historial, case when x.estado = 'cot' then 'Aprobado con anticipo Q' else 'Cobro Q' end || to_char(m, 'FM999,999,990.00') || ' (recibo R-' || lpad(rec::text, 4, '0') || ')'), actualizado_en = now()
    where id = x.id;
  return jsonb_build_object('recibo', rec, 'saldo', saldo - m);
end $$;

-- ---------- venta rápida ----------
-- Descuenta la existencia de cada estante (pid) en la misma transacción; si no alcanza, no se hace nada.
create or replace function api.her_venta(p_lineas jsonb, p_forma text, p_documento text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare ng bigint := her.dueno(); l jsonb := her.lineas(p_lineas); e jsonb; v bigint; rec int; t numeric := her.total(l); ok int;
begin
  if p_documento not in ('recibo', 'fel') or t <= 0 then raise exception 'HER_DATOS_INVALIDOS' using errcode = '22023'; end if;
  for e in select * from jsonb_array_elements(l) loop
    if e ? 'pid' and e ->> 't' = 'B' then
      if (e ->> 'c')::numeric <> trunc((e ->> 'c')::numeric) then raise exception 'HER_DATOS_INVALIDOS' using errcode = '22023'; end if;
      update her.productos set existencia = existencia - ((e ->> 'c')::numeric)::int, actualizado_en = now() where id = (e ->> 'pid')::bigint and negocio_id = ng and existencia >= ((e ->> 'c')::numeric)::int;
      get diagnostics ok = row_count;
      if ok = 0 then raise exception 'HER_SIN_EXISTENCIA' using errcode = '22023'; end if;
    end if;
  end loop;
  if p_documento = 'recibo' then rec := her.sig_recibo(ng); end if;
  insert into her.ventas (negocio_id, fecha, lineas, total, documento, recibo, creado_por) values (ng, her.hoy(), l, t, p_documento, rec, auth.uid()) returning id into v;
  insert into her.cobros (negocio_id, venta_id, recibo, fecha, monto, forma, creado_por) values (ng, v, rec, her.hoy(), t, p_forma, auth.uid());
  return jsonb_build_object('id', v, 'recibo', rec, 'total', t);
end $$;

-- ---------- factura FEL (emitida en NEXA FEL) ----------
-- Sin serie: marca «enviada a NEXA FEL» con el NIT y nombre usados. Con serie y número: la anota (una sola vez). Pedido: solo si está pagado completo.
create or replace function api.her_fel(p_tipo text, p_id bigint, p_nit text, p_nombre text, p_serie text default null, p_numero text default null) returns boolean language plpgsql security definer set search_path = '' as $$
declare ng bigint := her.dueno(); s text := upper(btrim(coalesce(p_serie, ''))); nu text := btrim(coalesce(p_numero, '')); nit text := upper(coalesce(nullif(btrim(p_nit), ''), 'CF')); nom text := left(btrim(coalesce(p_nombre, '')), 200); n int;
begin
  if p_tipo not in ('pedido', 'venta') or nit !~ '^(CF|[0-9]{1,15}-?[0-9K])$' then raise exception 'HER_DATOS_INVALIDOS' using errcode = '22023'; end if;
  if s <> '' and (s !~ '^[A-Z0-9]{4,20}$' or nu !~ '^[0-9]{4,12}$') then raise exception 'HER_DATOS_INVALIDOS' using errcode = '22023'; end if;
  if p_tipo = 'pedido' then
    update her.pedidos x set fel_pend = (s = ''), fel_nit = nit, fel_nombre = nom, fel_serie = nullif(s, ''), fel_numero = nullif(nu, ''), fel_fecha = case when s <> '' then her.hoy() end,
      historial = her.evento(historial, case when s = '' then 'Enviado a NEXA FEL para certificar' else 'Factura ' || s || '-' || nu || ' certificada en NEXA FEL' end), actualizado_en = now()
      where x.id = p_id and x.negocio_id = ng and x.fel_serie is null and x.estado <> 'anu' and x.total > 0
        and x.total <= coalesce((select sum(o.monto) from her.cobros o where o.pedido_id = x.id), 0);
  else
    update her.ventas v set fel_pend = (s = ''), fel_nit = nit, fel_nombre = nom, fel_serie = nullif(s, ''), fel_numero = nullif(nu, ''), fel_fecha = case when s <> '' then her.hoy() end, actualizado_en = now()
      where v.id = p_id and v.negocio_id = ng and v.documento = 'fel' and v.fel_serie is null;
  end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'HER_NO_FACTURABLE' using errcode = '22023'; end if;
  return true;
end $$;

-- ---------- accesos (solo el creador) ----------
create or replace function api.her_accesos() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not her.es_creador() then raise exception 'HER_SOLO_CREADOR' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('negocio', n.nombre, 'usuario', regexp_replace(u.email, '@planes\.sistegua\.com$', ''), 'rol', m.rol, 'activo', m.activo) order by n.id, u.email)
    from her.miembros m join her.negocios n on n.id = m.negocio_id join auth.users u on u.id = m.user_id), '[]'::jsonb);
end $$;
create or replace function api.her_acceso_dar(p_usuario text, p_rol text, p_activo boolean default true) returns boolean language plpgsql security definer set search_path = '' as $$
declare u uuid; ng bigint; correo text := lower(btrim(coalesce(p_usuario, '')));
begin
  if not her.es_creador() then raise exception 'HER_SOLO_CREADOR' using errcode = '42501'; end if;
  if p_rol not in ('dueno', 'ayudante') or correo = '' then raise exception 'HER_DATOS_INVALIDOS' using errcode = '22023'; end if;
  if position('@' in correo) = 0 then correo := correo || '@planes.sistegua.com'; end if;
  select id into u from auth.users where lower(email) = correo limit 1;
  if u is null then raise exception 'HER_USUARIO_NO_EXISTE' using errcode = 'P0002'; end if;
  select id into ng from her.negocios order by id limit 1;
  insert into her.miembros (negocio_id, user_id, rol, activo) values (ng, u, p_rol, coalesce(p_activo, true))
    on conflict (negocio_id, user_id) do update set rol = excluded.rol, activo = excluded.activo, actualizado_en = now();
  return true;
end $$;

revoke all on function api.her_estado(timestamptz), api.her_producto_guardar(jsonb), api.her_existencia_sumar(bigint, int), api.her_cliente_guardar(jsonb), api.her_pedido_guardar(jsonb),
  api.her_pedido_estado(bigint, text, date), api.her_cobrar(bigint, numeric, text, boolean, date), api.her_venta(jsonb, text, text), api.her_fel(text, bigint, text, text, text, text),
  api.her_accesos(), api.her_acceso_dar(text, text, boolean) from public, anon;
grant execute on function api.her_estado(timestamptz), api.her_producto_guardar(jsonb), api.her_existencia_sumar(bigint, int), api.her_cliente_guardar(jsonb), api.her_pedido_guardar(jsonb),
  api.her_pedido_estado(bigint, text, date), api.her_cobrar(bigint, numeric, text, boolean, date), api.her_venta(jsonb, text, text), api.her_fel(text, bigint, text, text, text, text),
  api.her_accesos(), api.her_acceso_dar(text, text, boolean) to authenticated;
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
do $hv$ begin
  if has_schema_privilege('authenticated', 'her', 'usage') or has_schema_privilege('anon', 'her', 'usage') then raise exception 'DESHECHO: el esquema her quedó expuesto'; end if;
  if has_function_privilege('anon', 'api.her_estado(timestamptz)', 'execute') then raise exception 'DESHECHO: anon puede usar herrería'; end if;
  if not has_function_privilege('authenticated', 'api.her_venta(jsonb, text, text)', 'execute') then raise exception 'DESHECHO: falta el permiso de venta'; end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'her' and c.relkind = 'r' and not c.relrowsecurity) then raise exception 'DESHECHO: tabla de her sin RLS'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'herreria_r01', 'funciones', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname like 'her\_%'), 'negocios', (select count(*) from her.negocios), 'pedidos', (select count(*) from her.pedidos)) as herreria;
