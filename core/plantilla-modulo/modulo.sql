-- PLANTILLA de módulo LOCAL de NEXA (mismo proyecto Supabase que CORE). Sustituir __MOD__ (código del módulo, p. ej. hotel) y __ESQ__ (esquema propio, p. ej. hot).
-- Reglas: esquema propio; empresa_id en TODA tabla; RLS con core_rls (nada de usuarios/empresas propios); funciones SECURITY INVOKER salvo justificación; aprovisionamiento idempotente; migración aditiva y reversible.
begin;
create schema if not exists __ESQ__;
revoke all on schema __ESQ__ from public, anon; grant usage on schema __ESQ__ to authenticated;

-- Configuración por empresa (la crea __ESQ__.provisionar_empresa al activar el módulo)
create table if not exists __ESQ__.config (empresa_id uuid primary key, datos jsonb not null default '{}'::jsonb, creado_en timestamptz not null default now());
alter table __ESQ__.config enable row level security;
drop policy if exists config_sel on __ESQ__.config;
create policy config_sel on __ESQ__.config for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('__MOD__', 'registros.ver'))::uuid[]));

-- Ejemplo de tabla de negocio: empresa_id obligatorio, índice por empresa, políticas por permiso. Copiarla y adaptarla.
create table if not exists __ESQ__.registros (
  id bigint generated always as identity primary key, empresa_id uuid not null, nombre text not null check (length(btrim(nombre)) > 0),
  creado_por uuid default auth.uid(), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now()
);
create index if not exists registros_empresa_idx on __ESQ__.registros (empresa_id, actualizado_en desc);   -- sincronización incremental por updated_at
alter table __ESQ__.registros enable row level security;
drop policy if exists registros_sel on __ESQ__.registros; drop policy if exists registros_ins on __ESQ__.registros; drop policy if exists registros_upd on __ESQ__.registros;
create policy registros_sel on __ESQ__.registros for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('__MOD__', 'registros.ver'))::uuid[]));
create policy registros_ins on __ESQ__.registros for insert to authenticated with check (core_rls.puede(empresa_id, '__MOD__', 'registros.gestionar'));
create policy registros_upd on __ESQ__.registros for update to authenticated using (empresa_id = any ((select core_rls.empresas_con('__MOD__', 'registros.gestionar'))::uuid[])) with check (core_rls.puede(empresa_id, '__MOD__', 'registros.gestionar'));
revoke all on all tables in schema __ESQ__ from public, anon, authenticated;
grant select on __ESQ__.config to authenticated; grant select, insert, update (nombre, actualizado_en) on __ESQ__.registros to authenticated;

-- Aprovisionamiento: lo llama CORE al activar el módulo para una empresa. DEBE ser idempotente y no tocar datos existentes.
create or replace function __ESQ__.provisionar_empresa(p_empresa uuid) returns void language sql as $$
  insert into __ESQ__.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing
$$;
revoke all on function __ESQ__.provisionar_empresa(uuid) from public, anon, authenticated;
commit;
