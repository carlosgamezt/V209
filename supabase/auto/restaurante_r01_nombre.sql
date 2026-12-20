-- NEXA Restaurantes R01 (10-dic-2026): el módulo «restaurante» se muestra como «NEXA Restaurantes» (antes «NEXA Mesa»). Solo cambia el nombre en el catálogo; idempotente; no toca datos, permisos ni roles.
begin;
update core.modulos set nombre = 'NEXA Restaurantes' where codigo = 'restaurante' and nombre is distinct from 'NEXA Restaurantes';
select jsonb_build_object('paso', 'restaurante_r01_nombre', 'nombre', (select nombre from core.modulos where codigo = 'restaurante')) as restaurante_r01_nombre;
commit;
