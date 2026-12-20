-- NEXA Pisos PI02 (10-dic-2026, pedido de Carlos: «agrégalos, los necesito para pruebas» y «simula tener requerimientos de las demás sucursales»):
-- carga de DEMOSTRACIÓN en las empresas que YA tienen NEXA Pisos activo y aún no tienen productos:
--   · catálogo de ejemplo (Sucursal 1–5, Bodega 1–4, 9 pisos, 6 accesorios, existencias por lote): los mismos datos del botón «Cargar datos de ejemplo»;
--   · requerimientos (traslados de reposición) de las demás sucursales: 4 por preparar y 2 en camino, desde las bodegas hacia Sucursal 2 a 5.
-- pis._ejemplo(empresa) = copia del contenido de pis.cargar_ejemplo sin la comprobación de sesión (solo el servidor la ejecuta); pis.cargar_ejemplo (el botón) no cambia.
-- Aditiva e idempotente: el catálogo solo entra si la empresa no tiene productos; los requerimientos solo si no tiene traslados y tiene los pisos de ejemplo. No toca ventas, cierres, facturas, Restaurantes, Hotel ni NEXA FEL.
begin;
set local lock_timeout = '5s';
do $g$ begin
  if to_regprocedure('pis.cargar_ejemplo(uuid)') is null or to_regclass('pis.traslados') is null then raise exception 'Detenido: PI02 requiere NEXA Pisos PI00'; end if;
end $g$;

