-- NEXA Restaurantes R08 (11-dic-2026, Carlos: historial de cobros y facturas, dashboard, recibos, anulaciones «ya probadas en NEXA FEL» y cierre de caja con arqueo).
-- 1. Recibo: cada cobro lleva un correlativo por restaurante (R-000001…), asignado por la base al cobrar. Los cobros que ya existen se numeran por fecha.
-- 2. Anular cobro (devolución): res.anular_cobro con motivo; requiere «comanda.anular» (encargado/administrador). Si el cobro tiene factura vigente, primero se anula la factura.
--    La devolución sale del turno ABIERTO (anulado_turno_id); el cierre de ese turno la resta del efectivo esperado.
-- 3. Factura: el motor de NEXA FEL anula en Digifact TEST (res.fel_anulaciones, misma lógica que FEL); un cobro puede tener una factura anulada y otra nueva (corregir).
-- 4. Cierre de caja: res.turno_cierre guarda conteo por billetes, voucher de tarjeta, transferencias confirmadas, salidas y nota (obligatoria si hay faltante o sobrante).
-- 5. Historial y tablero calculados en el servidor (una consulta por periodo, sin sondeo). Todo SECURITY INVOKER; la RLS existente decide qué ve cada quien. Aditiva e idempotente.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';

-- ---------- 1. correlativo de recibo ----------
alter table res.pagos add column if not exists recibo integer;
alter table res.pagos add column if not exists anulado_en timestamptz;
alter table res.pagos add column if not exists anulado_por uuid;
alter table res.pagos add column if not exists anulado_motivo text;
alter table res.pagos add column if not exists anulado_turno_id bigint references res.turnos (id);
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'pagos_anulado_motivo_largo' and conrelid = 'res.pagos'::regclass) then
    alter table res.pagos add constraint pagos_anulado_motivo_largo check (anulado_motivo is null or length(btrim(anulado_motivo)) between 3 and 200);
  end if;
end $c$;
do $b$ begin
  if exists (select 1 from res.pagos where recibo is null) then
    alter table res.pagos disable trigger pagos_fel;
    update res.pagos p set recibo = x.n from (
      select q.id, coalesce((select max(m.recibo) from res.pagos m where m.empresa_id = q.empresa_id), 0) + row_number() over (partition by q.empresa_id order by q.creado_en, q.id) as n
      from res.pagos q where q.recibo is null) x where p.id = x.id;
    alter table res.pagos enable trigger pagos_fel;
  end if;
end $b$;
create unique index if not exists pagos_recibo_uq on res.pagos (empresa_id, recibo);
create index if not exists pagos_fecha on res.pagos (empresa_id, creado_en desc);

create or replace function res.validar_pago() returns trigger language plpgsql set search_path = '' as $$
begin
  new.creado_por := auth.uid(); new.creado_en := now();
  if not exists (select 1 from res.turnos t where t.id = new.turno_id and t.empresa_id = new.empresa_id and t.cerrado_en is null) then raise exception 'MESA_TURNO: abre el turno de caja antes de cobrar' using errcode = '22023'; end if;
  -- R08: correlativo de recibo por restaurante (un cobro a la vez por empresa: candado de la transacción)
  perform pg_advisory_xact_lock(hashtextextended('res.recibo:' || new.empresa_id::text, 0));
  select coalesce(max(recibo), 0) + 1 into new.recibo from res.pagos where empresa_id = new.empresa_id;
  new.anulado_en := null; new.anulado_por := null; new.anulado_motivo := null; new.anulado_turno_id := null;
  return new;
end $$;

