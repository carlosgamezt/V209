-- Reversión de H09 (factura FEL de pruebas): retira la función de contexto y el acceso de lectura.
-- Si ya existe CUALQUIER documento u operación fiscal, CONSERVA las tablas hot.fel_* con todo su historial (lo certificado en Digifact TEST no se pierde) y, por eso mismo,
-- las reversiones de H02 o anteriores quedan bloqueadas por sus llaves foráneas: es intencional. Si no hay ningún registro fiscal, retira también las tablas vacías.
-- Volver a aplicar H09 restaura todo sin tocar los datos conservados.
begin;
drop function if exists hot.fel_contexto(bigint);
do $r$ begin
  if to_regclass('hot.fel_documentos') is null then return; end if;
  if exists (select 1 from hot.fel_documentos) or exists (select 1 from hot.fel_operaciones) or exists (select 1 from hot.fel_bitacora) then
    revoke all on hot.fel_documentos, hot.fel_operaciones from authenticated;
    drop policy if exists fel_doc_sel on hot.fel_documentos; drop policy if exists fel_op_sel on hot.fel_operaciones;
    raise notice 'H09: hay historial fiscal; se conservan las tablas hot.fel_* (solo se retiró el acceso)';
  else
    drop table hot.fel_artefactos, hot.fel_bitacora, hot.fel_operaciones, hot.fel_documentos;
    drop function if exists hot.fel_guardia_operacion(); drop function if exists hot.fel_guardia_documento(); drop function if exists hot.fel_solo_insercion();
  end if;
end $r$;
commit;
