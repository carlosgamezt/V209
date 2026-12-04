-- SOLO PRUEBAS (cadena local): retira la columna empresa_limites.bloquear que la reversión de M-Z19 conserva a propósito, para comparar con huella estricta las reversiones anteriores.
-- NUNCA se usa en nexa-fel-test: ahí la reversión real es reversion-M-Z19.sql (conserva el modo elegido en CORE).
alter table public.empresa_limites drop column if exists bloquear;
