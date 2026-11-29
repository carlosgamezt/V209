-- NEXA CORE · C13 · API del PANEL MAESTRO (api.pla_*): lecturas ligeras paginadas y agregadas en PostgreSQL (nunca volcar tablas al cliente) y escrituras de plataforma auditadas y con revocación de accesos.
-- Lecturas: administrador de plataforma (maestro o soporte, aal2). Escrituras: solo maestro (aal2). Aditivo e idempotente; no toca NEXA.
begin;

create or replace function api.pla_resumen() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return jsonb_build_object(
    'empresas', jsonb_build_object('total', (select count(*) from core.empresas), 'por_estado', coalesce((select jsonb_object_agg(estado, n) from (select estado, count(*) n from core.empresas group by estado) x), '{}'::jsonb)),
    'personas', jsonb_build_object('perfiles', (select count(*) from core.perfiles), 'inactivos', (select count(*) from core.perfiles where not activo), 'membresias_activas', (select count(*) from core.membresias where estado = 'activa'),
        'con_mfa', (select count(distinct f.user_id) from auth.mfa_factors f where f.status = 'verified'), 'sesiones_vivas', (select count(*) from auth.sessions s where s.not_after is null or s.not_after > now())),
    'suscripciones', jsonb_build_object('por_estado', coalesce((select jsonb_object_agg(estado, n) from (select estado, count(*) n from core.suscripciones group by estado) x), '{}'::jsonb),
        'en_prueba', (select count(*) from core.suscripciones where estado = 'prueba'),
        'vencen_en_30_dias', (select count(*) from core.suscripciones where estado in ('prueba', 'activa') and vence_en is not null and vence_en <= now() + interval '30 days' and vence_en > now()),
        'vencidas_en_gracia_o_sin_renovar', (select count(*) from core.suscripciones where estado in ('prueba', 'activa') and vence_en is not null and vence_en <= now())),
    'modulos', jsonb_build_object('catalogo', (select count(*) from core.modulos where estado <> 'retirado'),
        'activaciones_por_estado', coalesce((select jsonb_object_agg(estado, n) from (select estado, count(*) n from core.empresa_modulos group by estado) x), '{}'::jsonb),
        'aprovisionamientos_pendientes', (select count(*) from core.aprovisionamientos where estado in ('pendiente', 'en_proceso')), 'aprovisionamientos_fallidos', (select count(*) from core.aprovisionamientos where estado = 'fallido')),
    'seguridad', jsonb_build_object('admins_plataforma', (select count(*) from core.plataforma_admins where activo), 'claves_de_modulo_activas', (select count(*) from core.modulo_claves where estado = 'activa'),
        'concesiones_activas', (select count(*) from core.concesiones where estado = 'activa' and expira_en > now()), 'pases_24h', (select count(*) from core.pases where emitido_en > now() - interval '24 hours'),
        'accesos_revocados_7d', (select count(*) from core.auditoria where accion = 'accesos_revocados' and ocurrido_en > now() - interval '7 days')),
    'auditoria_24h', (select count(*) from core.auditoria where ocurrido_en > now() - interval '24 hours'),
    'generado_en', now());
end $$;

create or replace function api.pla_usuarios_listar(p_buscar text default null, p_limite int default 50, p_despues uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (
    select pf.user_id as id, pf.nombre, lower(u.email) as email, pf.activo,
      (select count(*) from core.membresias m where m.user_id = pf.user_id and m.estado = 'activa') as empresas,
      exists (select 1 from core.plataforma_admins a where a.user_id = pf.user_id and a.activo) as es_plataforma,
      exists (select 1 from auth.mfa_factors f where f.user_id = pf.user_id and f.status = 'verified') as mfa
    from core.perfiles pf join auth.users u on u.id = pf.user_id
    where (p_buscar is null or u.email ilike '%' || p_buscar || '%' or pf.nombre ilike '%' || p_buscar || '%') and (p_despues is null or pf.user_id > p_despues)
    order by pf.user_id limit least(greatest(coalesce(p_limite, 50), 1), 200)) x), '[]'::jsonb);
