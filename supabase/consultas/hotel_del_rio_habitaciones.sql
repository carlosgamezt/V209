-- Solo lectura: hoteles, módulos, tipos y habitaciones de la empresa Hotel Del Río (sin datos personales).
select json_build_object(
 'empresas',(select json_agg(json_build_object('id',e.id,'nombre',e.nombre_comercial)) from core.empresas e where e.nombre_comercial ilike '%del r%o%'),
 'hoteles',(select json_agg(json_build_object('id',h.id,'empresa_id',h.empresa_id,'nombre',h.nombre)) from hot.hoteles h where h.empresa_id in (select id from core.empresas where nombre_comercial ilike '%del r%o%')),
 'modulos',(select json_agg(json_build_object('id',m.id,'hotel_id',m.hotel_id,'nombre',m.nombre,'niveles',m.niveles,'activo',m.activo)) from hot.modulos m where m.empresa_id in (select id from core.empresas where nombre_comercial ilike '%del r%o%')),
 'tipos',(select json_agg(json_build_object('id',t.id,'hotel_id',t.hotel_id,'codigo',t.codigo,'nombre',t.nombre,'capacidad',t.capacidad,'precio',t.precio_base,'activo',t.activo)) from hot.tipos_habitacion t where t.empresa_id in (select id from core.empresas where nombre_comercial ilike '%del r%o%')),
 'habitaciones',(select json_agg(json_build_object('id',x.id,'hotel_id',x.hotel_id,'codigo',x.codigo,'nivel',x.nivel,'modulo_id',x.modulo_id,'tipo_id',x.tipo_id,'tipo',x.tipo,'estado',x.estado) order by x.codigo) from hot.habitaciones x where x.empresa_id in (select id from core.empresas where nombre_comercial ilike '%del r%o%')),
 'reservas',(select count(*) from hot.reservas r where r.empresa_id in (select id from core.empresas where nombre_comercial ilike '%del r%o%'))
) as r;