-- Cambios permitidos a un cobro: anotar la factura (una vez; otra vez solo si la anterior está ANULADA en Digifact) y anularlo (una vez, con motivo y permiso).
create or replace function res.validar_pago_fel() returns trigger language plpgsql set search_path = '' as $$
declare t bigint;
begin
  if (new.empresa_id, new.cuenta_id, new.turno_id, new.consumo, new.propina, new.total, new.metodo, new.detalle, new.nit, new.nombre, new.creado_por, new.creado_por_nombre, new.creado_en, new.recibo)
     is distinct from (old.empresa_id, old.cuenta_id, old.turno_id, old.consumo, old.propina, old.total, old.metodo, old.detalle, old.nit, old.nombre, old.creado_por, old.creado_por_nombre, old.creado_en, old.recibo) then
    raise exception 'MESA_SIN_PERMISO: los datos del cobro no cambian' using errcode = '42501'; end if;
  if (new.fel_serie, new.fel_numero) is distinct from (old.fel_serie, old.fel_numero) then
    if old.fel_serie is not null and not exists (select 1 from res.fel_documentos d where d.pago_id = old.id and d.serie = old.fel_serie and d.numero = old.fel_numero and d.estado_fiscal = 'anulado') then
      raise exception 'MESA_FACTURADO: este cobro ya tiene su factura anotada' using errcode = '22023'; end if;
    -- quitar la factura del cobro solo si la anterior quedó ANULADA (la anulación la hace el servicio de factura); el registro queda en res.fel_documentos
    if (new.fel_serie is null) <> (new.fel_numero is null) or (new.fel_serie is null and old.fel_serie is null) then raise exception 'MESA_DATOS: escribe la serie y el número de la factura' using errcode = '22023'; end if;
    new.fel_en := now(); new.fel_por := auth.uid();
  elsif (new.fel_en, new.fel_por) is distinct from (old.fel_en, old.fel_por) then raise exception 'MESA_SIN_PERMISO: esos datos de la factura no cambian' using errcode = '42501';
  end if;
  if (new.anulado_motivo, new.anulado_en, new.anulado_por, new.anulado_turno_id) is distinct from (old.anulado_motivo, old.anulado_en, old.anulado_por, old.anulado_turno_id) then
    if old.anulado_en is not null then raise exception 'MESA_ANULADO: este cobro ya está anulado' using errcode = '22023'; end if;
    if not res.puede(old.empresa_id, 'comanda.anular') then raise exception 'MESA_SIN_PERMISO: anular un cobro requiere al encargado o al administrador' using errcode = '42501'; end if;
    if length(btrim(coalesce(new.anulado_motivo, ''))) < 3 then raise exception 'MESA_MOTIVO: escribe el motivo de la anulación' using errcode = '22023'; end if;
    if exists (select 1 from res.fel_documentos d where d.pago_id = old.id and d.estado_fiscal in ('certificado', 'anulacion_solicitada')) then
      raise exception 'MESA_FACTURADO: primero anula la factura de este cobro' using errcode = '22023'; end if;
    if exists (select 1 from res.fel_documentos d where d.pago_id = old.id and d.pendiente) then
      raise exception 'MESA_FACTURADO: la factura de este cobro está pendiente de confirmar con Digifact' using errcode = '22023'; end if;
    select id into t from res.turnos where empresa_id = old.empresa_id and cerrado_en is null;
    if t is null then raise exception 'MESA_TURNO: abre el turno de caja para registrar la devolución' using errcode = '22023'; end if;
    new.anulado_motivo := btrim(new.anulado_motivo); new.anulado_en := now(); new.anulado_por := auth.uid(); new.anulado_turno_id := t;
  end if;
  return new;
end $$;

create or replace function res.anular_cobro(p_pago bigint, p_motivo text) returns jsonb language plpgsql set search_path = '' as $$
declare p record;
begin
  update res.pagos set anulado_motivo = p_motivo where id = p_pago returning id, total, anulado_en, anulado_turno_id into p;
  if p.id is null then raise exception 'MESA_SIN_PERMISO: cobro no encontrado o sin permiso' using errcode = '42501'; end if;
  return jsonb_build_object('pago', p.id, 'devolucion', p.total, 'anulado_en', p.anulado_en, 'turno', p.anulado_turno_id);
end $$;