end $$;

create or replace function api.pla_usuario_detalle(p_user uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return (select jsonb_build_object('id', pf.user_id, 'nombre', pf.nombre, 'email', lower(u.email), 'activo', pf.activo, 'creado_en', pf.creado_en,
      'plataforma', (select a.nivel from core.plataforma_admins a where a.user_id = pf.user_id and a.activo),
      'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = pf.user_id and f.status = 'verified'),
      'sesiones_vivas', (select count(*) from auth.sessions s where s.user_id = pf.user_id and (s.not_after is null or s.not_after > now())),
      'membresias', coalesce((select jsonb_agg(jsonb_build_object('empresa_id', m.empresa_id, 'empresa', e.nombre_comercial, 'estado', m.estado, 'origen', m.origen,
          'roles', coalesce((select jsonb_agg(r.modulo || '.' || r.codigo order by r.modulo, r.codigo) from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = m.empresa_id and mr.user_id = m.user_id), '[]'::jsonb)) order by e.nombre_comercial)
          from core.membresias m join core.empresas e on e.id = m.empresa_id where m.user_id = pf.user_id), '[]'::jsonb))
    from core.perfiles pf join auth.users u on u.id = pf.user_id where pf.user_id = p_user);
end $$;

create or replace function api.pla_usuario_estado(p_user uuid, p_activo boolean, p_motivo text default null) returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid; e uuid;
begin
  actor := core.exigir_plataforma(true);
  if p_user = actor and not p_activo then raise exception 'CORE_NO_DESACTIVARSE' using errcode = '22023'; end if;
  update core.perfiles set activo = p_activo where user_id = p_user;
  if not found then raise exception 'CORE_PERSONA_INEXISTENTE' using errcode = '22023'; end if;
  perform core.auditar(null, 'persona_estado_cambiado', 'perfil', p_user::text, null, jsonb_build_object('activo', p_activo, 'motivo', p_motivo));
  if not p_activo then for e in select m.empresa_id from core.membresias m where m.user_id = p_user loop perform core.revocar_concesiones(e, p_user, null, 'persona_desactivada'); end loop; end if;
end $$;

create or replace function api.pla_miembros_listar(p_empresa uuid, p_buscar text default null, p_limite int default 50, p_despues uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.user_id) from (
    select m.user_id, pf.nombre, lower(u.email) as email, m.estado, m.origen, m.alcance,
      coalesce((select jsonb_agg(r.modulo || '.' || r.codigo order by r.modulo, r.codigo) from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = m.empresa_id and mr.user_id = m.user_id), '[]'::jsonb) as roles
    from core.membresias m join core.perfiles pf on pf.user_id = m.user_id join auth.users u on u.id = m.user_id
    where m.empresa_id = p_empresa and (p_buscar is null or u.email ilike '%' || p_buscar || '%' or pf.nombre ilike '%' || p_buscar || '%') and (p_despues is null or m.user_id > p_despues)
    order by m.user_id limit least(greatest(coalesce(p_limite, 50), 1), 200)) x), '[]'::jsonb);
end $$;

create or replace function api.pla_miembro_roles_asignar(p_empresa uuid, p_user uuid, p_roles jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare ids uuid[]; x uuid; antes jsonb;
begin
  perform core.exigir_plataforma(true);
  if not exists (select 1 from core.membresias where empresa_id = p_empresa and user_id = p_user) then raise exception 'CORE_MIEMBRO_INEXISTENTE' using errcode = '22023'; end if;
  ids := core.resolver_roles(p_empresa, p_roles);
  if core.es_propietario(p_empresa, p_user) and core.otros_propietarios(p_empresa, p_user) = 0
     and not exists (select 1 from core.roles r where r.id = any (ids) and r.modulo = 'core' and r.codigo = 'propietario') then raise exception 'CORE_ULTIMO_PROPIETARIO' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(r.modulo || '.' || r.codigo order by r.modulo, r.codigo), '[]'::jsonb) into antes from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = p_empresa and mr.user_id = p_user;
  delete from core.membresia_roles where empresa_id = p_empresa and user_id = p_user;
  foreach x in array ids loop insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, p_user, x) on conflict do nothing; end loop;
  perform core.auditar(p_empresa, 'miembro_roles_cambiados', 'membresia', p_user::text, antes, p_roles, 'plataforma');
  perform core.evento('miembro_roles_cambiados', p_empresa, null, jsonb_build_object('user_id', p_user));
  perform core.revocar_concesiones(p_empresa, p_user, null, 'roles_cambiados');
