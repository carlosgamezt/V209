-- M-Z25 · USO DEL ESQUEMA DE DATOS PARA `authenticated` (8-dic-2026, producción en CORE).
-- En un proyecto propio de Supabase el esquema `public` ya trae USAGE para `authenticated`; las funciones de la Data API (`api.*`, SECURITY INVOKER)
-- leen tablas y llaman funciones de `public` con los privilegios EXPLÍCITOS de cada objeto (concedidos en las migraciones) y bajo RLS.
-- Dentro de CORE ese esquema se llama `fel` (tools/esquema_core.py) y, como es nuevo, NO traía ese USAGE: toda llamada de una persona a la Data API
-- terminaba en «permission denied for schema fel» (403) y la aplicación mostraba «Sesión no válida". Las pruebas locales de CORE no lo veían porque el
-- simulador de Supabase (tools/shim_supabase.sql) sí lo concede.
-- Único cambio: USAGE del esquema para `authenticated` (NO para anon ni PUBLIC). No concede ninguna tabla, función ni secuencia: cada objeto sigue con
-- sus privilegios explícitos y su RLS. En nexa-fel-test (`public`) es una operación sin efecto. Aditiva e idempotente.
grant usage on schema public to authenticated;
