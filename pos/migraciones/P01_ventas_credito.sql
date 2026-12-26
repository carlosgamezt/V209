-- NEXA POS · P01 · clientes, ventas con pago mixto (Efectivo, Tarjeta, Transferencia, Depósito) y saldo a crédito con plazo, abonos y anulación con motivo.
-- Ventas, líneas, pagos y créditos solo nacen dentro de pos.vender (SECURITY INVOKER: las políticas RLS y permisos de quien vende siguen aplicando);
-- los precios salen del catálogo, nunca del equipo. Nada se borra: una venta se anula con motivo y devuelve el inventario; un abono se anula con motivo.
-- Reglas de crédito (pos.config): limite = bloquear | autorizar | avisar; vencidos = bloquear | autorizar | avisar. «autorizar» exige credito.autorizar a quien vende.
begin;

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
commit;
