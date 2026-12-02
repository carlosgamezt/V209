-- NEXA CORE · C18 · roles PERSONALIZADOS por empresa: el creador (plataforma maestro + aal2) prende o apaga permisos de un rol de módulo (p. ej. Hotel · Recepción) solo para UNA empresa,
-- y puede restaurar los valores de fábrica. Decisión de Carlos (2026-12-02): solo él edita; los clientes le piden el cambio. Aditivo e idempotente: sin tablas nuevas (core.roles ya admite empresa_id).
-- Mecánica: la primera vez se crea la copia del rol para esa empresa (mismo código y nombre) y sus miembros pasan de la plantilla global a la copia; core.resolver_roles (C05) ya prefiere la copia
-- para invitaciones y asignaciones nuevas. Restaurar devuelve a los miembros a la plantilla y borra la copia. Los roles de CORE (propietario, administrador, lector) no se personalizan.
-- SECURITY DEFINER justificado: core.* no es legible ni escribible por authenticated (mismo patrón que el panel C13/C15); cada función exige core.exigir_plataforma(true), valida y audita.
begin;
create or replace function api.pla_roles_empresa(p_empresa uuid, p_modulo text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' then raise exception 'CORE_ROL_NO_EDITABLE' using errcode = '22023'; end if;
  if not exists (select 1 from core.empresas where id = p_empresa) then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  return jsonb_build_object('modulo', p_modulo, 'vigente', core.modulo_vigente(p_empresa, p_modulo),
    'permisos', coalesce((select jsonb_agg(jsonb_build_object('codigo', p.codigo, 'descripcion', p.descripcion, 'sensible', p.sensible) order by p.codigo)
                          from core.permisos p where p.modulo = p_modulo and not p.solo_plataforma), '[]'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('codigo', g.codigo, 'nombre', g.nombre, 'personalizado', e.id is not null,
        'fabrica', coalesce((select jsonb_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp where rp.rol_id = g.id), '[]'::jsonb),
        'permisos', coalesce((select jsonb_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp where rp.rol_id = coalesce(e.id, g.id)), '[]'::jsonb),
        'personas', (select count(*) from core.membresia_roles mr where mr.empresa_id = p_empresa and mr.rol_id = coalesce(e.id, g.id))) order by g.creado_en, g.codigo)
      from core.roles g left join core.roles e on e.empresa_id = p_empresa and e.modulo = g.modulo and e.codigo = g.codigo
      where g.empresa_id is null and g.modulo = p_modulo), '[]'::jsonb));
end $$;

create or replace function api.pla_rol_personalizar(p_empresa uuid, p_modulo text, p_codigo text, p_permisos text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare g core.roles%rowtype; eid uuid; p text; antes jsonb; despues jsonb;
begin
  perform core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' then raise exception 'CORE_ROL_NO_EDITABLE' using errcode = '22023'; end if;
  if not core.modulo_vigente(p_empresa, p_modulo) then raise exception 'CORE_MODULO_NO_VIGENTE' using errcode = '22023'; end if;
  select * into g from core.roles where empresa_id is null and modulo = p_modulo and codigo = p_codigo;
  if g.id is null then raise exception 'CORE_ROL_INEXISTENTE: %.%', p_modulo, p_codigo using errcode = '22023'; end if;
  foreach p in array coalesce(p_permisos, '{}') loop
    if not exists (select 1 from core.permisos where modulo = p_modulo and codigo = p and not solo_plataforma) then raise exception 'CORE_PERMISO_INEXISTENTE: %', p using errcode = '22023'; end if;
  end loop;
  select id into eid from core.roles where empresa_id = p_empresa and modulo = p_modulo and codigo = p_codigo;
  select coalesce(jsonb_agg(permiso_codigo order by permiso_codigo), '[]'::jsonb) into antes from core.rol_permisos where rol_id = coalesce(eid, g.id);
  if eid is null then
    insert into core.roles (empresa_id, modulo, codigo, nombre, sistema) values (p_empresa, p_modulo, p_codigo, g.nombre, false) returning id into eid;
    insert into core.membresia_roles (empresa_id, user_id, rol_id) select empresa_id, user_id, eid from core.membresia_roles where empresa_id = p_empresa and rol_id = g.id on conflict do nothing;
    delete from core.membresia_roles where empresa_id = p_empresa and rol_id = g.id;
  end if;
  delete from core.rol_permisos where rol_id = eid;
  insert into core.rol_permisos (rol_id, permiso_modulo, permiso_codigo) select distinct eid, p_modulo, x from unnest(coalesce(p_permisos, '{}')) x;
  select coalesce(jsonb_agg(permiso_codigo order by permiso_codigo), '[]'::jsonb) into despues from core.rol_permisos where rol_id = eid;
  perform core.auditar(p_empresa, 'rol_personalizado', 'rol', p_modulo || '.' || p_codigo, jsonb_build_object('permisos', antes), jsonb_build_object('permisos', despues), 'plataforma');
  perform core.revocar_concesiones(p_empresa, null, p_modulo, 'rol_cambiado');
  return jsonb_build_object('rol', p_modulo || '.' || p_codigo, 'personalizado', true, 'permisos', despues);
end $$;

create or replace function api.pla_rol_restaurar(p_empresa uuid, p_modulo text, p_codigo text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare gid uuid; eid uuid; antes jsonb;
begin
  perform core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' then raise exception 'CORE_ROL_NO_EDITABLE' using errcode = '22023'; end if;
  select id into gid from core.roles where empresa_id is null and modulo = p_modulo and codigo = p_codigo;
  if gid is null then raise exception 'CORE_ROL_INEXISTENTE: %.%', p_modulo, p_codigo using errcode = '22023'; end if;
  select id into eid from core.roles where empresa_id = p_empresa and modulo = p_modulo and codigo = p_codigo;
  if eid is null then return jsonb_build_object('rol', p_modulo || '.' || p_codigo, 'personalizado', false); end if;
  select coalesce(jsonb_agg(permiso_codigo order by permiso_codigo), '[]'::jsonb) into antes from core.rol_permisos where rol_id = eid;
  insert into core.membresia_roles (empresa_id, user_id, rol_id) select empresa_id, user_id, gid from core.membresia_roles where empresa_id = p_empresa and rol_id = eid on conflict do nothing;
  delete from core.roles where id = eid;
  perform core.auditar(p_empresa, 'rol_restaurado', 'rol', p_modulo || '.' || p_codigo, jsonb_build_object('permisos', antes), null, 'plataforma');
  perform core.revocar_concesiones(p_empresa, null, p_modulo, 'rol_cambiado');
  return jsonb_build_object('rol', p_modulo || '.' || p_codigo, 'personalizado', false);
end $$;

revoke all on function api.pla_roles_empresa(uuid, text) from public, anon, authenticated;
revoke all on function api.pla_rol_personalizar(uuid, text, text, text[]) from public, anon, authenticated;
revoke all on function api.pla_rol_restaurar(uuid, text, text) from public, anon, authenticated;
grant execute on function api.pla_roles_empresa(uuid, text) to authenticated;
grant execute on function api.pla_rol_personalizar(uuid, text, text, text[]) to authenticated;
grant execute on function api.pla_rol_restaurar(uuid, text, text) to authenticated;
commit;
