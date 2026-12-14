-- Habitaciones marcadas «ocupada» sin una estadía en casa (solo lectura; conteos y códigos, sin datos personales)
select h.hotel_id, h.codigo, h.estado, h.actualizado_en,
  (select count(*) from hot.reservas r where r.habitacion_id = h.id and r.estado = 'en_casa') as en_casa,
  (select string_agg(r.estado || ' ' || r.primera_noche || '→' || r.ultima_noche, ' | ' order by r.id desc) from (select * from hot.reservas r2 where r2.habitacion_id = h.id order by r2.id desc limit 4) r) as ultimas
from hot.habitaciones h
where h.estado = 'ocupada'
order by h.hotel_id, h.codigo;
