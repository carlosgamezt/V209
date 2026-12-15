-- Estadías en casa con salida vencida: estado, saldo y últimos eventos (solo lectura; sin datos personales)
select r.id, h.codigo as hab, r.estado, r.primera_noche, r.ultima_noche, r.checkout_en, r.actualizado_en,
  (select c.saldo from hot.cuenta(r.id) c) as saldo,
  (select c.deposito_disponible from hot.cuenta(r.id) c) as deposito,
  (select string_agg(e.tipo || ' ' || to_char(e.creado_en, 'MM-DD HH24:MI'), ' | ' order by e.id desc) from (select * from hot.eventos e2 where e2.reserva_id = r.id order by e2.id desc limit 5) e) as eventos
from hot.reservas r join hot.habitaciones h on h.id = r.habitacion_id
where r.estado = 'en_casa' and r.ultima_noche < current_date
order by h.codigo;