-- ---------- 3. factura: anulación (estado fiscal) y corrección ----------
do $f$ declare n text; begin
  select conname into n from pg_constraint where conrelid = 'res.fel_documentos'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%estado_fiscal%' and pg_get_constraintdef(oid) not like '%autorizacion%';
  if n is not null and position('anulado' in (select pg_get_constraintdef(oid) from pg_constraint where conname = n and conrelid = 'res.fel_documentos'::regclass)) = 0 then
    execute format('alter table res.fel_documentos drop constraint %I', n);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'res.fel_documentos'::regclass and conname = 'fel_documentos_estado_fiscal_r08') then
    alter table res.fel_documentos add constraint fel_documentos_estado_fiscal_r08 check (estado_fiscal in ('ninguno', 'certificado', 'anulacion_solicitada', 'anulado'));
  end if;
  select conname into n from pg_constraint where conrelid = 'res.fel_documentos'::regclass and contype = 'u' and pg_get_constraintdef(oid) = 'UNIQUE (pago_id)';
  if n is not null then execute format('alter table res.fel_documentos drop constraint %I', n); end if;
end $f$;
-- un solo documento VIGENTE por cobro; los anulados quedan como registro
create unique index if not exists fel_documentos_pago_vigente_uq on res.fel_documentos (pago_id) where estado_fiscal <> 'anulado';
create index if not exists fel_documentos_pago on res.fel_documentos (empresa_id, pago_id);

create or replace function res.fel_guardia_documento() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'MESA_FEL: los documentos fiscales no se borran' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.pago_id, new.ambiente) is distinct from (old.id, old.empresa_id, old.pago_id, old.ambiente) then raise exception 'MESA_FEL: el documento no cambia de cobro' using errcode = '42501'; end if;
  if old.estado_fiscal in ('certificado', 'anulacion_solicitada', 'anulado') then
    -- certificado: solo cambia su estado por la anulación (certificado → solicitada → anulado, o de vuelta a certificado si Digifact la rechaza)
    if (new.receptor, new.lineas, new.total, new.autorizacion, new.serie, new.numero, new.fecha_certificacion) is distinct from (old.receptor, old.lineas, old.total, old.autorizacion, old.serie, old.numero, old.fecha_certificacion)
       or not ((old.estado_fiscal = 'certificado' and new.estado_fiscal in ('certificado', 'anulacion_solicitada'))
            or (old.estado_fiscal = 'anulacion_solicitada' and new.estado_fiscal in ('anulacion_solicitada', 'anulado', 'certificado'))
            or (old.estado_fiscal = 'anulado' and new.estado_fiscal = 'anulado')) then
      raise exception 'MESA_FEL: un documento certificado no cambia' using errcode = '42501'; end if;
    new.actualizado_en := now(); return new;
  end if;
  if new.estado_fiscal not in ('ninguno', 'certificado') then raise exception 'MESA_FEL: un documento sin certificar no se anula' using errcode = '42501'; end if;
  if (new.receptor, new.lineas, new.total) is distinct from (old.receptor, old.lineas, old.total)
     and exists (select 1 from res.fel_operaciones o where o.documento_id = old.id and o.estado in ('enviando', 'certificada', 'desconocida')) then
    raise exception 'MESA_FEL: el documento ya se envió a Digifact; no se modifica' using errcode = '42501';
  end if;
  new.actualizado_en := now();
  return new;
end $$;

-- «pendiente»: el documento tiene un envío a Digifact sin resultado (enviando o desconocida). Lo mantiene un disparador de res.fel_operaciones (que escribe el servicio de factura),
-- para que la caja sepa que ese cobro no se anula todavía sin abrirle las operaciones internas.
alter table res.fel_documentos add column if not exists pendiente boolean not null default false;
create or replace function res.fel_marcar_pendiente() returns trigger language plpgsql set search_path = '' as $$
begin
  update res.fel_documentos set pendiente = exists (select 1 from res.fel_operaciones o where o.documento_id = new.documento_id and o.estado in ('enviando', 'desconocida'))
   where id = new.documento_id and pendiente is distinct from exists (select 1 from res.fel_operaciones o where o.documento_id = new.documento_id and o.estado in ('enviando', 'desconocida'));
  return null;
