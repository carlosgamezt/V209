-- Reversión de M-Z7: nexa_app deja de leer el catálogo de tipos (PREPARAR volvería a fallar con 42501 si el disparador sigue instalado).
drop policy if exists fel_tipos_dte_nexa_app on public.fel_tipos_dte;
revoke select on public.fel_tipos_dte from nexa_app;
