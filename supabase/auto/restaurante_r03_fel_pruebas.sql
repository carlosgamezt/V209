-- NEXA Restaurantes R03 (10-dic-2026, pedido de Carlos para la demostración): factura de PRUEBAS (Digifact TEST) de un cobro de la caja, consulta de NIT y envío por WhatsApp.
-- Mismo diseño que Hotel H09: la función «restaurante-fel» usa el MOTOR DE FEL (copia en hotel-fel/_fel) con sus garantías (preparar, huella del emisor, un solo envío, conciliar si es incierto).
--   · res.fel_documentos / fel_operaciones / fel_artefactos / fel_bitacora / fel_envios: solo los escribe la función; authenticated solo LEE documentos y envíos de sus empresas (caja).
--   · res.fel_habilitadas: empresas que pueden usar las credenciales de Digifact TEST (sin acceso para authenticated; la lista la pone este archivo). Hoy: Los Fratelli.
--   · res.fel_contexto(pago): SECURITY INVOKER; qué se factura y quién puede lo decide la sesión de quien llama (RLS + res.puede).
-- Aditiva e idempotente. No toca Planes de Acción, Hotel ni NEXA FEL.
begin;
do $g$ begin
  if to_regclass('res.pagos') is null or to_regprocedure('res.pago_fel(bigint, text, text)') is null then raise exception 'Detenido: R03 requiere NEXA Restaurantes R00'; end if;
end $g$;

create table if not exists res.fel_habilitadas (empresa_id uuid primary key, nota text, creado_en timestamptz not null default now());

create table if not exists res.fel_documentos (
  id uuid primary key default gen_random_uuid(), empresa_id uuid not null, pago_id bigint not null references res.pagos (id),
  receptor jsonb not null check (jsonb_typeof(receptor) = 'object' and receptor ->> 'tipoId' in ('NIT', 'CUI', 'CF')),
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array' and jsonb_array_length(lineas) between 1 and 200),
  total numeric(12,2) not null check (total > 0),
  estado_fiscal text not null default 'ninguno' check (estado_fiscal in ('ninguno', 'certificado')),
  autorizacion text, serie text, numero text, fecha_certificacion text,
  ambiente text not null default 'test' check (ambiente = 'test'),
  creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, id), unique (pago_id),
  check (estado_fiscal = 'ninguno' or (autorizacion is not null and serie is not null and numero is not null))
);
create table if not exists res.fel_operaciones (
  id uuid primary key, empresa_id uuid not null, documento_id uuid not null, referencia uuid not null unique,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'), huella_emisor text not null, fecha_emision text not null, establecimiento integer not null, total text not null,
  estado text not null check (estado in ('preparada', 'enviando', 'certificada', 'rechazada', 'desconocida', 'no_enviada')),
  creada_ms bigint not null, actualizada_ms bigint not null, actor_id uuid not null,
  intento_del_documento integer not null default 0, intentos_conciliacion integer not null default 0, renovaciones integer not null default 0 check (renovaciones between 0 and 3),
  resultado jsonb, proveedor text not null default 'digifact' check (proveedor = 'digifact'), ambiente text not null default 'test' check (ambiente = 'test'),
  creado_en timestamptz not null default now(),
  foreign key (empresa_id, documento_id) references res.fel_documentos (empresa_id, id)
);
create unique index if not exists fel_op_una_que_bloquea_uq on res.fel_operaciones (documento_id) where estado in ('enviando', 'certificada', 'desconocida');
create unique index if not exists fel_op_autorizacion_uq on res.fel_operaciones (empresa_id, (resultado ->> 'autorizacion')) where estado = 'certificada';
create index if not exists fel_op_documento_idx on res.fel_operaciones (empresa_id, documento_id);
create table if not exists res.fel_artefactos (
  id bigint generated always as identity primary key, empresa_id uuid not null, documento_id uuid not null, operacion_id uuid not null references res.fel_operaciones (id),
  tipo text not null check (tipo in ('xml', 'pdf')), nombre text not null, mime text not null check (mime in ('application/xml', 'application/pdf')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'), tamano integer not null check (tamano between 1 and 5242880), contenido bytea not null,
  creado_en timestamptz not null default now(), unique (operacion_id, tipo)
);
create table if not exists res.fel_bitacora (
  id bigint generated always as identity primary key, empresa_id uuid not null, actor_id uuid, evento text not null check (length(evento) <= 80),
  detalle jsonb not null default '{}'::jsonb, creado_en timestamptz not null default now()
);
create index if not exists fel_bitacora_empresa_idx on res.fel_bitacora (empresa_id, creado_en desc);
-- envíos por WhatsApp: el teléfono se guarda completo solo para poder reintentar; la pantalla muestra los últimos 4 dígitos
create table if not exists res.fel_envios (
  id bigint generated always as identity primary key, empresa_id uuid not null, documento_id uuid not null references res.fel_documentos (id),
  canal text not null default 'whatsapp' check (canal = 'whatsapp'), telefono text not null check (telefono ~ '^[1-9][0-9]{7,14}$'),
  estado text not null check (estado in ('aceptado', 'rechazado', 'fallido')), codigo text, mensaje_id text, actor_id uuid, creado_en timestamptz not null default now()
);
create index if not exists fel_envios_doc_idx on res.fel_envios (documento_id, creado_en desc);

create or replace function res.fel_guardia_operacion() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'MESA_FEL: las operaciones fiscales no se borran' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.documento_id, new.referencia, new.hash, new.huella_emisor, new.fecha_emision, new.establecimiento, new.total, new.creada_ms, new.actor_id, new.intento_del_documento, new.proveedor, new.ambiente)
     is distinct from (old.id, old.empresa_id, old.documento_id, old.referencia, old.hash, old.huella_emisor, old.fecha_emision, old.establecimiento, old.total, old.creada_ms, old.actor_id, old.intento_del_documento, old.proveedor, old.ambiente) then
    raise exception 'MESA_FEL: los datos de una operación preparada no cambian' using errcode = '42501';
  end if;
  if old.estado in ('certificada', 'rechazada', 'no_enviada') then raise exception 'MESA_FEL: la operación «%» ya está cerrada', old.estado using errcode = '42501'; end if;
  if not ((old.estado = 'preparada' and new.estado in ('preparada', 'enviando', 'no_enviada'))
       or (old.estado = 'enviando' and new.estado in ('certificada', 'rechazada', 'desconocida', 'no_enviada'))
       or (old.estado = 'desconocida' and new.estado in ('desconocida', 'certificada'))) then
    raise exception 'MESA_FEL: transición no válida % → %', old.estado, new.estado using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists fel_guardia_operacion on res.fel_operaciones;