end $$;
drop trigger if exists fel_marcar_pendiente on res.fel_operaciones;
create trigger fel_marcar_pendiente after insert or update of estado on res.fel_operaciones for each row execute function res.fel_marcar_pendiente();
update res.fel_documentos d set pendiente = true where not d.pendiente and exists (select 1 from res.fel_operaciones o where o.documento_id = d.id and o.estado in ('enviando', 'desconocida'));
grant select (pendiente) on res.fel_documentos to authenticated;

create table if not exists res.fel_anulaciones (
  id uuid primary key, empresa_id uuid not null, documento_id uuid not null, operacion_cert_id uuid not null references res.fel_operaciones (id),
  autorizacion text not null, nit_receptor text not null, fecha_emision text not null, motivo text not null check (length(motivo) between 3 and 200),
  estado text not null check (estado in ('anulando', 'anulada', 'rechazada', 'desconocida', 'no_enviada')),
  creada_ms bigint not null, actualizada_ms bigint not null, actor_id uuid not null, intentos_conciliacion integer not null default 0, resultado jsonb,
  creado_en timestamptz not null default now(),
  foreign key (empresa_id, documento_id) references res.fel_documentos (empresa_id, id)
);
create unique index if not exists fel_anul_una_que_bloquea_uq on res.fel_anulaciones (documento_id) where estado in ('anulando', 'desconocida', 'anulada');
create index if not exists fel_anul_documento_idx on res.fel_anulaciones (empresa_id, documento_id);
create or replace function res.fel_guardia_anulacion() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'MESA_FEL: las anulaciones no se borran' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.documento_id, new.operacion_cert_id, new.autorizacion, new.nit_receptor, new.fecha_emision, new.motivo, new.creada_ms, new.actor_id)
     is distinct from (old.id, old.empresa_id, old.documento_id, old.operacion_cert_id, old.autorizacion, old.nit_receptor, old.fecha_emision, old.motivo, old.creada_ms, old.actor_id) then
    raise exception 'MESA_FEL: los datos de la anulación no cambian' using errcode = '42501'; end if;
  if old.estado in ('anulada', 'rechazada', 'no_enviada') and new.estado is distinct from old.estado then raise exception 'MESA_FEL: una anulación terminada no cambia' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists fel_guardia_anulacion on res.fel_anulaciones;
create trigger fel_guardia_anulacion before update or delete on res.fel_anulaciones for each row execute function res.fel_guardia_anulacion();
alter table res.fel_anulaciones enable row level security;
revoke all on res.fel_anulaciones from public, anon, authenticated;
grant select (id, empresa_id, documento_id, estado, motivo, creado_en) on res.fel_anulaciones to authenticated;
drop policy if exists fel_anul_sel on res.fel_anulaciones;
create policy fel_anul_sel on res.fel_anulaciones for select to authenticated using (empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[]));

