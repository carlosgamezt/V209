-- SOLO DE LA DEMOSTRACIÓN EN EL NAVEGADOR (no es una migración del producto; build.mjs lo embebe y lo aplica DESPUÉS de las propuestas M-V1/M-X/M-Z y de la 32).
-- Motivo: en la demo la certificación se hace por el servicio «Digifact TEST» (simulado), que guarda la operación en digifact_operaciones / digifact_artefactos. El módulo de correo propio
-- (envío manual y REENVÍO con la palabra REENVIAR) busca la certificación en operaciones_fiscales / artefactos_documento y registra el envío con una clave foránea a operaciones_fiscales.
-- Para poder corregir el destinatario y reenviar desde «Facturas emitidas» un documento certificado en TEST, aquí (y solo aquí):
--   1) fel_sys_op_certificada y fel_sys_artefactos_op también reconocen digifact_operaciones (estado 'certificada') y digifact_artefactos;
--   2) envios_correo.operacion_id ya no exige existir en operaciones_fiscales (puede ser una operación de digifact_operaciones).
-- Ninguna de estas dos cosas cambia el producto ni las migraciones aprobadas; es una base simulada que vive solo en la memoria/IndexedDB del navegador.
do $$ declare v_c text;
begin
  for v_c in select c.conname from pg_constraint c where c.conrelid = 'public.envios_correo'::regclass and c.contype = 'f' and c.confrelid = 'public.operaciones_fiscales'::regclass loop
    execute format('alter table public.envios_correo drop constraint %I', v_c);
  end loop;
end $$;
create or replace function public.fel_sys_op_certificada(p_empresa uuid, p_doc uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select o.id from public.operaciones_fiscales o where o.documento_id = p_doc and o.empresa_id = p_empresa and o.tipo = 'certificacion' and o.estado = 'confirmada_exitosa' order by o.iniciada_en desc limit 1),
    (select d.id from public.digifact_operaciones d where d.documento_id = p_doc and d.empresa_id = p_empresa and d.estado = 'certificada' order by d.creada_ms desc limit 1))
$$;
create or replace function public.fel_sys_artefactos_op(p_empresa uuid, p_doc uuid, p_op uuid) returns table (tipo text, nombre text, mime text, sha256 text, contenido bytea) language sql stable security definer set search_path = '' as $$
  select a.tipo, a.nombre, a.mime, a.sha256, a.contenido from public.artefactos_documento a where a.documento_id = p_doc and a.empresa_id = p_empresa and a.operacion_id = p_op
  union all
  select g.tipo, g.nombre, g.mime, g.sha256, g.contenido from public.digifact_artefactos g where g.documento_id = p_doc and g.empresa_id = p_empresa and g.operacion_id = p_op
$$;
