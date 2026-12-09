-- Reversión de M-Z28: el ayudante vuelve a la versión de M-Z27 (marca también las revisadas) y se retiran las dos funciones. La tabla revisiones_dudosas se retira SOLO si está vacía; con registros se conserva (Carlos: «que siempre se guarde el registro»).
create or replace function public.fel__revisar_digifact(p_ids uuid[]) returns table (documento_id uuid) language sql stable security definer set search_path = '' as $$
  select distinct g.documento_id
    from public.digifact_operaciones g join public.documentos d on d.id = g.documento_id and d.empresa_id = g.empresa_id
   where (g.estado = 'desconocida' or (g.estado = 'certificada' and coalesce((g.resultado ->> 'conciliada')::boolean, false)))
     and g.documento_id = any (coalesce(p_ids, '{}'::uuid[]))
     and g.empresa_id = public.fel__empresa_actual()
     and g.empresa_id in (select public.fel__empresas_con_permiso('borradores.ver'))
     and ((select not public.fel__establecimiento_por_usuario()) or g.empresa_id in (select public.fel__empresas_alcance_total()) or d.establecimiento_id in (select public.fel__establecimientos_en_alcance()))
$$;
drop function if exists api.documento_revisado(uuid, text);
drop function if exists api.documento_revision(uuid);
-- La tabla solo se retira si está VACÍA (no hay historia que perder); con filas se conserva tal cual.
do $$ begin
  if to_regclass('public.revisiones_dudosas') is not null then
    if not exists (select 1 from public.revisiones_dudosas) then drop table public.revisiones_dudosas;
    else raise notice 'reversión M-Z28: revisiones_dudosas tiene registros y SE CONSERVA'; end if;
  end if;
end $$;