end $$;

create or replace function api.pla_miembro_estado(p_empresa uuid, p_user uuid, p_estado text) returns void language plpgsql security definer set search_path = '' as $$
declare antes text;
begin
  perform core.exigir_plataforma(true);
  if p_estado not in ('activa', 'suspendida') then raise exception 'CORE_ESTADO_INVALIDO' using errcode = '22023'; end if;
  select estado into antes from core.membresias where empresa_id = p_empresa and user_id = p_user for update;
  if not found then raise exception 'CORE_MIEMBRO_INEXISTENTE' using errcode = '22023'; end if;
  if p_estado = 'suspendida' and core.es_propietario(p_empresa, p_user) and core.otros_propietarios(p_empresa, p_user) = 0 then raise exception 'CORE_ULTIMO_PROPIETARIO' using errcode = '22023'; end if;
  update core.membresias set estado = p_estado, actualizado_en = now() where empresa_id = p_empresa and user_id = p_user;
  perform core.auditar(p_empresa, 'miembro_estado_cambiado', 'membresia', p_user::text, to_jsonb(antes), to_jsonb(p_estado), 'plataforma');
  perform core.evento('miembro_estado_cambiado', p_empresa, null, jsonb_build_object('user_id', p_user, 'estado', p_estado));
  perform core.revocar_concesiones(p_empresa, p_user, null, 'estado_cambiado');
end $$;

create or replace function api.pla_invitar(p_empresa uuid, p_email text, p_roles jsonb default '[]'::jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid; iid uuid;
begin
  u := core.exigir_plataforma(true);
  if not exists (select 1 from core.empresas where id = p_empresa and estado = 'activa') then raise exception 'CORE_EMPRESA_INACTIVA' using errcode = '22023'; end if;
  perform core.resolver_roles(p_empresa, p_roles);   -- valida los roles (módulo vigente, existencia)
  insert into core.invitaciones (empresa_id, email, roles, invitado_por, expira_en) values (p_empresa, lower(btrim(p_email)), coalesce(p_roles, '[]'::jsonb), u, now() + make_interval(days => core.param('invitacion_dias')::int)) returning id into iid;
  perform core.auditar(p_empresa, 'invitacion_creada', 'invitacion', iid::text, null, jsonb_build_object('roles', p_roles), 'plataforma');
  return iid;
end $$;

create or replace function api.pla_roles_listar(p_modulo text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'modulo', r.modulo, 'codigo', r.codigo, 'nombre', r.nombre, 'sistema', r.sistema,
      'permisos', coalesce((select jsonb_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp where rp.rol_id = r.id), '[]'::jsonb),
      'personas', (select count(*) from core.membresia_roles mr where mr.rol_id = r.id)) order by r.modulo, r.codigo)
    from core.roles r where r.empresa_id is null and (p_modulo is null or r.modulo = p_modulo)), '[]'::jsonb);
end $$;

create or replace function api.pla_permisos_listar(p_modulo text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(jsonb_build_object('modulo', p.modulo, 'codigo', p.codigo, 'descripcion', p.descripcion, 'sensible', p.sensible, 'solo_plataforma', p.solo_plataforma) order by p.modulo, p.codigo) from core.permisos p where p_modulo is null or p.modulo = p_modulo), '[]'::jsonb);
end $$;

