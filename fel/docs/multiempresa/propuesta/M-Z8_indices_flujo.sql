-- M-Z8 · Dos índices JUSTIFICADOS por medición (fel/tools/explain-flujo.sh, PostgreSQL local con 30 000 documentos, 8 000 clientes y 300 000 filas de auditoría):
--  1) documentos (empresa_id, cliente_id): `api.clientes_pagina` cuenta las facturas de cada cliente de la página con una subconsulta; sin índice recorre TODOS los documentos de la empresa por cada cliente (≈ 13 600 búferes
--     leídos por página; ≈ 95–130 ms con 30 000 documentos y crece linealmente).
--  2) auditoria (empresa_id, entidad, entidad_id, accion, ocurrido_en desc): `fel_sys_auditoria_contar/ultima` (envío posterior por correo, anti-duplicados) filtran por documento y acción; hoy recorren la auditoría de la empresa
--     (≈ 40–60 ms con 300 000 filas y crece sin tope, porque la auditoría solo crece).
-- Solo índices: ninguna tabla, política, función ni permiso cambia (no toca RLS). Idempotente. Reversión: reversion-M-Z8.sql (estricta: la huella estructural vuelve a ser igual). El costo es un poco de escritura extra por fila nueva.
\set ON_ERROR_STOP on
begin;
create index if not exists documentos_cliente_idx on public.documentos (empresa_id, cliente_id) where cliente_id is not null;
create index if not exists auditoria_entidad_idx on public.auditoria (empresa_id, entidad, entidad_id, accion, ocurrido_en desc);
commit;
