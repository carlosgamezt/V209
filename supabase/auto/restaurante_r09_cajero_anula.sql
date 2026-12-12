-- NEXA Restaurantes R09 (12-dic-2026): el rol de sistema «Cajero» puede anular (permiso comanda.anular: anular cobro, anular o corregir factura, anular un plato enviado). Pedido de Carlos: «El cajero debe poder anular».
-- Aditivo e idempotente: solo agrega el permiso al rol de fábrica (empresa_id null). No toca roles personalizados por empresa, RLS ni datos. Reversión: delete de esa misma fila.
begin;
insert into core.rol_permisos (rol_id, permiso_modulo, permiso_codigo)
select r.id, 'restaurante', 'comanda.anular' from core.roles r
where r.empresa_id is null and r.modulo = 'restaurante' and r.codigo = 'cajero'
  and not exists (select 1 from core.rol_permisos rp where rp.rol_id = r.id and rp.permiso_modulo = 'restaurante' and rp.permiso_codigo = 'comanda.anular');
select jsonb_build_object('paso', 'restaurante_r09_cajero_anula',
  'cajero_anula', exists (select 1 from core.roles r join core.rol_permisos rp on rp.rol_id = r.id where r.empresa_id is null and r.modulo = 'restaurante' and r.codigo = 'cajero' and rp.permiso_codigo = 'comanda.anular')) as restaurante_r09_cajero_anula;
commit;
