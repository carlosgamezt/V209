-- FEL STG S01 (18-dic-2026, pedido de Carlos: «habilita el envío por la API de Meta, el envío de factura por WhatsApp en FEL STG»; eligió «Certificar en pruebas + WhatsApp»):
-- factura de PRUEBAS (Digifact TEST) desde la demostración FEL STG (nexa/fel-stg.html) y envío del PDF por WhatsApp. Mismo diseño y garantías que Pisos PI01
-- (motor de FEL de hotel-fel/_fel: preparar, huella del emisor, un solo envío, conciliar si es incierto), con sus PROPIAS tablas en el esquema «felstg» (nada se escribe en Pisos).
--   · Solo la función «stg-fel» (rol del servidor) lee y escribe estas tablas: el esquema no se expone y authenticated/anon no tienen ningún permiso.
--   · Quién puede: lo decide la función con la sesión de quien llama, por pis.fel_contexto_empresa (cobra en una empresa con Pisos y factura de pruebas habilitada).
--   · ref: clave que genera el teléfono por documento, para no certificar dos veces lo mismo.
-- Aditiva e idempotente. No toca Planes de Acción, Hotel, Restaurantes, Pisos ni NEXA FEL.
begin;
set local lock_timeout = '5s';
create schema if not exists felstg;
revoke all on schema felstg from public, anon, authenticated;

create table if not exists felstg.fel_documentos (
  id uuid primary key default gen_random_uuid(), empresa_id uuid not null, ref text not null check (ref ~ '^[A-Za-z0-9_-]{8,64}$'),
  receptor jsonb not null check (jsonb_typeof(receptor) = 'object' and receptor ->> 'tipoId' in ('NIT', 'CUI', 'CF')),
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array' and jsonb_array_length(lineas) between 1 and 100),
  total numeric(12,2) not null check (total > 0),
  estado_fiscal text not null default 'ninguno' check (estado_fiscal in ('ninguno', 'certificado')),
  autorizacion text, serie text, numero text, fecha_certificacion text,
  ambiente text not null default 'test' check (ambiente = 'test'),
  creado_por uuid, creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now(),
  unique (empresa_id, id), unique (empresa_id, ref),
  check (estado_fiscal = 'ninguno' or (autorizacion is not null and serie is not null and numero is not null))
);
create table if not exists felstg.fel_operaciones (
  id uuid primary key, empresa_id uuid not null, documento_id uuid not null, referencia uuid not null unique,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'), huella_emisor text not null, fecha_emision text not null, establecimiento integer not null, total text not null,
  estado text not null check (estado in ('preparada', 'enviando', 'certificada', 'rechazada', 'desconocida', 'no_enviada')),
  creada_ms bigint not null, actualizada_ms bigint not null, actor_id uuid not null,
  intento_del_documento integer not null default 0, intentos_conciliacion integer not null default 0, renovaciones integer not null default 0 check (renovaciones between 0 and 3),
  resultado jsonb, proveedor text not null default 'digifact' check (proveedor = 'digifact'), ambiente text not null default 'test' check (ambiente = 'test'),
  creado_en timestamptz not null default now(),
  foreign key (empresa_id, documento_id) references felstg.fel_documentos (empresa_id, id)
);
create unique index if not exists fel_op_una_que_bloquea_uq on felstg.fel_operaciones (documento_id) where estado in ('enviando', 'certificada', 'desconocida');
create unique index if not exists fel_op_autorizacion_uq on felstg.fel_operaciones (empresa_id, (resultado ->> 'autorizacion')) where estado = 'certificada';
create index if not exists fel_op_documento_idx on felstg.fel_operaciones (empresa_id, documento_id);
create table if not exists felstg.fel_artefactos (
  id bigint generated always as identity primary key, empresa_id uuid not null, documento_id uuid not null, operacion_id uuid not null references felstg.fel_operaciones (id),
  tipo text not null check (tipo in ('xml', 'pdf')), nombre text not null, mime text not null check (mime in ('application/xml', 'application/pdf')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'), tamano integer not null check (tamano between 1 and 5242880), contenido bytea not null,
  creado_en timestamptz not null default now(), unique (operacion_id, tipo)
);
create table if not exists felstg.fel_bitacora (
  id bigint generated always as identity primary key, empresa_id uuid not null, actor_id uuid, evento text not null check (length(evento) <= 80),
  detalle jsonb not null default '{}'::jsonb, creado_en timestamptz not null default now()
);
create index if not exists fel_bitacora_empresa_idx on felstg.fel_bitacora (empresa_id, creado_en desc);
-- envíos por WhatsApp: el teléfono se guarda completo solo para poder reintentar; la pantalla muestra los últimos 4 dígitos
create table if not exists felstg.fel_envios (
  id bigint generated always as identity primary key, empresa_id uuid not null, documento_id uuid not null references felstg.fel_documentos (id),
  canal text not null default 'whatsapp' check (canal = 'whatsapp'), telefono text not null check (telefono ~ '^[1-9][0-9]{7,14}$'),
  estado text not null check (estado in ('aceptado', 'rechazado', 'fallido')), codigo text, mensaje_id text, actor_id uuid, creado_en timestamptz not null default now()
);
create index if not exists fel_envios_doc_idx on felstg.fel_envios (documento_id, creado_en desc);

create or replace function felstg.fel_guardia_operacion() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'FELSTG: las operaciones fiscales no se borran' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.documento_id, new.referencia, new.hash, new.huella_emisor, new.fecha_emision, new.establecimiento, new.total, new.creada_ms, new.actor_id, new.intento_del_documento, new.proveedor, new.ambiente)
     is distinct from (old.id, old.empresa_id, old.documento_id, old.referencia, old.hash, old.huella_emisor, old.fecha_emision, old.establecimiento, old.total, old.creada_ms, old.actor_id, old.intento_del_documento, old.proveedor, old.ambiente) then
    raise exception 'FELSTG: los datos de una operación preparada no cambian' using errcode = '42501';
  end if;
  if old.estado in ('certificada', 'rechazada', 'no_enviada') then raise exception 'FELSTG: la operación «%» ya está cerrada', old.estado using errcode = '42501'; end if;
  if not ((old.estado = 'preparada' and new.estado in ('preparada', 'enviando', 'no_enviada'))
       or (old.estado = 'enviando' and new.estado in ('certificada', 'rechazada', 'desconocida', 'no_enviada'))
       or (old.estado = 'desconocida' and new.estado in ('desconocida', 'certificada'))) then
    raise exception 'FELSTG: transición no válida % → %', old.estado, new.estado using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists fel_guardia_operacion on felstg.fel_operaciones;
