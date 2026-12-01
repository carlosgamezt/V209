-- Reversión de M-Z8: retira los dos índices (solo rendimiento; no hay datos que conservar).
\set ON_ERROR_STOP on
begin;
drop index if exists public.documentos_cliente_idx;
drop index if exists public.auditoria_entidad_idx;
commit;
