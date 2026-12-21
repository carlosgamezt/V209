-- NEXA POS · P04 (21-dic-2026, auditoría aprobada por Carlos): factura FEL de PRUEBAS (Digifact TEST) integrada en el cobro, consulta de NIT/DPI y envío por WhatsApp,
-- igual que NEXA Pisos PI01 y Restaurantes: la función «pos-fel» usa el MOTOR DE FEL (copia en hotel-fel/_fel) con sus garantías (preparar, huella del emisor, un solo envío, conciliar si es incierto).
--   · pos.fel_documentos / fel_operaciones / fel_artefactos / fel_bitacora / fel_envios: solo los escribe la función; authenticated solo LEE documentos y envíos de sus empresas.
--   · pos.fel_habilitadas: empresas que pueden usar Digifact TEST (toda empresa con POS activo; solo PRUEBAS, nunca producción).
--   · pos.fel_contexto(venta): SECURITY INVOKER; qué se factura y quién puede lo decide la sesión de quien llama (RLS + core_rls.puede).
--   · pos.fel_marcar(venta, serie, número): solo la función del servidor la ejecuta.
-- Aditiva e idempotente. No toca Planes de Acción, Hotel, Restaurantes, Pisos ni NEXA FEL.
begin;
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
commit;
