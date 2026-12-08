-- Reversión de I1: quita el disparador y las funciones. Conserva la bitácora (pa_integridad) como historial.
drop trigger if exists pa_integridad_planes on public.pa_docs;
drop function if exists public.pa_integridad_trg();
drop function if exists public.pa_integridad_motivos(jsonb, jsonb, text);
