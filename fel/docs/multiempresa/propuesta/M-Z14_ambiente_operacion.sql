-- M-Z14 · REGISTRO PERSISTENTE del proveedor y del ambiente de cada operación de Digifact. PROPUESTA aplicada solo a nexa-fel-test. Aditiva.
-- Problema: digifact_operaciones no guarda en qué ambiente se certificó (solo TEST puede operar hoy: producción está bloqueada en el código). Antes de producción cada operación debe llevar su ambiente EXPLÍCITO.
-- Qué hace: (1) columnas `proveedor` y `ambiente` (nulas: el motor todavía no las escribe y NO se cambia), con valores válidos, ambas o ninguna, e INMUTABLES una vez escritas (disparador); (2) relleno de las operaciones
--   históricas SOLO donde hay evidencia registrada por el propio sistema al certificarlas: el evento de auditoría de esa operación (`digifact_test.envio_iniciado`/`digifact_test.certificada`, escrito por la integración TEST);
--   donde no hay ese evento la columna queda NULA («sin registrar»), nunca se supone; (3) el ayudante del listado lee la columna: el ambiente mostrado es el REGISTRADO, y una operación sin registrar se muestra tal cual
--   («sin registrar»), sin deducir TEST. No toca documentos ni su estado fiscal, ni RLS ni privilegios, ni la lógica de envío, certificación e idempotencia.
-- Antes de producción (docs/produccion-preparacion.md, punto 8): el motor debe escribir proveedor y ambiente al preparar la operación, otorgar a su rol la escritura de las dos columnas y exigirlas (restricción NOT NULL tras validar).
-- Reversión: reversion-M-Z14.sql (retira disparador, restricciones y devuelve el ayudante a M-Z13; las columnas y los valores registrados se CONSERVAN).
do $$ begin
  if to_regclass('public.digifact_operaciones') is null or to_regprocedure('public.fel__canal_digifact(uuid[])') is null then raise exception 'M-Z14 requiere la migración 29 y M-Z13'; end if;
end $$;
alter table public.digifact_operaciones add column if not exists proveedor text, add column if not exists ambiente text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'digifact_op_ambiente_valido') then alter table public.digifact_operaciones add constraint digifact_op_ambiente_valido check (ambiente is null or ambiente in ('test', 'produccion')); end if;
  if not exists (select 1 from pg_constraint where conname = 'digifact_op_proveedor_valido') then alter table public.digifact_operaciones add constraint digifact_op_proveedor_valido check (proveedor is null or proveedor = 'digifact'); end if;
  if not exists (select 1 from pg_constraint where conname = 'digifact_op_registro_par') then alter table public.digifact_operaciones add constraint digifact_op_registro_par check ((proveedor is null) = (ambiente is null)); end if;
end $$;
create or replace function public.fel__digifact_op_registro_inmutable() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.ambiente is not null and (new.ambiente is distinct from old.ambiente or new.proveedor is distinct from old.proveedor) then raise exception 'El proveedor y el ambiente registrados de una operación no se modifican'; end if;
  return new;
end $$;
drop trigger if exists digifact_op_registro_inmutable_t on public.digifact_operaciones;
create trigger digifact_op_registro_inmutable_t before update of proveedor, ambiente on public.digifact_operaciones for each row execute function public.fel__digifact_op_registro_inmutable();
-- relleno con EVIDENCIA: solo operaciones que tienen su evento de auditoría de la integración TEST (el ambiente lo dice la acción registrada al momento de certificar, no la autorización ni la configuración de hoy)
-- (la guarda de integridad de las operaciones certificadas, `digifact_op_guarda`, prohíbe cualquier UPDATE sobre ellas: se suspende SOLO para esta sentencia, dentro de la misma transacción, y se reactiva de inmediato; el motor escribirá estos valores al INSERTAR la operación, que la guarda permite)
alter table public.digifact_operaciones disable trigger digifact_op_guarda;
update public.digifact_operaciones o set proveedor = 'digifact', ambiente = 'test'
 where o.ambiente is null and exists (select 1 from public.auditoria a where a.empresa_id = o.empresa_id and a.accion in ('digifact_test.envio_iniciado', 'digifact_test.certificada') and a.datos ->> 'operacion' = o.id::text);
alter table public.digifact_operaciones enable trigger digifact_op_guarda;
create or replace function public.fel__canal_digifact(p_ids uuid[]) returns table (documento_id uuid, ambiente text) language sql stable security definer set search_path = '' as $$
  select distinct g.documento_id, coalesce(g.ambiente, 'sin registrar')
    from public.digifact_operaciones g join public.documentos d on d.id = g.documento_id and d.empresa_id = g.empresa_id
   where g.estado = 'certificada' and g.documento_id = any (coalesce(p_ids, '{}'::uuid[]))
     and g.empresa_id = public.fel__empresa_actual()
     and g.empresa_id in (select public.fel__empresas_con_permiso('borradores.ver'))
     and ((select not public.fel__establecimiento_por_usuario()) or g.empresa_id in (select public.fel__empresas_alcance_total()) or d.establecimiento_id in (select public.fel__establecimientos_en_alcance()))
$$;