create or replace function api.pla_planes_listar() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(jsonb_build_object('codigo', pl.codigo, 'nombre', pl.nombre, 'periodo', pl.periodo, 'precio_centavos', pl.precio_centavos, 'moneda', pl.moneda, 'activo', pl.activo, 'limites', pl.limites,
      'modulos', coalesce((select jsonb_agg(pm.modulo order by pm.modulo) from core.plan_modulos pm where pm.plan_codigo = pl.codigo), '[]'::jsonb),
      'empresas', (select count(*) from core.suscripciones s where s.plan_codigo = pl.codigo and s.estado in ('prueba', 'activa'))) order by pl.codigo) from core.planes pl), '[]'::jsonb);
end $$;

create or replace function api.pla_suscripciones_listar(p_estado text default null, p_vencen_en_dias int default null, p_limite int default 50, p_despues uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (
    select s.id, s.empresa_id, e.nombre_comercial as empresa, s.plan_codigo, s.estado, s.inicia_en, s.vence_en, s.renueva,
      case when s.vence_en is null then null else (s.vence_en::date - now()::date) end as dias_restantes
    from core.suscripciones s join core.empresas e on e.id = s.empresa_id
    where (p_estado is null or s.estado = p_estado) and (p_vencen_en_dias is null or (s.estado in ('prueba', 'activa') and s.vence_en is not null and s.vence_en <= now() + make_interval(days => p_vencen_en_dias))) and (p_despues is null or s.id > p_despues)
    order by s.id limit least(greatest(coalesce(p_limite, 50), 1), 200)) x), '[]'::jsonb);
end $$;

create or replace function api.pla_modulos_estado() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(jsonb_build_object('modulo', m.codigo, 'nombre', m.nombre, 'estado', m.estado, 'hospedaje', m.hospedaje, 'esquema', m.esquema, 'version_api', m.version_api, 'aprovisionable', m.aprovisionable, 'recursos', m.recursos,
      'activaciones', coalesce((select jsonb_object_agg(estado, n) from (select em.estado, count(*) n from core.empresa_modulos em where em.modulo = m.codigo group by em.estado) x), '{}'::jsonb),
      'aprovisionamientos', coalesce((select jsonb_object_agg(estado, n) from (select a.estado, count(*) n from core.aprovisionamientos a where a.modulo = m.codigo group by a.estado) y), '{}'::jsonb),
      'claves_activas', (select count(*) from core.modulo_claves c where c.modulo = m.codigo and c.estado = 'activa'),
      'permisos', (select count(*) from core.permisos p where p.modulo = m.codigo), 'roles', (select count(*) from core.roles r where r.modulo = m.codigo and r.empresa_id is null)) order by m.codigo) from core.modulos m), '[]'::jsonb);
end $$;

create or replace function api.pla_aprovisionamientos_listar(p_estado text default null, p_limite int default 50) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.creado_en desc) from (
    select a.id, a.empresa_id, e.nombre_comercial as empresa, a.modulo, a.accion, a.estado, a.intentos, left(a.ultimo_error, 300) as ultimo_error, a.creado_en, a.completado_en
    from core.aprovisionamientos a join core.empresas e on e.id = a.empresa_id where p_estado is null or a.estado = p_estado
    order by a.creado_en desc limit least(greatest(coalesce(p_limite, 50), 1), 200)) x), '[]'::jsonb);
end $$;

