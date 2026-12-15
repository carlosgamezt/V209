-- Estadías en casa con salida vencida: estado, saldo, facturas y últimos eventos (solo lectura; sin datos personales)
select r.id, h.codigo as hab, h.estado as hab_estado, r.estado, r.primera_noche, r.ultima_noche, r.actualizado_en,
  (select c.saldo from hot.cuenta(r.id) c) as saldo,
  (select c.cargos from hot.cuenta(r.id) c) as cargos,
  (select count(*) from hot.fel_documentos f where f.reserva_id = r.id) as docs,
  (select string_agg(f.estado_fiscal || ' ' || f.total || ' ' || to_char(f.creado_en, 'MM-DD HH24:MI'), ' | ') from hot.fel_documentos f where f.reserva_id = r.id) as facturas,
  (select string_agg(e.tipo || ' ' || to_char(e.en, 'MM-DD HH24:MI'), ' | ' order by e.id desc) from (select * from hot.eventos e2 where e2.reserva_id = r.id order by e2.id desc limit 5) e) as eventos,
  (select string_agg(m.tipo || ' ' || m.monto || ' ' || to_char(m.creado_en, 'MM-DD HH24:MI'), ' | ') from hot.movimientos m where m.reserva_id = r.id) as movs
from hot.reservas r join hot.habitaciones h on h.id = r.habitacion_id
where r.estado = 'en_casa' and r.ultima_noche < current_date - 1
order by h.codigo;