create trigger fel_guardia_operacion before update or delete on res.fel_operaciones for each row execute function res.fel_guardia_operacion();
create or replace function res.fel_guardia_documento() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'MESA_FEL: los documentos fiscales no se borran' using errcode = '42501'; end if;
  if old.estado_fiscal = 'certificado' then raise exception 'MESA_FEL: un documento certificado no cambia' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.pago_id, new.ambiente) is distinct from (old.id, old.empresa_id, old.pago_id, old.ambiente) then raise exception 'MESA_FEL: el documento no cambia de cobro' using errcode = '42501'; end if;
  if (new.receptor, new.lineas, new.total) is distinct from (old.receptor, old.lineas, old.total)
     and exists (select 1 from res.fel_operaciones o where o.documento_id = old.id and o.estado in ('enviando', 'certificada', 'desconocida')) then
    raise exception 'MESA_FEL: el documento ya se envió a Digifact; no se modifica' using errcode = '42501';
  end if;
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists fel_guardia_documento on res.fel_documentos;
create trigger fel_guardia_documento before update or delete on res.fel_documentos for each row execute function res.fel_guardia_documento();
create or replace function res.fel_solo_insercion() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'MESA_FEL: % es de solo inserción', tg_table_name using errcode = '42501'; end $$;
drop trigger if exists fel_artefactos_solo_insercion on res.fel_artefactos;
create trigger fel_artefactos_solo_insercion before update or delete on res.fel_artefactos for each row execute function res.fel_solo_insercion();
drop trigger if exists fel_bitacora_solo_insercion on res.fel_bitacora;
create trigger fel_bitacora_solo_insercion before update or delete on res.fel_bitacora for each row execute function res.fel_solo_insercion();
drop trigger if exists fel_envios_solo_insercion on res.fel_envios;
create trigger fel_envios_solo_insercion before update or delete on res.fel_envios for each row execute function res.fel_solo_insercion();

alter table res.fel_habilitadas enable row level security; alter table res.fel_documentos enable row level security; alter table res.fel_operaciones enable row level security;
alter table res.fel_artefactos enable row level security; alter table res.fel_bitacora enable row level security; alter table res.fel_envios enable row level security;
revoke all on res.fel_habilitadas, res.fel_documentos, res.fel_operaciones, res.fel_artefactos, res.fel_bitacora, res.fel_envios from public, anon, authenticated;
grant select (id, empresa_id, pago_id, receptor, total, estado_fiscal, autorizacion, serie, numero, fecha_certificacion, ambiente, creado_en) on res.fel_documentos to authenticated;
grant select (id, empresa_id, documento_id, estado, codigo, creado_en) on res.fel_envios to authenticated;
drop policy if exists fel_doc_sel on res.fel_documentos; drop policy if exists fel_env_sel on res.fel_envios;
create policy fel_doc_sel on res.fel_documentos for select to authenticated using (empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[]));
create policy fel_env_sel on res.fel_envios for select to authenticated using (empresa_id = any ((select res.emp('caja.cobrar'))::uuid[]) or empresa_id = any ((select res.emp('reportes.ver'))::uuid[]));