create or replace function pis._ejemplo(p_empresa uuid) returns jsonb language plpgsql set search_path = '' as $$
declare i int; u bigint[] := '{}'; b bigint[] := '{}'; v bigint; a jsonb; p jsonb; pid bigint; acc jsonb := '{}'::jsonb; n int := 0; begin
  for i in 1..5 loop
    insert into pis.ubicaciones (empresa_id, codigo, nombre, tipo, orden) values (p_empresa, 'S' || i, 'Sucursal ' || i, 'sucursal', i) on conflict (empresa_id, codigo) do update set nombre = excluded.nombre returning id into v; u := u || v;
  end loop;
  for i in 1..4 loop
    insert into pis.ubicaciones (empresa_id, codigo, nombre, tipo, orden) values (p_empresa, 'B' || i, 'Bodega ' || i, 'bodega', 10 + i) on conflict (empresa_id, codigo) do update set nombre = excluded.nombre returning id into v; b := b || v;
  end loop;
  for a in select * from jsonb_array_elements('[["A1","Pegamento para porcelanato","saco 20 kg",85,3.5],["A2","Pegapiso para cerámica","saco 20 kg",55,4.5],["A3","Boquilla (junta) color a juego","bolsa 2 kg",38,null],["A4","Zócalo a juego 8 × 60 cm","pieza",18,null],["A5","Niveladores (clips y cuñas)","bolsa 100",95,null],["A6","Base de espuma para SPC","rollo 10 m²",120,null]]'::jsonb) loop
    insert into pis.productos (empresa_id, tipo, codigo, nombre, categoria, unidad, precio_unidad, rinde_m2) values (p_empresa, 'accesorio', a ->> 0, a ->> 1, 'Accesorio', a ->> 2, (a ->> 3)::numeric, (a ->> 4)::numeric) returning id into pid;
    acc := acc || jsonb_build_object(a ->> 0, pid);
    insert into pis.existencias (empresa_id, producto_id, ubicacion_id, unidades) select p_empresa, pid, x, case when x = any (b) then 200 else 40 end from unnest(u || b) x;
  end loop;
  for p in select * from jsonb_array_elements('[["PO-6060-CAR","Porcelanato Carrara Blanco","Porcelanato",60,60,1.44,4,32,145,96,0,40,"Brillante rectificado","Piso y pared · interior","A1","carrara"],["CE-2060-ROB","Cerámica Roble Natural","Tipo madera",20,60,1.44,12,24,89,58,10,50,"Mate","Piso · interior","A2","roble"],["CE-4545-GRC","Cerámica Gris Cemento","Cerámica",45,45,2.03,10,30,69,44,0,40,"Mate","Piso · interior","A2","cemento"],["PO-60120-CAL","Porcelanato Calacatta Oro","Porcelanato",60,120,1.44,2,34,235,158,0,20,"Pulido rectificado","Piso y pared · interior","A1","calacatta"],["AZ-3060-BLA","Azulejo Blanco Brillante","Pared",30,60,1.62,9,20,75,47,0,60,"Brillante","Pared · baños y cocinas","A2","azulejo"],["EX-4545-TER","Exterior Terracota Antideslizante","Exterior",45,45,2.03,10,31,79,50,0,30,"Antideslizante R11","Piso · exterior y cocheras","A2","terracota"],["VI-18122-NOG","Vinílico SPC Nogal (click)","Vinílico",18,122,2.2,10,22,165,112,0,20,"Texturizado","Piso · interior, sin pegamento",null,"nogal"],["PO-100-ART","Porcelanato Concreto Ártico","Porcelanato",100,100,3,3,66,199,134,0,30,"Mate rectificado","Piso · interior y comercial","A1","artico"],["CE-3333-HUE","Cerámica Hueso Rústico","Cerámica",33,33,1.53,14,23,49.95,31,0,60,"Rústico","Piso · interior","A2","hueso"]]'::jsonb) loop
    insert into pis.productos (empresa_id, tipo, codigo, nombre, categoria, ancho_cm, largo_cm, m2_caja, piezas_caja, kg_caja, precio_m2, costo_m2, promo, minimo_cajas, acabado, uso, pegamento_id, textura)
    values (p_empresa, 'piso', p ->> 0, p ->> 1, p ->> 2, (p ->> 3)::numeric, (p ->> 4)::numeric, (p ->> 5)::numeric, (p ->> 6)::int, (p ->> 7)::numeric, (p ->> 8)::numeric, (p ->> 9)::numeric, (p ->> 10)::numeric, (p ->> 11)::int, p ->> 12, p ->> 13, (acc ->> (p ->> 14))::bigint, p ->> 15) returning id into pid;
    n := n + 1;
    -- existencias de ejemplo: un lote principal en Sucursal 1, una bodega y algunas sucursales
    insert into pis.existencias (empresa_id, producto_id, ubicacion_id, lote, tono, calibre, unidades) values
      (p_empresa, pid, u[1], '2411', 'A', '1', ((p ->> 6)::int) * (6 + n)), (p_empresa, pid, b[1], '2411', 'A', '1', ((p ->> 6)::int) * (25 + n * 3)),
      (p_empresa, pid, u[2 + n % 4], '2411', 'A', '1', ((p ->> 6)::int) * (3 + n % 4)), (p_empresa, pid, b[1 + n % 4], '2408', 'B', '2', ((p ->> 6)::int) * (10 + n))
    on conflict (producto_id, ubicacion_id, lote, tono, calibre) do update set unidades = pis.existencias.unidades + excluded.unidades;
  end loop;
  return jsonb_build_object('ubicaciones', 9, 'pisos', n, 'accesorios', 6);
end $$;
revoke all on function pis._ejemplo(uuid) from public, anon, authenticated;