create trigger fel_guardia_operacion before update or delete on felstg.fel_operaciones for each row execute function felstg.fel_guardia_operacion();
create or replace function felstg.fel_guardia_documento() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'FELSTG: los documentos fiscales no se borran' using errcode = '42501'; end if;
  if old.estado_fiscal = 'certificado' then raise exception 'FELSTG: un documento certificado no cambia' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.ref, new.ambiente) is distinct from (old.id, old.empresa_id, old.ref, old.ambiente) then raise exception 'FELSTG: el documento no cambia de referencia' using errcode = '42501'; end if;
  if (new.receptor, new.lineas, new.total) is distinct from (old.receptor, old.lineas, old.total)
     and exists (select 1 from felstg.fel_operaciones o where o.documento_id = old.id and o.estado in ('enviando', 'certificada', 'desconocida')) then
    raise exception 'FELSTG: el documento ya se envió a Digifact; no se modifica' using errcode = '42501';
  end if;
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists fel_guardia_documento on felstg.fel_documentos;
create trigger fel_guardia_documento before update or delete on felstg.fel_documentos for each row execute function felstg.fel_guardia_documento();
create or replace function felstg.fel_solo_insercion() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'FELSTG: % es de solo inserción', tg_table_name using errcode = '42501'; end $$;
drop trigger if exists fel_artefactos_solo_insercion on felstg.fel_artefactos;
create trigger fel_artefactos_solo_insercion before update or delete on felstg.fel_artefactos for each row execute function felstg.fel_solo_insercion();
drop trigger if exists fel_bitacora_solo_insercion on felstg.fel_bitacora;
create trigger fel_bitacora_solo_insercion before update or delete on felstg.fel_bitacora for each row execute function felstg.fel_solo_insercion();
drop trigger if exists fel_envios_solo_insercion on felstg.fel_envios;
create trigger fel_envios_solo_insercion before update or delete on felstg.fel_envios for each row execute function felstg.fel_solo_insercion();


alter table felstg.fel_documentos enable row level security; alter table felstg.fel_operaciones enable row level security;
alter table felstg.fel_artefactos enable row level security; alter table felstg.fel_bitacora enable row level security; alter table felstg.fel_envios enable row level security;
revoke all on felstg.fel_documentos, felstg.fel_operaciones, felstg.fel_artefactos, felstg.fel_bitacora, felstg.fel_envios from public, anon, authenticated;
revoke all on function felstg.fel_guardia_operacion(), felstg.fel_guardia_documento(), felstg.fel_solo_insercion() from public, anon, authenticated;

do $v$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'felstg' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de felstg sin RLS', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'felstg' and (p.prosecdef or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de felstg DEFINER o ejecutables desde el cliente', n; end if;
  select count(*) into n from information_schema.role_table_grants where table_schema = 'felstg' and grantee in ('authenticated', 'anon', 'PUBLIC');
  if n > 0 then raise exception 'DESHECHO: el cliente tiene acceso a tablas de felstg'; end if;
  if has_schema_privilege('authenticated', 'felstg', 'usage') then raise exception 'DESHECHO: authenticated puede usar el esquema felstg'; end if;
end $v$;
select jsonb_build_object('paso', 'felstg_s01_fel_pruebas', 'tablas_fel', (select count(*) from pg_tables where schemaname = 'felstg')) as felstg_s01;
commit;
