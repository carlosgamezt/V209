-- NEXA Restaurantes R02 (10-dic-2026, pedido de Carlos para la demostración): carta y salón de «Los Fratelli».
-- Solo AGREGA: productos que aún no existen (por nombre) y 12 mesas si la empresa no tiene ninguna. No cambia ni borra nada; repetirlo no duplica.
-- Precio = punto medio redondeado del rango que dio Carlos (se cambia en Carta). Comida → Cocina; bebidas → Barra.
begin;
do $r02$
declare e uuid; n int; p int := 0; m int := 0;
begin
  select count(*) into n from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo' where em.nombre_comercial = 'Los Fratelli';
  if n <> 1 then raise notice 'R02: Los Fratelli con restaurante activo no es única (%), no se carga nada', n; return; end if;
  select em.id into e from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo' where em.nombre_comercial = 'Los Fratelli';
  insert into res.config (empresa_id) values (e) on conflict (empresa_id) do nothing;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion, modificadores, orden)
  select e, x.nombre, x.categoria, x.precio, x.estacion, x.mods::jsonb, x.orden
  from (values
    ('Pizza de pepperoni','Pizzas',85,'cocina','[]',1),
    ('Pizza hawaiana','Pizzas',85,'cocina','[]',2),
    ('Pizza de jamón y queso','Pizzas',80,'cocina','[]',3),
    ('Pizza vegetariana','Pizzas',80,'cocina','[]',4),
    ('Pizza de la casa','Pizzas',100,'cocina','[]',5),
    ('Lasaña de carne','Pastas',60,'cocina','[]',6),
    ('Lasaña de pollo','Pastas',60,'cocina','[]',7),
    ('Espagueti a la boloñesa','Pastas',55,'cocina','[]',8),
    ('Espagueti Alfredo','Pastas',60,'cocina','[]',9),
    ('Pechuga a la plancha','Platos fuertes',65,'cocina','[["Acompañamiento","Papas fritas","Ensalada","Arroz"]]',10),
    ('Lomito a la plancha','Platos fuertes',95,'cocina','[["Término","Medio","Tres cuartos","Bien cocido"],["Acompañamiento","Papas fritas","Ensalada","Arroz"]]',11),
    ('Desayuno típico','Desayunos',40,'cocina','[["Huevos","Estrellados","Revueltos","Rancheros"]]',12),
    ('Limonada','Bebidas',15,'barra','[["Tipo","Natural","Con soda"]]',13),
    ('Gaseosas','Bebidas',12,'barra','[["Sabor","Coca-Cola","Fanta","Sprite"]]',14),
    ('Café','Bebidas',12,'barra','[["Tipo","Americano","Con leche"]]',15),
    ('Postres','Postres',28,'cocina','[["Postre","Pastel de chocolate","Tiramisú","Flan"]]',16)
  ) as x(nombre, categoria, precio, estacion, mods, orden)
  where not exists (select 1 from res.productos pr where pr.empresa_id = e and lower(pr.nombre) = lower(x.nombre));
  get diagnostics p = row_count;
  if not exists (select 1 from res.mesas where empresa_id = e) then
    insert into res.mesas (empresa_id, codigo, zona, sillas, redonda, orden)
    select e, 'M' || g, 'Salón', case when g in (3, 6) then 2 when g = 8 then 6 else 4 end, g in (3, 6), g from generate_series(1, 8) g
    union all select e, 'T' || g, 'Terraza', 4, true, 8 + g from generate_series(1, 4) g;
    get diagnostics m = row_count;
  end if;
  raise notice 'R02: % productos y % mesas agregados a Los Fratelli', p, m;
end $r02$;
select jsonb_build_object('paso', 'restaurante_r02_carta_los_fratelli',
  'productos', (select count(*) from res.productos pr join core.empresas em on em.id = pr.empresa_id where em.nombre_comercial = 'Los Fratelli'),
  'mesas', (select count(*) from res.mesas me join core.empresas em on em.id = me.empresa_id where em.nombre_comercial = 'Los Fratelli')) as restaurante_r02;
commit;
