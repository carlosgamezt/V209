-- Solo lectura: hoteles (activos e inactivos) de las empresas con Hotel, con su empresa y número de habitaciones activas.
select json_agg(json_build_object('hotel_id', h.id, 'hotel', h.nombre, 'activo', h.activo, 'empresa_id', h.empresa_id, 'empresa', e.nombre_comercial, 'habitaciones', (select count(*) from hot.habitaciones x where x.hotel_id = h.id and x.activo)) order by e.nombre_comercial, h.id) as r
from hot.hoteles h join core.empresas e on e.id = h.empresa_id;
