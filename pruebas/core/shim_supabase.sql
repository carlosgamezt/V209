-- Simulación local de lo mínimo de Supabase que usa CORE (solo para pruebas).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}'::jsonb);
do $$ begin if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'auth' and t.typname = 'aal_level') then create type auth.aal_level as enum ('aal1', 'aal2', 'aal3'); end if; end $$;
-- Réplica de la estructura REAL de auth.sessions de Supabase (aal es un enum; con columnas adicionales), para detectar incompatibilidades de tipo.
create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz, factor_id uuid, aal auth.aal_level, not_after timestamptz, refreshed_at timestamp, user_agent text, ip inet, tag text);
create or replace function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$; grant execute on function auth.jwt() to anon, authenticated;
-- Estructura mínima de auth.mfa_factors (factores de segundo paso) usada por el panel maestro.
create table if not exists auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, friendly_name text, factor_type text not null default 'totp', status text not null default 'unverified', created_at timestamptz default now());
-- Columnas y tablas de Auth que usan las plantillas de cuentas de prueba (estructura real de Supabase, solo las necesarias) y un sustituto de pgcrypto.
alter table auth.users add column if not exists instance_id uuid, add column if not exists aud varchar(255), add column if not exists role varchar(255), add column if not exists encrypted_password varchar(255), add column if not exists email_confirmed_at timestamptz,
  add column if not exists raw_app_meta_data jsonb, add column if not exists created_at timestamptz, add column if not exists updated_at timestamptz, add column if not exists confirmation_token varchar(255), add column if not exists recovery_token varchar(255),
  add column if not exists email_change_token_new varchar(255), add column if not exists email_change varchar(255);
create table if not exists auth.identities (provider_id text not null, user_id uuid not null references auth.users (id) on delete cascade, identity_data jsonb not null, provider text not null, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, email text generated always as (lower(identity_data ->> 'email')) stored, id uuid not null default gen_random_uuid());
create schema if not exists extensions;
create or replace function extensions.gen_salt(t text) returns text language sql immutable as $$ select 'salt' $$;
create or replace function extensions.crypt(p text, s text) returns text language sql immutable as $$ select 'h:' || p $$;
