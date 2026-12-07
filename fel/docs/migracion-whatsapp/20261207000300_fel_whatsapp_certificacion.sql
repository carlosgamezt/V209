-- Paso 54 · WhatsApp con el PDF de NEXA (Carlos, 7-dic: «mantener el formato de nexa», la identidad de NEXA). El PDF ya no sale de Digifact ni del artefacto simulado:
-- lo arma NEXA en el momento (mismo que «PDF de NEXA», carta). Esta función solo entrega la certificación VIGENTE de la factura (Digifact TEST primero, si no la simulada)
-- para registrar el envío contra ella. Aditiva (una función nueva, solo lectura); solo nexa_sys. Reversión: reversion-whatsapp-certificacion.sql.
create or replace function public.fel_sys_whatsapp_certificacion(p_empresa uuid, p_doc uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('fuente', 'digifact', 'operacion_id', o.id)
       from public.digifact_operaciones o
      where o.empresa_id = p_empresa and o.documento_id = p_doc and o.estado = 'certificada' order by o.creada_ms desc, o.id limit 1),
    (select jsonb_build_object('fuente', 'simulado', 'operacion_id', o.id)
       from public.operaciones_fiscales o
      where o.empresa_id = p_empresa and o.documento_id = p_doc and o.tipo = 'certificacion' and o.estado = 'confirmada_exitosa' order by o.iniciada_en desc limit 1))
$$;
revoke all on function public.fel_sys_whatsapp_certificacion(uuid, uuid) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then grant execute on function public.fel_sys_whatsapp_certificacion(uuid, uuid) to nexa_sys; end if;
end $$;