-- Requerimientos de demostración: (sucursal destino, bodega origen, código de piso, cajas, estado, motivo)
create or replace function pis._ejemplo_traslados(p_empresa uuid) returns int language plpgsql set search_path = '' as $$
declare r jsonb; ex record; v_dest bigint; v_n int; k int := 0; u int; begin
  perform set_config('pis.op', '1', true);
  if exists (select 1 from pis.traslados where empresa_id = p_empresa) then return 0; end if;
  for r in select * from jsonb_array_elements('[["S2","B1","PO-6060-CAR",6,"prep","Requerimiento Sucursal 2"],["S3","B1","CE-2060-ROB",8,"prep","Requerimiento Sucursal 3"],["S4","B1","PO-60120-CAL",4,"prep","Requerimiento Sucursal 4"],["S5","B1","CE-4545-GRC",10,"prep","Requerimiento Sucursal 5"],["S3","B1","VI-18122-NOG",5,"cam","Requerimiento Sucursal 3"],["S2","B1","AZ-3060-BLA",6,"cam","Requerimiento Sucursal 2"]]'::jsonb) loop
    select id into v_dest from pis.ubicaciones where empresa_id = p_empresa and codigo = r ->> 0;
    select e.id, e.producto_id, e.lote, e.tono, e.calibre, e.unidades, e.apartadas, p.nombre, p.piezas_caja into ex
      from pis.existencias e join pis.productos p on p.id = e.producto_id join pis.ubicaciones b on b.id = e.ubicacion_id
     where e.empresa_id = p_empresa and p.codigo = r ->> 2 and b.codigo = r ->> 1 order by e.unidades desc limit 1;
    if v_dest is null or ex.id is null then continue; end if;
    u := least((r ->> 3)::int * coalesce(ex.piezas_caja, 1), ex.unidades - ex.apartadas);
    if u <= 0 then continue; end if;
    v_n := pis.siguiente(p_empresa, 'traslado');
    insert into pis.traslados (empresa_id, numero, venta_id, origen_id, destino_id, lineas, estado, motivo)
    select p_empresa, v_n, null, e.ubicacion_id, v_dest, jsonb_build_array(jsonb_build_object('producto', ex.producto_id, 'nombre', ex.nombre, 'existencia', ex.id, 'lote', ex.lote, 'tono', ex.tono, 'calibre', ex.calibre, 'unidades', u)), r ->> 4, r ->> 5
      from pis.existencias e where e.id = ex.id;
    -- en camino: ya salió de la bodega (igual que pis.traslado_estado al pasar a «cam»)
    if r ->> 4 = 'cam' then update pis.existencias set unidades = unidades - u where id = ex.id; end if;
    k := k + 1;
  end loop;
  return k;
end $$;
revoke all on function pis._ejemplo_traslados(uuid) from public, anon, authenticated;

do $d$ declare e uuid; begin
  perform set_config('pis.op', '1', true);
  for e in select mo.empresa_id from core.empresa_modulos mo where mo.modulo = 'pisos' and mo.estado = 'activo' loop
    insert into pis.config (empresa_id) values (e) on conflict (empresa_id) do nothing;
    if not exists (select 1 from pis.productos where empresa_id = e) then perform pis._ejemplo(e); end if;
    perform pis._ejemplo_traslados(e);   -- solo si aún no hay traslados y existen los pisos de ejemplo (p. ej. si ya se tocó el botón)
  end loop;
end $d$;

do $v$ declare n int; begin
  select count(*) into n from information_schema.routine_privileges where routine_schema = 'pis' and routine_name in ('_ejemplo', '_ejemplo_traslados') and grantee in ('authenticated', 'anon', 'PUBLIC');
  if n > 0 then raise exception 'DESHECHO: funciones internas de demostración ejecutables por usuarios'; end if;
  if not has_function_privilege('authenticated', 'pis.cargar_ejemplo(uuid)', 'execute') then raise exception 'DESHECHO: cargar_ejemplo dejó de estar disponible'; end if;
end $v$;
commit;

select jsonb_build_object('paso', 'pisos_pi02_demo',
  'empresas_con_pisos', (select count(*) from core.empresa_modulos where modulo = 'pisos' and estado = 'activo'),
  'productos', (select count(*) from pis.productos), 'traslados_por_preparar', (select count(*) from pis.traslados where estado = 'prep'),
  'traslados_en_camino', (select count(*) from pis.traslados where estado = 'cam')) as pisos_pi02;
