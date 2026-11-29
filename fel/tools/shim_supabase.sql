-- SOLO para pruebas locales en un PostgreSQL normal: imita lo mínimo que Supabase ya trae (roles, esquema auth, auth.uid()).
-- En GitHub Actions se usa Supabase local real y este archivo NO se usa.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, encrypted_password text);   -- encrypted_password: como la real (vacía = sin contraseña); la usa M-CORE (contraseña EFÍMERA de las cuentas de CORE)
alter table auth.users add column if not exists encrypted_password text;
-- pgcrypto como en Supabase (esquema `extensions`): PostgreSQL real → la extensión real; PGlite (sin pgcrypto) → sustitutos con la MISMA interfaz (crypt/gen_salt; `crypt(clave, hash) = hash` verifica) SOLO para pruebas locales.
create schema if not exists extensions;
do $$ begin
  begin create extension if not exists pgcrypto schema extensions;
  exception when others then
    create or replace function extensions.gen_salt(text, integer default 10) returns text language sql volatile as $f$ select '$2a$10$' || substr(md5(random()::text || clock_timestamp()::text), 1, 22) $f$;
    create or replace function extensions.crypt(text, text) returns text language sql immutable as $f$ select left($2, 29) || substr(encode(sha256(convert_to($1 || left($2, 29), 'UTF8')), 'hex'), 1, 31) $f$;
  end;
end $$;
-- Igual de estricta que la real: id y fechas obligatorios y sin valor por defecto.
create table if not exists auth.mfa_factors (id uuid primary key, user_id uuid not null, factor_type text not null, status text not null, created_at timestamptz not null, updated_at timestamptz not null);
create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null, aal text not null default 'aal1');   -- la real tiene más columnas; aquí solo las que usan las pruebas
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;   -- igual que la real: los claims que PostgREST deja en `request.jwt.claims`
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
$$;
grant usage on schema public to anon, authenticated, service_role;
grant usage on schema auth to anon, authenticated, service_role;
grant select on auth.users to service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
