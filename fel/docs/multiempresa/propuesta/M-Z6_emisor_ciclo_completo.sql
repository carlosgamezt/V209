-- M-Z6 · El rol EMISOR completa TODO el ciclo de facturación sin depender de un administrador (decisión del propietario).
-- Revisión integral (una sola vez) de los permisos que recorre el ciclo, por función `fel_op_*`/ruta y su nivel de autenticación:
--   crear/editar borrador ........ borradores.crear / borradores.editar (ya los tenía) · aal1
--   REVISAR el borrador .......... borradores.revisar  ← FALTABA (fel_op_documento_preparacion) · aal1 (función de empresa, sin exigir_nivel)
--   PREPARAR y CERTIFICAR ........ fiscal.certificar (lo concede activacion-M-Z2-emisor.sql) · clase fiscal_emision: aal1 SOLO para el rol emisor con la excepción encendida (M-Z2)
--   consentimiento TEST del correo fiscal.certificar + clase fiscal_emision (M-Z2)
--   enviar por correo (Digifact) . correos.enviar (ya lo tenía) · la solicitud al certificar va con fiscal.certificar
--   consultar el estado del envío  correos.ver (ya lo tenía)
--   reenviar / corregir destinatario correos.reenviar  ← FALTABA (api_digifact.ts: reenvío)
--   descargar XML/PDF e imprimir . artefactos.descargar + fiscal.ver (ya los tenía)
--   clientes, conceptos, tipos, plantillas y logotipo (lectura): clientes.*, conceptos.*, empresa.ver (ya los tenía)
-- NO se amplía a: usuarios, invitaciones, credenciales, canales fiscales, configuración de la empresa, anulaciones, operacion_resolver/operacion_desconocida, vínculos de CORE, plataforma, destinatarios de correo/configuración de correo, logotipo (escritura).
-- Solo agrega DOS filas a rol_permisos para 'emisor'; ninguna política RLS ni función cambia. Reversión: reversion-M-Z6.sql.
do $$ begin
  if to_regprocedure('public.fel__exigir_nivel(text)') is null then raise exception 'M-Z6 requiere M-Z2'; end if;
  if (select count(*) from public.permisos_catalogo where codigo in ('borradores.revisar', 'correos.reenviar')) <> 2 then raise exception 'M-Z6: faltan permisos en el catálogo (borradores.revisar, correos.reenviar)'; end if;
end $$;
insert into public.rol_permisos (rol, permiso) values ('emisor', 'borradores.revisar'), ('emisor', 'correos.reenviar') on conflict do nothing;
