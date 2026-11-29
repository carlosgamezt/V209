-- Reversión de M-Y (auditoría con JWT y registro de accesos). Las filas ya escritas en `public.auditoria` SE CONSERVAN (la auditoría solo se agrega, nunca se borra).
-- Tras revertir, con FEL_AUTH=supabase la auditoría de una petición vuelve a fallar cerrado (403), que es el estado previo.
drop function if exists api.auditar(text, text, text, jsonb, text);
drop function if exists api.registrar_acceso(text, jsonb);
drop function if exists public.fel_acc_anonimo(text, jsonb);
drop function if exists public.fel__datos_acceso(jsonb);
drop function if exists public.fel__acceso_contexto();
drop index if exists public.auditoria_acceso_anonimo_idx;