-- contexto de la factura (igual que R07) + quién puede anular
create or replace function res.fel_contexto(p_pago bigint) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare p record; v_lin jsonb; v_suma numeric; v_cfg jsonb; v_prop boolean; v_etq text;
begin
  select id, empresa_id, cuenta_id, consumo, propina, nit, nombre, fel_serie, anulado_en into p from res.pagos where id = p_pago;
  if p.id is null then raise exception 'MESA_NO_EXISTE: cobro no encontrado' using errcode = 'P0002'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('tipo', 'Bien', 'descripcion', left(nombre, 120), 'cantidad', cant::text, 'precioUnitario', (precio::numeric(12,2))::text, 'descuento', '0') order by nombre), '[]'::jsonb), coalesce(sum(precio * cant), 0)
    into v_lin, v_suma from (select nombre, precio, sum(cantidad) as cant from res.lineas where pago_id = p.id and estado <> 'anulado' group by nombre, precio) l;
  if jsonb_array_length(v_lin) = 0 or abs(v_suma - p.consumo) > 0.005 then
    v_lin := jsonb_build_array(jsonb_build_object('tipo', 'Bien', 'descripcion', 'Consumo de alimentos y bebidas', 'cantidad', '1', 'precioUnitario', (p.consumo::numeric(12,2))::text, 'descuento', '0'));
  end if;
  select datos into v_cfg from res.config where empresa_id = p.empresa_id;
  v_prop := coalesce((v_cfg ->> 'propina_fel')::boolean, true) and p.propina > 0;
  if v_prop then v_lin := v_lin || jsonb_build_array(jsonb_build_object('tipo', 'Servicio', 'descripcion', 'Propina', 'cantidad', '1', 'precioUnitario', (p.propina::numeric(12,2))::text, 'descuento', '0')); end if;
  select etiqueta into v_etq from res.cuentas where id = p.cuenta_id;
  return jsonb_build_object('empresa_id', p.empresa_id, 'pago_id', p.id, 'actor', auth.uid(), 'etiqueta', coalesce(v_etq, 'Cuenta'),
    'puede_certificar', res.puede(p.empresa_id, 'caja.cobrar') and p.anulado_en is null, 'puede_ver', res.puede(p.empresa_id, 'caja.cobrar') or res.puede(p.empresa_id, 'reportes.ver'),
    'puede_anular', res.puede(p.empresa_id, 'comanda.anular'), 'cobro_anulado', p.anulado_en is not null,
    'consumo', p.consumo, 'propina', p.propina, 'total', p.consumo + case when v_prop then p.propina else 0 end, 'nit', p.nit, 'nombre', p.nombre, 'lineas', v_lin);
end $$;
create or replace function res.fel_contexto_empresa(p_empresa uuid) returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('empresa_id', p_empresa, 'actor', auth.uid(), 'puede_certificar', res.puede(p_empresa, 'caja.cobrar'), 'puede_ver', res.puede(p_empresa, 'caja.cobrar') or res.puede(p_empresa, 'reportes.ver'),
    'puede_anular', res.puede(p_empresa, 'comanda.anular')) $$;

