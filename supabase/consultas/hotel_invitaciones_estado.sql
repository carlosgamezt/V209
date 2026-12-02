-- Solo lectura: estado de invitaciones y empresas con Hotel (sin correos: solo el dominio y conteos).
select jsonb_build_object(
  'funcion_mis_invitaciones', to_regprocedure('api.mis_invitaciones()') is not null,
  'authenticated_ejecuta', has_function_privilege('authenticated', 'api.mis_invitaciones()', 'execute'),
  'empresas', (select jsonb_agg(jsonb_build_object('empresa', e.nombre_comercial, 'estado', e.estado,
      'hotel', (select em.estado from core.empresa_modulos em where em.empresa_id = e.id and em.modulo = 'hotel'),
      'miembros', (select count(*) from core.membresias m where m.empresa_id = e.id and m.estado = 'activa'),
      'hoteles', (select count(*) from hot.hoteles h where h.empresa_id = e.id),
      'invitaciones', (select coalesce(jsonb_agg(jsonb_build_object('dominio', split_part(i.email, '@', 2), 'usuario_existe', exists (select 1 from auth.users u where lower(u.email) = i.email), 'estado', i.estado, 'vencida', i.expira_en <= now(), 'roles', i.roles, 'hace_min', round(extract(epoch from now() - i.creado_en) / 60)) order by i.creado_en), '[]'::jsonb) from core.invitaciones i where i.empresa_id = e.id and i.creado_en > now() - interval '1 day'))
    order by e.creado_en) from core.empresas e)
) as estado;
