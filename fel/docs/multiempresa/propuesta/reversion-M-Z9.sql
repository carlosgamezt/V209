-- Reversión de M-Z9: retira la función de idempotencia y su envoltorio (la API vuelve a «guardar» sin identificador). CONSERVA las columnas `solicitud_id`/`solicitud_huella` y el índice único con los
-- identificadores ya registrados (no se pierde ninguna clave de idempotencia; una reaplicación de M-Z9 las reutiliza). Para retirar también las columnas, primero respaldar:
--   create table public.zz_respaldo_solicitud as select empresa_id, id as documento_id, solicitud_id, solicitud_huella from public.documentos where solicitud_id is not null;
--   drop index public.documentos_solicitud_uk; alter table public.documentos drop column solicitud_huella, drop column solicitud_id;
drop function if exists public.fel_ses_documento_guardar_solicitud(text, uuid, text, uuid, date, text, jsonb, numeric, numeric, numeric, jsonb, text, text, text);
drop function if exists public.fel_op_documento_guardar_solicitud(uuid, uuid, uuid, text, uuid, date, text, jsonb, numeric, numeric, numeric, jsonb, text, text, text);