-- ---------- 4. cierre de caja con arqueo ----------
alter table res.turnos add column if not exists cierre jsonb;
create or replace function res.turno_cierre(p_turno bigint, p_cierre jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare t record; r jsonb; k text; v jsonb; cnt jsonb := '{}'::jsonb; v_cont numeric := 0; sal jsonb := '[]'::jsonb; ssal numeric := 0; x jsonb; nota text; dif numeric; esperado numeric;
  vou numeric; trf numeric; dev jsonb;
begin
  select * into t from res.turnos where id = p_turno for update;
  if t is null or t.cerrado_en is not null then raise exception 'MESA_TURNO: el turno no está abierto' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_cierre, '{}'::jsonb)) <> 'object' then raise exception 'MESA_DATOS: datos del cierre no válidos' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(coalesce(p_cierre -> 'conteo', '{}'::jsonb)) loop
    if k not in ('200', '100', '50', '20', '10', '5', '1', '0.5', '0.25', '0.1', '0.05') then raise exception 'MESA_DATOS: denominación no válida (%)', k using errcode = '22023'; end if;
    if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric < 0 or (v #>> '{}')::numeric > 100000 or (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric) then raise exception 'MESA_DATOS: cantidad no válida para Q%', k using errcode = '22023'; end if;
    if (v #>> '{}')::int > 0 then cnt := cnt || jsonb_build_object(k, (v #>> '{}')::int); v_cont := v_cont + k::numeric * (v #>> '{}')::int; end if;
  end loop;
  if jsonb_typeof(coalesce(p_cierre -> 'salidas', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_cierre -> 'salidas', '[]'::jsonb)) > 50 then raise exception 'MESA_DATOS: salidas no válidas' using errcode = '22023'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_cierre -> 'salidas', '[]'::jsonb)) loop
    if length(btrim(coalesce(x ->> 'concepto', ''))) not between 1 and 80 or jsonb_typeof(x -> 'monto') <> 'number' or (x ->> 'monto')::numeric <= 0 or (x ->> 'monto')::numeric > 100000 then
      raise exception 'MESA_DATOS: cada salida lleva concepto y monto' using errcode = '22023'; end if;
    sal := sal || jsonb_build_array(jsonb_build_object('concepto', btrim(x ->> 'concepto'), 'monto', round((x ->> 'monto')::numeric, 2))); ssal := ssal + round((x ->> 'monto')::numeric, 2);
  end loop;
  vou := case when jsonb_typeof(p_cierre -> 'voucher') = 'number' and (p_cierre ->> 'voucher')::numeric >= 0 then round((p_cierre ->> 'voucher')::numeric, 2) end;
  trf := case when jsonb_typeof(p_cierre -> 'transferencias') = 'number' and (p_cierre ->> 'transferencias')::numeric >= 0 then round((p_cierre ->> 'transferencias')::numeric, 2) end;
  nota := nullif(btrim(left(coalesce(p_cierre ->> 'nota', ''), 300)), '');
  select jsonb_build_object('fondo', t.fondo, 'cuentas', count(distinct cuenta_id), 'pagos', count(*), 'recibos', count(*) filter (where fel_serie is null), 'facturas', count(*) filter (where fel_serie is not null),
    'consumo', coalesce(sum(consumo), 0), 'propinas', coalesce(sum(propina), 0),
    'efectivo', coalesce(sum(case metodo when 'efectivo' then total when 'mixto' then coalesce((detalle ->> 'efectivo')::numeric, 0) else 0 end), 0),
    'tarjeta', coalesce(sum(case metodo when 'tarjeta' then total when 'mixto' then coalesce((detalle ->> 'tarjeta')::numeric, 0) else 0 end), 0),
    'transferencia', coalesce(sum(case metodo when 'transferencia' then total when 'mixto' then coalesce((detalle ->> 'transferencia')::numeric, 0) else 0 end), 0))
    into r from res.pagos where turno_id = p_turno;
  -- devoluciones registradas en ESTE turno (cobros anulados mientras estaba abierto), por forma de pago
  select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0),
    'efectivo', coalesce(sum(case metodo when 'efectivo' then total when 'mixto' then coalesce((detalle ->> 'efectivo')::numeric, 0) else 0 end), 0),
    'tarjeta', coalesce(sum(case metodo when 'tarjeta' then total when 'mixto' then coalesce((detalle ->> 'tarjeta')::numeric, 0) else 0 end), 0),
    'transferencia', coalesce(sum(case metodo when 'transferencia' then total when 'mixto' then coalesce((detalle ->> 'transferencia')::numeric, 0) else 0 end), 0))
    into dev from res.pagos where anulado_turno_id = p_turno;
  esperado := t.fondo + (r ->> 'efectivo')::numeric - (dev ->> 'efectivo')::numeric - ssal;
  dif := v_cont - esperado;
  if abs(dif) >= 0.005 and nota is null then raise exception 'MESA_NOTA: hay % de %; escribe una nota en el cierre', case when dif < 0 then 'faltante' else 'sobrante' end, abs(dif) using errcode = '22023'; end if;
  r := r || jsonb_build_object('devoluciones', dev, 'salidas', ssal, 'esperado', esperado, 'contado', v_cont, 'diferencia', dif, 'voucher', vou, 'transferencias_confirmadas', trf,
    'abiertas', (select count(*) from res.cuentas where empresa_id = t.empresa_id and estado <> 'cerrada'));
  update res.turnos set cerrado_en = now(), contado = v_cont, resumen = r,
    cierre = jsonb_build_object('conteo', cnt, 'salidas', sal, 'voucher', vou, 'transferencias', trf, 'nota', nota, 'cerrado_por_nombre', left(coalesce(p_cierre ->> 'cerrado_por_nombre', ''), 60))
    where id = p_turno;
  if not found then raise exception 'MESA_SIN_PERMISO: cerrar el turno requiere operar la caja' using errcode = '42501'; end if;
  return r || jsonb_build_object('cierre', (select cierre from res.turnos where id = p_turno), 'abierto_en', t.abierto_en, 'cerrado_en', now(), 'abierto_por_nombre', t.abierto_por_nombre);