create or replace function api.pla_aprovisionamiento_reintentar(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare a core.aprovisionamientos%rowtype;
begin
  perform core.exigir_plataforma(true);
  select * into a from core.aprovisionamientos where id = p_id for update;
  if not found then raise exception 'CORE_APROVISIONAMIENTO_INEXISTENTE' using errcode = '22023'; end if;
  if a.estado <> 'fallido' then raise exception 'CORE_APROVISIONAMIENTO_NO_FALLIDO' using errcode = '22023'; end if;
  update core.aprovisionamientos set estado = 'pendiente', intentos = 0, tomado_en = null where id = p_id;
  update core.empresa_modulos set estado = 'solicitado', actualizado_en = now() where empresa_id = a.empresa_id and modulo = a.modulo and estado = 'error' and a.accion = 'activar';
  perform core.auditar(a.empresa_id, 'aprovisionamiento_reintentado', 'aprovisionamiento', p_id::text, null, jsonb_build_object('modulo', a.modulo, 'accion', a.accion), 'plataforma');
end $$;

create or replace function api.pla_seguridad() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return jsonb_build_object(
    'admins', coalesce((select jsonb_agg(jsonb_build_object('user_id', a.user_id, 'email', lower(u.email), 'nivel', a.nivel, 'activo', a.activo, 'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = a.user_id and f.status = 'verified')) order by a.creado_en) from core.plataforma_admins a join auth.users u on u.id = a.user_id), '[]'::jsonb),
    'claves_de_modulo', coalesce((select jsonb_agg(jsonb_build_object('modulo', c.modulo, 'kid', c.kid, 'estado', c.estado, 'vence_en', c.vence_en, 'creada_en', c.creada_en) order by c.modulo, c.kid) from core.modulo_claves c), '[]'::jsonb),
    'concesiones_activas_por_modulo', coalesce((select jsonb_object_agg(modulo, n) from (select modulo, count(*) n from core.concesiones where estado = 'activa' and expira_en > now() group by modulo) x), '{}'::jsonb),
    'pases_24h_por_estado', coalesce((select jsonb_object_agg(estado, n) from (select estado, count(*) n from core.pases where emitido_en > now() - interval '24 hours' group by estado) y), '{}'::jsonb),
    'eventos_de_seguridad_recientes', coalesce((select jsonb_agg(to_jsonb(z) order by z.id desc) from (select id, ocurrido_en, accion, entidad, origen, empresa_id from core.auditoria
        where accion in ('plataforma_admin_definido', 'accesos_revocados', 'pase_reutilizado', 'pase_de_otro_modulo', 'pase_verificador_incorrecto', 'modulo_clave_registrada', 'modulo_clave_revocada', 'persona_estado_cambiado') order by id desc limit 25) z), '[]'::jsonb),
    'parametros', coalesce((select jsonb_object_agg(clave, valor) from core.parametros where clave in ('plataforma_mfa_obligatoria', 'pase_vida_segundos', 'pase_max_por_minuto', 'concesion_vida_minutos', 'concesion_max_horas', 'nonce_ventana_segundos')), '{}'::jsonb));
end $$;

create or replace function api.pla_accesos_revocar(p_empresa uuid, p_user uuid default null, p_modulo text default null, p_motivo text default 'revocacion_manual') returns int language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma(true);
  return core.revocar_concesiones(p_empresa, p_user, p_modulo, left(coalesce(p_motivo, 'revocacion_manual'), 100));
end $$;

create or replace function api.pla_consumo() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return jsonb_build_object(
    'base_de_datos_mb', pg_database_size(current_database()) / 1048576,
    'por_esquema_mb', coalesce((select jsonb_object_agg(nspname, mb) from (select n.nspname, round(sum(pg_total_relation_size(c.oid)) / 1048576.0, 2) mb from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'r' and (n.nspname in ('core', 'public') or n.nspname in (select esquema from core.modulos where esquema is not null)) group by n.nspname) x), '{}'::jsonb),
    'tablas_mayores', coalesce((select jsonb_agg(to_jsonb(t) order by t.kb desc) from (select n.nspname || '.' || c.relname as tabla, (pg_total_relation_size(c.oid) / 1024) as kb, c.reltuples::bigint as filas_aprox
        from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and (n.nspname = 'core' or n.nspname in (select esquema from core.modulos where esquema is not null and esquema <> 'public')) order by pg_total_relation_size(c.oid) desc limit 10) t), '[]'::jsonb),
    'conteos', jsonb_build_object('personas_auth', (select count(*) from auth.users), 'sesiones_vivas', (select count(*) from auth.sessions s where s.not_after is null or s.not_after > now()), 'empresas', (select count(*) from core.empresas),
        'membresias', (select count(*) from core.membresias), 'auditoria_total', (select count(*) from core.auditoria), 'auditoria_30d', (select count(*) from core.auditoria where ocurrido_en > now() - interval '30 days'),
        'eventos_total', (select count(*) from core.eventos), 'pases_total', (select count(*) from core.pases), 'concesiones_total', (select count(*) from core.concesiones), 'nonces', (select count(*) from core.nonces)),
    'por_empresa_top', coalesce((select jsonb_agg(to_jsonb(q) order by q.miembros desc) from (select e.id, e.nombre_comercial, (select count(*) from core.membresias m where m.empresa_id = e.id) as miembros,
        (select count(*) from core.auditoria a where a.empresa_id = e.id and a.ocurrido_en > now() - interval '30 days') as auditoria_30d from core.empresas e order by 3 desc limit 10) q), '[]'::jsonb),
    'nota', 'El egress y las peticiones HTTP los contabiliza Supabase (Dashboard → Usage); aquí se muestra lo que CORE y la base pueden medir.',
    'generado_en', now());
end $$;

create or replace function api.pla_parametros_listar() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(jsonb_build_object('clave', p.clave, 'valor', p.valor, 'descripcion', p.descripcion, 'actualizado_en', p.actualizado_en) order by p.clave) from core.parametros p), '[]'::jsonb);
end $$;

create or replace function api.pla_empresa_ficha(p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return (select jsonb_build_object('empresa', to_jsonb(e),
    'suscripcion', (select to_jsonb(s) || jsonb_build_object('dias_restantes', case when s.vence_en is null then null else s.vence_en::date - now()::date end) from core.suscripciones s where s.empresa_id = e.id and s.estado in ('prueba', 'activa')),
    'modulos', coalesce((select jsonb_agg(jsonb_build_object('modulo', em.modulo, 'estado', em.estado, 'origen', em.origen, 'vigente', core.modulo_vigente(e.id, em.modulo), 'hospedaje', m.hospedaje, 'activado_en', em.activado_en) order by em.modulo)
        from core.empresa_modulos em join core.modulos m on m.codigo = em.modulo where em.empresa_id = e.id), '[]'::jsonb),
    'miembros', jsonb_build_object('activos', (select count(*) from core.membresias mm where mm.empresa_id = e.id and mm.estado = 'activa'), 'suspendidos', (select count(*) from core.membresias mm where mm.empresa_id = e.id and mm.estado = 'suspendida'),
        'propietarios', (select count(distinct mr.user_id) from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.empresa_id = e.id and r.modulo = 'core' and r.codigo = 'propietario')),
    'invitaciones_pendientes', (select count(*) from core.invitaciones i where i.empresa_id = e.id and i.estado = 'pendiente' and i.expira_en > now()),
    'configuracion', coalesce((select jsonb_agg(jsonb_build_object('ambito', c.ambito, 'modulo', c.modulo, 'clave', c.clave, 'valor', c.valor) order by c.ambito, c.modulo, c.clave) from core.configuracion c where c.empresa_id = e.id), '[]'::jsonb),
    'concesiones_activas', (select count(*) from core.concesiones c where c.empresa_id = e.id and c.estado = 'activa' and c.expira_en > now()))
    from core.empresas e where e.id = p_empresa);
end $$;

-- privilegios mínimos (los mismos que C11) para lo nuevo
do $p$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core', 'api', 'core_sys', 'core_rls') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('api', 'core_rls') loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'core_worker') then
    for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core_sys' loop
      execute format('grant execute on function %s to core_worker', f.sig);
    end loop;
  end if;
end $p$;
revoke all on all tables in schema core from public, anon, authenticated;
commit;
