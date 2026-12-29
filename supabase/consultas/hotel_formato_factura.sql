-- Formato de factura guardado por empresa de Hotel (sin nombres ni datos de clientes): estilo elegido, si tiene logo y si alguno de sus hoteles es Villa Huehuet
select left(c.empresa_id::text, 8) as empresa, c.datos->'formato_factura' as formato, c.datos ? 'logo_factura' as con_logo, c.actualizado_en,
  exists (select 1 from hot.hoteles h where h.empresa_id = c.empresa_id and lower(h.nombre) like '%huehuet%') as villa,
  (select max(e.creado_en) from hot.fel_envios e where e.empresa_id = c.empresa_id) as ultimo_whatsapp,
  exists (select 1 from hot.reservas r where r.empresa_id = c.empresa_id and r.codigo = 'R-00074') as tiene_r74
from hot.config c order by c.actualizado_en desc;