end $$;

-- ---------- 5. historial y tablero (una consulta por periodo) ----------
create or replace function res.historial(p_empresa uuid, p_desde timestamptz, p_hasta timestamptz) returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if not (res.puede(p_empresa, 'reportes.ver') or res.puede(p_empresa, 'caja.cobrar')) then raise exception 'MESA_SIN_PERMISO: requiere ver reportes' using errcode = '42501'; end if;
  if p_hasta <= p_desde or p_hasta - p_desde > interval '400 days' then raise exception 'MESA_DATOS: el periodo va de 1 día a 400 días' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'recibo', p.recibo, 'fecha', p.creado_en, 'cuenta', c.etiqueta, 'mesero', c.mesero_nombre, 'cajero', p.creado_por_nombre,
      'nit', p.nit, 'nombre', p.nombre, 'metodo', p.metodo, 'consumo', p.consumo, 'propina', p.propina, 'total', p.total, 'serie', p.fel_serie, 'numero', p.fel_numero,
      'anulado', p.anulado_en is not null, 'anulado_motivo', p.anulado_motivo, 'anulado_en', p.anulado_en,
      'fel', (select jsonb_build_object('estado', d.estado_fiscal, 'serie', d.serie, 'numero', d.numero) from res.fel_documentos d where d.pago_id = p.id and d.estado_fiscal <> 'ninguno' order by (d.estado_fiscal = 'anulado'), d.creado_en desc limit 1),
      'anuladas', coalesce((select jsonb_agg(d.serie || '-' || d.numero order by d.creado_en) from res.fel_documentos d where d.pago_id = p.id and d.estado_fiscal = 'anulado'), '[]'::jsonb),
      'wa', (select count(*) from res.fel_envios e join res.fel_documentos d on d.id = e.documento_id where d.pago_id = p.id and e.estado = 'aceptado')) order by p.creado_en desc)
    from (select * from res.pagos where empresa_id = p_empresa and creado_en >= p_desde and creado_en < p_hasta order by creado_en desc limit 5000) p left join res.cuentas c on c.id = p.cuenta_id), '[]'::jsonb);
end $$;

