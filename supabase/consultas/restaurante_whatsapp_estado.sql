-- NEXA Restaurantes: por restaurante, si tiene FEL habilitada y los interruptores de Ajustes (fel, whatsapp, propina_fel). Solo lectura, sin datos de clientes.
select jsonb_build_object('restaurantes', (select coalesce(jsonb_agg(jsonb_build_object(
    'empresa', e.nombre_comercial,
    'fel_habilitada', exists (select 1 from res.fel_habilitadas h where h.empresa_id = e.id),
    'cfg_fel', cf.datos -> 'fel', 'cfg_whatsapp', cf.datos -> 'whatsapp', 'cfg_propina_fel', cf.datos -> 'propina_fel',
    'envios_whatsapp', (select count(*) from res.fel_envios v join res.fel_documentos d on d.id = v.documento_id where d.empresa_id = e.id),
    'facturas', (select count(*) from res.fel_documentos d where d.empresa_id = e.id)) order by e.nombre_comercial), '[]'::jsonb)
  from core.empresas e join core.empresa_modulos em on em.empresa_id = e.id and em.modulo = 'restaurante' left join res.config cf on cf.empresa_id = e.id)) as restaurante_whatsapp_estado;
