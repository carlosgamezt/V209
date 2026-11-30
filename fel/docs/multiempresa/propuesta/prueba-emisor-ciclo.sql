-- Prueba de M-Z6 (la ejecuta el flujo hospedado y la cadena local si se cablea): el emisor tiene EXACTAMENTE lo del ciclo y NADA de administración.
\set ON_ERROR_STOP on
do $$
declare falta text; sobra text;
  v_ciclo text[] := array['empresa.ver','clientes.ver','clientes.escribir','conceptos.ver','conceptos.escribir','borradores.ver','borradores.crear','borradores.editar','borradores.revisar','historial.ver','fiscal.ver','fiscal.certificar','artefactos.descargar','correos.ver','correos.enviar','correos.reenviar','establecimientos.ver','canales.ver'];
  v_prohibidos text[] := array['usuarios.gestionar','usuarios.ver','empresa.editar','empresa.logotipo','fiscal.anular','fiscal.conciliar','fiscal.configurar','fiscal.aprobar_emisor','digifact.conectar','digifact.probar','canales.configurar','correos.configurar','correos.destinatarios_prueba','agentes.administrar','establecimientos.asignar','establecimientos.gestionar','borradores.archivar'];
begin
  select string_agg(p, ', ') into falta from unnest(v_ciclo) p where not exists (select 1 from public.rol_permisos r where r.rol = 'emisor' and r.permiso = p);
  select string_agg(r.permiso, ', ') into sobra from public.rol_permisos r where r.rol = 'emisor' and r.permiso = any (v_prohibidos);
  if falta is not null then raise exception 'M-Z6: al emisor le faltan permisos del ciclo: %', falta; end if;
  if sobra is not null then raise exception 'M-Z6: el emisor tiene permisos de administración: %', sobra; end if;
  raise notice 'PRUEBAS DE M-Z6 OK: el emisor tiene los % permisos del ciclo y ninguno de los % de administración', cardinality(v_ciclo), cardinality(v_prohibidos);
end $$;