create or replace function res.tablero(p_empresa uuid, p_desde timestamptz, p_hasta timestamptz, p_agrupar text) returns jsonb language plpgsql stable set search_path = '' as $$
declare largo interval := p_hasta - p_desde; tz text := 'America/Guatemala';
begin
  if not res.puede(p_empresa, 'reportes.ver') then raise exception 'MESA_SIN_PERMISO: el dashboard requiere ver reportes' using errcode = '42501'; end if;
  if p_hasta <= p_desde or largo > interval '400 days' then raise exception 'MESA_DATOS: el periodo va de 1 día a 400 días' using errcode = '22023'; end if;
  if p_agrupar not in ('hora', 'dia', 'semana', 'mes') then raise exception 'MESA_DATOS: agrupación no válida' using errcode = '22023'; end if;
  return (with v as (select p.*, c.mesero_nombre from res.pagos p left join res.cuentas c on c.id = p.cuenta_id where p.empresa_id = p_empresa and p.anulado_en is null and p.creado_en >= p_desde - largo and p.creado_en < p_hasta),
    a as (select * from v where creado_en >= p_desde), b as (select * from v where creado_en < p_desde),
    k as (select 'consumo' as x, (select coalesce(sum(consumo), 0) from a) as act, (select coalesce(sum(consumo), 0) from b) as ant
      union all select 'cobros', (select count(*) from a), (select count(*) from b)
      union all select 'propinas', (select coalesce(sum(propina), 0) from a), (select coalesce(sum(propina), 0) from b)
      union all select 'facturas', (select count(*) from a where fel_serie is not null), (select count(*) from b where fel_serie is not null)
      union all select 'facturado', (select coalesce(sum(consumo), 0) from a where fel_serie is not null), (select coalesce(sum(consumo), 0) from b where fel_serie is not null)
      union all select 'recibos', (select count(*) from a where fel_serie is null), (select count(*) from b where fel_serie is null)
      union all select 'con_recibo', (select coalesce(sum(consumo), 0) from a where fel_serie is null), (select coalesce(sum(consumo), 0) from b where fel_serie is null))
    select jsonb_build_object(
      'actual', (select jsonb_object_agg(x, act) from k), 'anterior', (select jsonb_object_agg(x, ant) from k),
      'hay_anterior', exists (select 1 from res.pagos where empresa_id = p_empresa and creado_en < p_desde),
      'serie', coalesce((select jsonb_agg(jsonb_build_object('k', g, 'v', s) order by g) from (select case p_agrupar when 'hora' then lpad(extract(hour from creado_en at time zone tz)::int::text, 2, '0')
          when 'dia' then to_char(creado_en at time zone tz, 'YYYY-MM-DD') when 'semana' then to_char(date_trunc('week', creado_en at time zone tz), 'YYYY-MM-DD') else to_char(creado_en at time zone tz, 'YYYY-MM') end as g, sum(consumo) as s from a group by 1) q), '[]'::jsonb),
      'metodos', coalesce((select jsonb_agg(jsonb_build_object('n', metodo, 'v', s, 'c', c) order by s desc) from (select metodo, sum(consumo) s, count(*) c from a group by 1) q), '[]'::jsonb),
      'meseros', coalesce((select jsonb_agg(jsonb_build_object('n', n, 'v', s, 'c', c) order by s desc) from (select coalesce(nullif(mesero_nombre, ''), 'Sin nombre') n, sum(consumo) s, count(*) c from a group by 1) q), '[]'::jsonb),
      'platos', coalesce((select jsonb_agg(jsonb_build_object('n', nombre, 'c', c, 'v', s) order by s desc) from (select l.nombre, sum(l.cantidad) c, sum(l.cantidad * l.precio) s from res.lineas l join a on a.id = l.pago_id where l.estado <> 'anulado' group by 1 order by 3 desc limit 8) q), '[]'::jsonb),
      'devoluciones', (select jsonb_build_object('n', count(*), 'total', coalesce(sum(total), 0)) from res.pagos where empresa_id = p_empresa and anulado_en >= p_desde and anulado_en < p_hasta)));
end $$;

-- ---------- permisos ----------
grant update (anulado_motivo) on res.pagos to authenticated;
grant update (cierre) on res.turnos to authenticated;
revoke all on function res.anular_cobro(bigint, text), res.turno_cierre(bigint, jsonb), res.historial(uuid, timestamptz, timestamptz), res.tablero(uuid, timestamptz, timestamptz, text) from public, anon;
grant execute on function res.anular_cobro(bigint, text), res.turno_cierre(bigint, jsonb), res.historial(uuid, timestamptz, timestamptz), res.tablero(uuid, timestamptz, timestamptz, text) to authenticated;
revoke all on function res.fel_guardia_anulacion(), res.fel_marcar_pendiente() from public, anon, authenticated;
revoke all on function res.validar_pago(), res.validar_pago_fel() from public, anon, authenticated;

do $v$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'res' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de res sin RLS', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'res' and (p.prosecdef or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de res DEFINER o ejecutables por anon', n; end if;
  select count(*) into n from res.pagos where recibo is null;
  if n > 0 then raise exception 'DESHECHO: % cobros sin número de recibo', n; end if;
end $v$;
select jsonb_build_object('paso', 'restaurante_r08', 'cobros_con_recibo', (select count(*) from res.pagos where recibo is not null),
  'restaurantes', (select count(distinct empresa_id) from res.pagos), 'facturas_vigentes', (select count(*) from res.fel_documentos where estado_fiscal = 'certificado'),
  'tabla_anulaciones', to_regclass('res.fel_anulaciones') is not null)::text as restaurante_r08;
commit;
