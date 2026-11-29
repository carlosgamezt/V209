-- Reversión de M-L (sesión viva y MFA real para la Data API): retira la política restrictiva `sesion_viva` de todas las tablas de empresa y las funciones `fel__sesion_viva()` y `fel__aal2()`.
-- Orden: DESPUÉS de revertir M-M, M-N y M-O (reversion-M-M-N-O.sql: `fel__ctx`, el esquema `api` y las funciones de identidad que las usan) y de M-CORE (que redefine `fel__sesion_viva`). No toca datos.
\set ON_ERROR_STOP on
begin;
do $$ declare r record; begin
  for r in select schemaname, tablename from pg_policies where policyname = 'sesion_viva' and schemaname = 'public' loop execute format('drop policy sesion_viva on %I.%I', r.schemaname, r.tablename); end loop;
end $$;
drop function if exists public.fel__aal2();
drop function if exists public.fel__sesion_viva();
commit;