-- lo que se factura: el cobro tal como lo ve quien llama (RLS), en líneas listas para el motor de FEL (comida y bebida = Bien; propina = Servicio, solo si el restaurante la incluye)
create or replace function res.fel_contexto(p_pago bigint) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare p record; v_lin jsonb; v_suma numeric; v_cfg jsonb; v_prop boolean; v_etq text; v_emp text;
begin
  select id, empresa_id, cuenta_id, consumo, propina, nit, nombre, fel_serie into p from res.pagos where id = p_pago;
  if p.id is null then raise exception 'MESA_NO_EXISTE: cobro no encontrado' using errcode = 'P0002'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('tipo', 'Bien', 'descripcion', left(nombre, 120), 'cantidad', cant::text, 'precioUnitario', (precio::numeric(12,2))::text, 'descuento', '0') order by nombre), '[]'::jsonb), coalesce(sum(precio * cant), 0)
    into v_lin, v_suma from (select nombre, precio, sum(cantidad) as cant from res.lineas where pago_id = p.id and estado <> 'anulado' group by nombre, precio) l;
  if jsonb_array_length(v_lin) = 0 or abs(v_suma - p.consumo) > 0.005 then
    v_lin := jsonb_build_array(jsonb_build_object('tipo', 'Bien', 'descripcion', 'Consumo de alimentos y bebidas', 'cantidad', '1', 'precioUnitario', (p.consumo::numeric(12,2))::text, 'descuento', '0'));
  end if;
  select datos into v_cfg from res.config where empresa_id = p.empresa_id;
  v_prop := coalesce((v_cfg ->> 'propina_fel')::boolean, false) and p.propina > 0;
  if v_prop then v_lin := v_lin || jsonb_build_array(jsonb_build_object('tipo', 'Servicio', 'descripcion', 'Propina', 'cantidad', '1', 'precioUnitario', (p.propina::numeric(12,2))::text, 'descuento', '0')); end if;
  select etiqueta into v_etq from res.cuentas where id = p.cuenta_id;
  return jsonb_build_object('empresa_id', p.empresa_id, 'pago_id', p.id, 'actor', auth.uid(), 'etiqueta', coalesce(v_etq, 'Cuenta'),
    'puede_certificar', res.puede(p.empresa_id, 'caja.cobrar'), 'puede_ver', res.puede(p.empresa_id, 'caja.cobrar') or res.puede(p.empresa_id, 'reportes.ver'),
    'consumo', p.consumo, 'propina', p.propina, 'total', p.consumo + case when v_prop then p.propina else 0 end, 'nit', p.nit, 'nombre', p.nombre, 'lineas', v_lin);
end $$;
-- para consultar un NIT antes de cobrar: solo dice si quien llama cobra en esa empresa
create or replace function res.fel_contexto_empresa(p_empresa uuid) returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('empresa_id', p_empresa, 'actor', auth.uid(), 'puede_certificar', res.puede(p_empresa, 'caja.cobrar'), 'puede_ver', res.puede(p_empresa, 'caja.cobrar')) $$;
revoke all on function res.fel_contexto(bigint), res.fel_contexto_empresa(uuid) from public, anon;
grant execute on function res.fel_contexto(bigint), res.fel_contexto_empresa(uuid) to authenticated;
revoke all on function res.fel_guardia_operacion(), res.fel_guardia_documento(), res.fel_solo_insercion() from public, anon, authenticated;

-- Los Fratelli (demostración de Carlos): única empresa con la factura de pruebas
insert into res.fel_habilitadas (empresa_id, nota)
select em.id, 'Demostración 10-dic-2026' from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo'
 where em.nombre_comercial = 'Los Fratelli' and (select count(*) from core.empresas x join core.empresa_modulos y on y.empresa_id = x.id and y.modulo = 'restaurante' and y.estado = 'activo' where x.nombre_comercial = 'Los Fratelli') = 1
on conflict (empresa_id) do nothing;

do $v$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'res' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de res sin RLS', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'res' and (p.prosecdef or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de res DEFINER o ejecutables por anon', n; end if;
  select count(*) into n from information_schema.role_table_grants where table_schema = 'res' and table_name in ('fel_habilitadas', 'fel_artefactos', 'fel_bitacora', 'fel_operaciones') and grantee in ('authenticated', 'anon', 'PUBLIC');
  if n > 0 then raise exception 'DESHECHO: authenticated o anon con acceso a tablas internas de la factura'; end if;
end $v$;
select jsonb_build_object('paso', 'restaurante_r03_fel_pruebas', 'tablas_fel', (select count(*) from pg_tables where schemaname = 'res' and tablename like 'fel\_%'),
  'empresas_habilitadas', (select count(*) from res.fel_habilitadas)) as restaurante_r03;
commit;
