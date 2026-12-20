-- NEXA Restaurantes: para cada administrador maestro activo (sin correos ni ids), sus empresas, el estado del módulo restaurante y sus roles de restaurante. Solo lectura.
select jsonb_build_object(
  'maestros', (select count(*) from core.plataforma_admins where activo and nivel = 'maestro'),
  'empresas_con_restaurante', (select coalesce(jsonb_agg(jsonb_build_object('empresa', e.nombre_comercial, 'estado', em.estado, 'origen', em.origen, 'activado', em.activado_en)), '[]'::jsonb)
     from core.empresa_modulos em join core.empresas e on e.id = em.empresa_id where em.modulo = 'restaurante'),
  'config_res', (select count(*) from res.config),
  'maestro_en_empresas', (select coalesce(jsonb_agg(x order by x ->> 'empresa'), '[]'::jsonb) from (
     select jsonb_build_object('maestro', dense_rank() over (order by pa.user_id), 'empresa', e.nombre_comercial, 'membresia', m.estado,
       'modulo_restaurante', (select em.estado from core.empresa_modulos em where em.empresa_id = e.id and em.modulo = 'restaurante'),
       'roles_restaurante', (select coalesce(jsonb_agg(r.codigo), '[]'::jsonb) from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = e.id and mr.user_id = m.user_id and r.modulo = 'restaurante'),
       'otros_roles', (select coalesce(jsonb_agg(r.modulo || '.' || r.codigo), '[]'::jsonb) from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = e.id and mr.user_id = m.user_id and r.modulo <> 'restaurante')) as x
     from core.plataforma_admins pa join core.membresias m on m.user_id = pa.user_id join core.empresas e on e.id = m.empresa_id
     where pa.activo and pa.nivel = 'maestro') q)
) as restaurante_mi_rol;
