-- Reversión de M-Z10: retira solo la publicación en `api` (la Data API deja de ofrecer la función; el servidor NO guarda por la operación unificada sin ella: falla cerrado). M-Z9 y los identificadores registrados se conservan.
drop function if exists api.documento_guardar_solicitud(uuid, text, uuid, date, text, jsonb, numeric, numeric, numeric, jsonb, text, text, text);
