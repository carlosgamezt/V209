-- Reversión de M-Z14: retira el disparador de inmutabilidad y las restricciones y devuelve el ayudante a la versión de M-Z13. Las columnas `proveedor`/`ambiente` y los valores ya registrados se CONSERVAN (no se pierde evidencia).
drop trigger if exists digifact_op_registro_inmutable_t on public.digifact_operaciones;
drop function if exists public.fel__digifact_op_registro_inmutable();
alter table public.digifact_operaciones drop constraint if exists digifact_op_registro_par, drop constraint if exists digifact_op_proveedor_valido, drop constraint if exists digifact_op_ambiente_valido;
create or replace function public.fel__canal_digifact(p_ids uuid[]) returns table (documento_id uuid, ambiente text) language sql stable security definer set search_path = '' as $$
  select distinct g.documento_id, 'test'::text
    from public.digifact_operaciones g join public.documentos d on d.id = g.documento_id and d.empresa_id = g.empresa_id
   where g.estado = 'certificada' and g.documento_id = any (coalesce(p_ids, '{}'::uuid[]))
     and g.empresa_id = public.fel__empresa_actual()
     and g.empresa_id in (select public.fel__empresas_con_permiso('borradores.ver'))
     and ((select not public.fel__establecimiento_por_usuario()) or g.empresa_id in (select public.fel__empresas_alcance_total()) or d.establecimiento_id in (select public.fel__establecimientos_en_alcance()))
$$;
