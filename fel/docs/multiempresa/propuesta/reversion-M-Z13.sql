-- Reversión de M-Z13: vuelve el ayudante a la versión de M-Z12 (solo empresa de la sesión). Sin pérdida de datos.
create or replace function public.fel__canal_digifact(p_ids uuid[]) returns table (documento_id uuid, ambiente text) language sql stable security definer set search_path = '' as $$
  select distinct g.documento_id, 'test'::text from public.digifact_operaciones g
   where g.estado = 'certificada' and g.empresa_id = public.fel__empresa_actual() and g.documento_id = any (coalesce(p_ids, '{}'::uuid[]))
$$;
