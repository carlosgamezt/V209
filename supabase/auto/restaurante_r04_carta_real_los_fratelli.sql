-- NEXA Restaurantes R04 (10-dic-2026, Carlos: «Te doy el menú, agrégalo al restaurante Fratelli»): carta REAL de «Los Fratelli» según su menú impreso.
-- 89 productos con su precio y opciones (pizzas: un producto por tamaño con el sabor como opción, porque todos los sabores cuestan igual).
-- Los 16 productos de ejemplo de R02 que no están en el menú real quedan INACTIVOS (no se borran: los cobros anteriores los siguen usando). Se reactivan en Carta.
-- Idempotente: repetirlo deja lo mismo. Comida → Cocina; bebidas → Barra. Helados: el menú no da precio, no se agregan.
begin;
do $r04$
declare e uuid; n int; a int := 0; x int := 0;
begin
  select count(*) into n from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo' where em.nombre_comercial = 'Los Fratelli';
  if n <> 1 then raise notice 'R04: Los Fratelli con restaurante activo no es única (%), no se carga nada', n; return; end if;
  select em.id into e from core.empresas em join core.empresa_modulos mo on mo.empresa_id = em.id and mo.modulo = 'restaurante' and mo.estado = 'activo' where em.nombre_comercial = 'Los Fratelli';
  -- carga administrativa (sin sesión de persona): se suspende SOLO el control de permisos de la carta dentro de esta transacción; el de actualizado_en sigue (sincronización)
  alter table res.productos disable trigger productos_validar;
  update res.productos set activo = false where empresa_id = e and activo and nombre in ('Pizza de pepperoni', 'Pizza hawaiana', 'Pizza de jamón y queso', 'Pizza vegetariana', 'Pizza de la casa', 'Lasaña de carne', 'Lasaña de pollo', 'Espagueti a la boloñesa', 'Espagueti Alfredo', 'Pechuga a la plancha', 'Lomito a la plancha', 'Desayuno típico', 'Limonada', 'Gaseosas', 'Café', 'Postres');
  get diagnostics x = row_count;
  insert into res.productos (empresa_id, nombre, categoria, precio, estacion, modificadores, orden, activo)
  select e, v.nombre, v.categoria, v.precio, v.estacion, v.mods::jsonb, v.orden, true
  from (values
    ('Langosta 1.5 lb','Platos fuertes',249,'cocina','[]',1),
    ('Puyazo importado con camarones','Platos fuertes',199,'cocina','[["Término", "Medio", "Tres cuartos", "Bien cocido"]]',2),
    ('Puyazo importado','Platos fuertes',174,'cocina','[["Término", "Medio", "Tres cuartos", "Bien cocido"]]',3),
    ('Lomito importado','Platos fuertes',174,'cocina','[["Término", "Medio", "Tres cuartos", "Bien cocido"]]',4),
    ('Salmón','Platos fuertes',159,'cocina','[]',5),
    ('Camarones','Platos fuertes',179,'cocina','[["Estilo", "Empanizados", "Agridulce", "A la barbacoa", "Al ajillo"]]',6),
    ('Filete de pollo','Platos fuertes',99,'cocina','[["Estilo", "Empanizado", "A la plancha", "Fundido en queso", "A la barbacoa"]]',7),
    ('Cordon blue de pollo','Platos fuertes',119,'cocina','[]',8),
    ('Alitas de pollo','Alitas',59,'cocina','[["Salsa", "Búfalo", "Barbacoa", "Agridulce"]]',9),
    ('Lasagna de res','Lasagnas',72,'cocina','[]',10),
    ('Lasagna de pollo','Lasagnas',69,'cocina','[]',11),
    ('Lasagna de 3 quesos','Lasagnas',62,'cocina','[]',12),
    ('Lasagna vegetariana','Lasagnas',59,'cocina','[]',13),
    ('Lasagna al pesto gratinada','Lasagnas',59,'cocina','[]',14),
    ('Pasta Cavatini de pollo','Cavatini y Alfredo',79,'cocina','[]',15),
    ('Pasta Cavatini de camarones','Cavatini y Alfredo',99,'cocina','[]',16),
    ('Pasta Alfredo con pollo','Cavatini y Alfredo',99,'cocina','[]',17),
    ('Pasta Alfredo con camarones','Cavatini y Alfredo',149,'cocina','[]',18),
    ('Pasta Alfredo con pollo y camarones','Cavatini y Alfredo',159,'cocina','[]',19),
    ('Pasta salteada con camarones','Pastas salteadas',149,'cocina','[]',20),
    ('Espagueti a la boloñesa','Pastas salteadas',69,'cocina','[]',21),
    ('Espagueti al ajo','Pastas salteadas',69,'cocina','[]',22),
    ('Espagueti a la carbonara con camarones','Pastas salteadas',149,'cocina','[]',23),
    ('Ensalada del chef','Pastas salteadas',89,'cocina','[]',24),
    ('Don Calzzone tradicional','Calzones',59,'cocina','[]',25),
    ('Don Calzzone hawaiana','Calzones',59,'cocina','[]',26),
    ('Pizza grande','Pizzas',179,'cocina','[["Sabor", "Especialidad de la casa", "Margarita", "5 carnes", "Pierna de cerdo BBQ y tocino", "Hawaiana", "Jamón", "Tocino y jamón", "Vegetariana"]]',27),
    ('Pizza mediana','Pizzas',169,'cocina','[["Sabor", "Especialidad de la casa", "Margarita", "5 carnes", "Pierna de cerdo BBQ y tocino", "Hawaiana", "Jamón", "Tocino y jamón", "Vegetariana"]]',28),
    ('Pizza personal','Pizzas',69,'cocina','[["Sabor", "Especialidad de la casa", "Margarita", "5 carnes", "Pierna de cerdo BBQ y tocino", "Hawaiana", "Jamón", "Tocino y jamón", "Vegetariana"]]',29),
    ('Pizza tres quesos y pepperoni grande','Pizzas',189,'cocina','[]',30),
    ('Pizza tres quesos y pepperoni mediana','Pizzas',179,'cocina','[]',31),
    ('Pizza tres quesos y pepperoni personal','Pizzas',79,'cocina','[]',32),
    ('Pizza de camarones grande','Pizzas',229,'cocina','[]',33),
    ('Pizza de camarones mediana','Pizzas',189,'cocina','[]',34),
    ('Hamburguesa simple','Antojitos',54,'cocina','[]',35),
    ('Hamburguesa de pollo','Antojitos',69,'cocina','[]',36),
    ('Hamburguesa Los Fratellos','Antojitos',79,'cocina','[]',37),
    ('Quesoburguesa','Antojitos',64,'cocina','[]',38),
    ('Sándwich de pollo','Antojitos',69,'cocina','[]',39),
    ('Sándwich de jamón y queso','Antojitos',54,'cocina','[]',40),
    ('Nachos con queso','Antojitos',49,'cocina','[]',41),
    ('Nachos con salsa de carne y queso','Antojitos',59,'cocina','[]',42),
    ('Papas fritas con queso','Antojitos',49,'cocina','[]',43),
    ('Papas fritas','Antojitos',39,'cocina','[]',44),
    ('Papas fritas a la boloñesa','Antojitos',59,'cocina','[]',45),
    ('Crepa de chocolate y fresa','Crepas',59,'cocina','[]',46),
    ('Crepa de mora y manzana','Crepas',59,'cocina','[]',47),
    ('Crepa de banano, chocolate y arándano','Crepas',59,'cocina','[]',48),
    ('Crepa de mora y melocotón','Crepas',59,'cocina','[]',49),
    ('Frapuccino','Bebidas frías',34,'barra','[]',50),
    ('Moka frapuccino','Bebidas frías',34,'barra','[]',51),
    ('Polochino','Bebidas frías',36,'barra','[]',52),
    ('Smoothie de fruta fresca','Bebidas frías',32,'barra','[["Fruta", "Papaya", "Piña", "Manzana", "Limón", "Naranja", "Fresa"]]',53),
    ('Smoothie de mango','Bebidas frías',36,'barra','[]',54),
    ('Smoothie de coco','Bebidas frías',36,'barra','[]',55),
    ('Affogato','Bebidas frías',32,'barra','[]',56),
    ('Milk shake','Bebidas frías',36,'barra','[["Sabor", "Vainilla", "Chocolate", "Mixto"]]',57),
    ('Jugo de naranja natural','Bebidas frías',34,'barra','[]',58),
    ('Naranjada con soda','Bebidas frías',26,'barra','[]',59),
    ('Naranjada simple','Bebidas frías',24,'barra','[]',60),
    ('Limonada de los bosques','Bebidas frías',34,'barra','[]',61),
    ('Limonada con soda','Bebidas frías',26,'barra','[]',62),
    ('Limonada simple','Bebidas frías',24,'barra','[]',63),
    ('Rosa de Jamaica','Bebidas frías',24,'barra','[]',64),
    ('Helado con fruta','Bebidas frías',34,'barra','[]',65),
    ('Gaseosa','Bebidas frías',12,'barra','[]',66),
    ('Capuccino','Bebidas calientes',29,'barra','[]',67),
    ('Café americano','Bebidas calientes',26,'barra','[]',68),
    ('Café con leche','Bebidas calientes',24,'barra','[]',69),
    ('Café normal','Bebidas calientes',18,'barra','[]',70),
    ('Café expresso','Bebidas calientes',26,'barra','[]',71),
    ('Mocaccino','Bebidas calientes',29,'barra','[]',72),
    ('Café con Kahlúa','Bebidas calientes',34,'barra','[]',73),
    ('Café latte','Bebidas calientes',29,'barra','[]',74),
    ('Café cubanito','Bebidas calientes',17,'barra','[]',75),
    ('Café bombón','Bebidas calientes',34,'barra','[]',76),
    ('Café macchiato','Bebidas calientes',22,'barra','[]',77),
    ('Chocolate con leche','Bebidas calientes',24,'barra','[]',78),
    ('Chocolate simple','Bebidas calientes',22,'barra','[]',79),
    ('Té','Bebidas calientes',18,'barra','[["Tipo", "Natural", "Manzanilla", "Té verde", "Rosa de Jamaica", "Manzana con canela"]]',80),
    ('Margarita frozen','Bebidas preparadas',59,'barra','[]',81),
    ('Margarita normal','Bebidas preparadas',49,'barra','[]',82),
    ('Michelada Gallo o Corona','Bebidas preparadas',34,'barra','[["Cerveza", "Gallo", "Corona"]]',83),
    ('Michelada Cabro o Monte Carlo','Bebidas preparadas',36,'barra','[["Cerveza", "Cabro", "Monte Carlo"]]',84),
    ('Cerveza Gallo o Corona','Bebidas preparadas',26,'barra','[["Cerveza", "Gallo", "Corona"]]',85),
    ('Cerveza Monte Carlo','Bebidas preparadas',28,'barra','[]',86),
    ('Cerveza Cabro Extra o Reserva','Bebidas preparadas',28,'barra','[["Cerveza", "Cabro Extra", "Cabro Reserva"]]',87),
    ('Copa de vino rojo','Bebidas preparadas',59,'barra','[]',88),
    ('Pichel de bebida','Bebidas preparadas',65,'barra','[["Bebida", "Naranjada", "Limonada", "Rosa de Jamaica", "Gaseosa"]]',89)
  ) as v(nombre, categoria, precio, estacion, mods, orden)
  on conflict (empresa_id, nombre) do update set categoria = excluded.categoria, precio = excluded.precio, estacion = excluded.estacion, modificadores = excluded.modificadores, orden = excluded.orden, activo = true;
  get diagnostics a = row_count;
  alter table res.productos enable trigger productos_validar;
  raise notice 'R04: % productos de la carta real, % de ejemplo inactivos', a, x;
end $r04$;
select jsonb_build_object('paso', 'restaurante_r04_carta_real_los_fratelli',
  'activos', (select count(*) from res.productos pr join core.empresas em on em.id = pr.empresa_id where em.nombre_comercial = 'Los Fratelli' and pr.activo),
  'inactivos', (select count(*) from res.productos pr join core.empresas em on em.id = pr.empresa_id where em.nombre_comercial = 'Los Fratelli' and not pr.activo)) as restaurante_r04;
commit;
