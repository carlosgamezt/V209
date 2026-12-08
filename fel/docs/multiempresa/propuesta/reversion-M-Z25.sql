-- Reversión de M-Z25: SIN CAMBIOS a propósito. Dentro de CORE ese USAGE pertenece a la base (tools/servidor-core.sh lo concede al crear el esquema `fel`,
-- y revertir la base elimina el esquema entero); en un proyecto propio (`public`) es de Supabase. Retirarlo aquí dejaría la Data API sin servicio.
select 1;
