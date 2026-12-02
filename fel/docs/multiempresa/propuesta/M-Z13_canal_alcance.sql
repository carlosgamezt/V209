-- M-Z13 · acota el ayudante de M-Z12 al MISMO permiso y alcance que la RLS de documentos. PROPUESTA aplicada solo a nexa-fel-test.
-- Revisión de seguridad de M-Z12: el ayudante (SECURITY DEFINER) solo filtraba por la empresa de la sesión; una persona restringida a un establecimiento que llamara al ayudante directamente con el id de un documento de OTRO
-- establecimiento de su empresa habría podido saber que está certificado en Digifact. Ahora exige además `borradores.ver` y el alcance de establecimiento exactamente como las políticas documentos_leer y documentos_alcance_leer,
-- de modo que el ayudante nunca devuelve algo que la persona no pueda ver en `documentos`. No cambia privilegios (solo authenticated), tablas, políticas ni el listado. Reversión: reversion-M-Z13.sql (vuelve a la versión de M-Z12).
do $$ begin
  if to_regprocedure('public.fel__canal_digifact(uuid[])') is null or to_regprocedure('public.fel__empresas_con_permiso(text)') is null or to_regprocedure('public.fel__empresas_alcance_total()') is null or to_regprocedure('public.fel__establecimientos_en_alcance()') is null or to_regprocedure('public.fel__establecimiento_por_usuario()') is null then raise exception 'M-Z13 requiere M-Z12 y los ayudantes de alcance de M-S'; end if;
end $$;
create or replace function public.fel__canal_digifact(p_ids uuid[]) returns table (documento_id uuid, ambiente text) language sql stable security definer set search_path = '' as $$
  select distinct g.documento_id, 'test'::text
    from public.digifact_operaciones g join public.documentos d on d.id = g.documento_id and d.empresa_id = g.empresa_id
   where g.estado = 'certificada' and g.documento_id = any (coalesce(p_ids, '{}'::uuid[]))
     and g.empresa_id = public.fel__empresa_actual()
     and g.empresa_id in (select public.fel__empresas_con_permiso('borradores.ver'))   -- el MISMO permiso que la política documentos_leer
     and ((select not public.fel__establecimiento_por_usuario()) or g.empresa_id in (select public.fel__empresas_alcance_total()) or d.establecimiento_id in (select public.fel__establecimientos_en_alcance()))   -- y el MISMO alcance de establecimiento que documentos_alcance_leer
$$;
