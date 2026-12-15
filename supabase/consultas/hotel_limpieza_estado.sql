-- Interruptor de limpieza por hotel y habitaciones en limpieza (solo lectura; sin datos personales)
select p.hotel_id, p.limpieza,
  (select string_agg(h.codigo || ' ' || h.estado || ' ' || to_char(h.actualizado_en, 'MM-DD HH24:MI'), ' | ' order by h.codigo) from hot.habitaciones h where h.hotel_id = p.hotel_id and h.activo and h.estado <> 'disponible') as no_disponibles,
  (select string_agg(r.codigo || ' ' || r.estado || ' ' || r.primera_noche || '→' || r.ultima_noche, ' | ') from hot.reservas r join hot.habitaciones h on h.id = r.habitacion_id where r.hotel_id = p.hotel_id and h.codigo = '102' and r.ultima_noche >= current_date - 3) as res_102
from hot.politicas p order by p.hotel_id;
