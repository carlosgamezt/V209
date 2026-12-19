-- NEXA · W01 · Monitor de WhatsApp (19-dic-2026, pedido de Carlos: «crear una plantilla nueva y poder identificar qué pasa… monitorearlo nosotros mismos», porque Meta tarda ~1 min en enviar).
-- Guarda, SIN datos de clientes, los tiempos de cada mensaje de WhatsApp de Nexa: cuándo lo pedimos, cuánto tardó Meta en aceptar, y cuándo Meta lo marcó enviado / entregado / leído
-- (con la categoría de cobro que Meta le asignó: utilidad, marketing, servicio). Y los avisos de Meta sobre plantillas (aprobada, rechazada, cambio de categoría, calidad).
--   · wamon.envios: los envíos de PRUEBA que hace el monitor (plantilla, con o sin PDF, milisegundos de cada llamada, últimos 4 dígitos del teléfono).
--   · wamon.estados: lo que Meta avisa por el webhook para CUALQUIER mensaje del número (también las facturas reales de Hotel, Restaurantes, Pisos y FEL STG; se cruzan por el id del mensaje).
--   · wamon.plantillas_eventos: avisos de Meta sobre plantillas (revisión, categoría, calidad).
--   · RLS activa SIN políticas y sin permisos para anon ni authenticated: solo escriben/leen las funciones wa-monitor y wa-webhook (conexión del servidor).
--   · api.wa_monitor_permitido(): la función wa-monitor la llama con la sesión de quien entra; solo el creador (administrador de plataforma activo) pasa.
-- Aditiva e idempotente; no toca tablas, datos ni políticas existentes, ni NEXA FEL. Reversión: drop schema wamon cascade; drop function api.wa_monitor_permitido(); (solo borra este monitor).
begin;
set local lock_timeout = '5s';
do $g$ begin
  if to_regclass('core.plataforma_admins') is null then raise exception 'Detenido: falta CORE'; end if;
end $g$;
create schema if not exists wamon;
revoke all on schema wamon from public, anon, authenticated;

create table if not exists wamon.envios (
  id bigint generated always as identity primary key,
  mensaje_id text not null unique check (length(mensaje_id) between 1 and 200),
  plantilla text not null check (plantilla ~ '^[a-z0-9_]+$' and length(plantilla) <= 512),
  con_pdf boolean not null,
  pdf_kb integer check (pdf_kb is null or pdf_kb between 0 and 100000),
  telefono_fin text check (telefono_fin is null or telefono_fin ~ '^[0-9]{4}$'),
  ms_pdf integer check (ms_pdf is null or ms_pdf between 0 and 600000),
  ms_mensaje integer check (ms_mensaje is null or ms_mensaje between 0 and 600000),
  estado_envio text check (estado_envio is null or length(estado_envio) <= 60),
  creado_por uuid,
  creado_en timestamptz not null default now()
);
create table if not exists wamon.estados (
  id bigint generated always as identity primary key,
  mensaje_id text not null check (length(mensaje_id) between 1 and 200),
  evento text not null check (evento in ('sent', 'delivered', 'read', 'failed')),
  ocurrido timestamptz not null,
  recibido_en timestamptz not null default now(),
  categoria text check (categoria is null or length(categoria) <= 40),
  cobrable boolean,
  error text check (error is null or length(error) <= 60),
  unique (mensaje_id, evento)
);
create index if not exists wamon_estados_recibido_idx on wamon.estados (recibido_en desc);
create table if not exists wamon.plantillas_eventos (
  id bigint generated always as identity primary key,
  campo text not null check (length(campo) <= 60),
  plantilla text check (plantilla is null or length(plantilla) <= 512),
  evento text check (evento is null or length(evento) <= 60),
  detalle jsonb not null default '{}'::jsonb check (pg_column_size(detalle) <= 4096),
  recibido_en timestamptz not null default now()
);
alter table wamon.envios enable row level security;
alter table wamon.estados enable row level security;
alter table wamon.plantillas_eventos enable row level security;
revoke all on all tables in schema wamon from public, anon, authenticated;

create or replace function api.wa_monitor_permitido() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from core.plataforma_admins a where a.user_id = u and a.activo) then
    raise exception 'WA_MONITOR_SOLO_CREADOR' using errcode = '42501';
  end if;
  return true;
end $$;
revoke all on function api.wa_monitor_permitido() from public, anon;
grant execute on function api.wa_monitor_permitido() to authenticated;

do $c$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a
   where s.nspname = 'wamon' and a.grantee in (0::oid, 'anon'::regrole::oid, 'authenticated'::regrole::oid);
  if n > 0 then raise exception 'Detenido: wamon quedó con permisos para anon/authenticated'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'wamon' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'Detenido: tabla de wamon sin RLS'; end if;
end $c$;
commit;
