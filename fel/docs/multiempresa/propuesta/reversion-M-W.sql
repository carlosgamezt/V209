-- Reversión de M-W: restaura (VACÍAS) las tablas de inicio de sesión propio y las funciones retiradas, con las definiciones EXACTAS guardadas en `public.zz_respaldo_m_w` por M-W.
-- No recupera contraseñas, semillas ni sesiones (por diseño no se conservan): para eso, la copia lógica previa. Al revertir, apagar antes FEL_AUTH=supabase y volver a registrar las contraseñas (aprovisionamiento).
\set ON_ERROR_STOP on
begin;
do $$ begin if to_regclass('public.zz_respaldo_m_w') is null then raise exception 'No hay respaldo de M-W (¿ya revertida o nunca aplicada?)'; end if; end $$;
create table public.demo_credenciales (   -- EXACTAMENTE la definición de la migración 8 (restricciones y llave foránea idénticas: la cadena de migraciones lo comprueba por huella estructural)
  usuario           text primary key check (usuario ~ '^[a-z][a-z0-9_]{2,19}$'),
  user_id           uuid not null unique references auth.users (id),
  nombre            text not null check (length(btrim(nombre)) between 3 and 80),
  descripcion       text not null default '' check (length(descripcion) <= 200),
  empresa_id        uuid references public.empresas (id),
  sal               text not null check (sal ~ '^[0-9a-f]{32}$'),
  hash              text not null check (hash ~ '^[0-9a-f]{64}$'),
  mfa_semilla_cifrada text check (mfa_semilla_cifrada is null or length(mfa_semilla_cifrada) between 20 and 400),
  creada_en         timestamptz not null default now(),
  actualizada_en    timestamptz not null default now());
create table public.demo_sesiones (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'), usuario text not null references public.demo_credenciales (usuario) on delete cascade,
  creada_en timestamptz not null, ultima_en timestamptz not null, recordar boolean not null default false);
create index demo_sesiones_usuario_idx on public.demo_sesiones (usuario);
create table public.demo_intentos (usuario text primary key, n integer not null check (n >= 0), hasta timestamptz not null);
alter table public.demo_credenciales enable row level security; alter table public.demo_sesiones enable row level security; alter table public.demo_intentos enable row level security;
-- M-L puso la política restrictiva `sesion_viva` en toda tabla con empresa_id y RLS: la tabla restaurada la recupera (si M-L está aplicada)
do $$ begin if to_regprocedure('public.fel__sesion_viva()') is not null then create policy sesion_viva on public.demo_credenciales as restrictive for select to authenticated using ((select public.fel__sesion_viva())); end if; end $$;
revoke all on public.demo_credenciales, public.demo_sesiones, public.demo_intentos from public, anon, authenticated, service_role;
-- funciones: tal como estaban (orden de creación: las de identidad primero)
do $$ declare r record; begin
  for r in select definicion from public.zz_respaldo_m_w order by (firma like '%fel__sesion(%') desc, orden loop execute r.definicion; end loop;
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fel\_ses\_sys\_%' or p.proname like 'fel\_pla\_sys\_%' or p.proname in ('fel_aud_acceso', 'fel__sesion')) loop
    execute format('revoke all on function %s from public, anon, authenticated', r.f);
  end loop;
end $$;
-- privilegios de nexa_app como en M-E (solo si el rol existe)
do $$ declare r record; t text; begin
  if not exists (select 1 from pg_roles where rolname = 'nexa_app') then return; end if;
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and (p.proname like 'fel\_ses\_%' or p.proname like 'fel\_pla\_%' or p.proname like 'fel\_adm\_%' or p.proname = 'fel_aud_acceso') loop
    execute format('grant execute on function %s to nexa_app', r.f);
  end loop;
  foreach t in array array['demo_credenciales', 'demo_intentos', 'demo_sesiones'] loop
    execute format('grant select, insert, update on public.%I to nexa_app', t); execute format('create policy nexa_app_leer on public.%I for select to nexa_app using (true)', t);
    execute format('create policy nexa_app_insertar on public.%I for insert to nexa_app with check (true)', t); execute format('create policy nexa_app_actualizar on public.%I for update to nexa_app using (true) with check (true)', t);
  end loop;
  foreach t in array array['demo_intentos', 'demo_sesiones'] loop execute format('grant delete on public.%I to nexa_app', t); execute format('create policy nexa_app_borrar on public.%I for delete to nexa_app using (true)', t); end loop;
end $$;
drop table public.zz_respaldo_m_w;
commit;
