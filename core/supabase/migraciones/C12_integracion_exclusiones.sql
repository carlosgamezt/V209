-- NEXA CORE · C12 · exclusiones explícitas de la integración de Operaciones (p. ej. un rol propio de NEXA que se conserva intacto y no se sincroniza).
-- La lista vive en core.integracion_exclusiones (por rol o por persona); el ensayo y la sincronización las respetan y las informan aparte. Aditivo e idempotente; no toca NEXA.
begin;
create table if not exists core.integracion_exclusiones (
  modulo text not null check (modulo ~ '^[a-z][a-z0-9_]{1,19}$'), tipo text not null check (tipo in ('rol', 'persona')), valor text not null check (length(valor) between 1 and 80),
  motivo text not null, creada_en timestamptz not null default now(), primary key (modulo, tipo, valor)
);
alter table core.integracion_exclusiones enable row level security;
insert into core.integracion_exclusiones (modulo, tipo, valor, motivo)
select 'operaciones', 'rol', 'r_muzz98k1', 'Rol propio «ROL NUEVO PRUEBA» de NEXA: se conserva intacto en Operaciones y queda fuera de la integración (decisión del propietario, temporal)'
on conflict do nothing;
create or replace function core.operaciones_excluido(p_rol text, p_user text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from core.integracion_exclusiones e where e.modulo = 'operaciones' and ((e.tipo = 'rol' and e.valor = p_rol) or (e.tipo = 'persona' and e.valor = p_user)))
$$;
create or replace function core.operaciones_sync(p_empresa uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; rid uuid; m core.membresias%rowtype; nuevo jsonb; rol_actual text; nuevos int := 0; camb int := 0; susp int := 0; reac int := 0; sin_rol int := 0; sin_auth int := 0; exc int := 0;
begin
  for r in select * from core.operaciones_origen() loop
    if not exists (select 1 from auth.users u where u.id = r.auth_id) then sin_auth := sin_auth + 1; continue; end if;
    if core.operaciones_excluido(r.rol, r.user_id) then exc := exc + 1; continue; end if;   -- excluido por decisión: ni se integra ni se toca
    select id into rid from core.roles where empresa_id is null and modulo = 'operaciones' and codigo = r.rol;
    if rid is null then sin_rol := sin_rol + 1; continue; end if;
    nuevo := jsonb_build_object('user_id', r.user_id, 'region', r.region, 'branch', r.branch, 'assigned', coalesce(r.assigned, 'null'::jsonb));
    insert into core.perfiles (user_id, nombre) values (r.auth_id, r.user_id) on conflict do nothing;
    select * into m from core.membresias where empresa_id = p_empresa and user_id = r.auth_id for update;
    if not found then
      insert into core.membresias (empresa_id, user_id, origen, alcance) values (p_empresa, r.auth_id, 'operaciones', jsonb_build_object('operaciones', nuevo));
      insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, r.auth_id, rid);
      nuevos := nuevos + 1;
    else
      select string_agg(ro.codigo, ',') into rol_actual from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id where mr.empresa_id = p_empresa and mr.user_id = r.auth_id and ro.modulo = 'operaciones';
      if rol_actual is distinct from r.rol or (m.alcance -> 'operaciones') is distinct from nuevo then
        update core.membresias set alcance = m.alcance || jsonb_build_object('operaciones', nuevo), actualizado_en = now() where empresa_id = p_empresa and user_id = r.auth_id;
        delete from core.membresia_roles mr using core.roles ro where ro.id = mr.rol_id and ro.modulo = 'operaciones' and mr.empresa_id = p_empresa and mr.user_id = r.auth_id;
        insert into core.membresia_roles (empresa_id, user_id, rol_id) values (p_empresa, r.auth_id, rid);
        camb := camb + 1;
        perform core.revocar_concesiones(p_empresa, r.auth_id, 'operaciones', 'sincronizacion_operaciones');
      end if;
      if m.estado = 'suspendida' and m.origen = 'operaciones' then
        update core.membresias set estado = 'activa', actualizado_en = now() where empresa_id = p_empresa and user_id = r.auth_id; reac := reac + 1;
      end if;
    end if;
  end loop;
  -- personas del espejo que ya no están en NEXA: se suspenden (nunca se borran) y pierden sus accesos
  with s as (update core.membresias m2 set estado = 'suspendida', actualizado_en = now()
              where m2.empresa_id = p_empresa and m2.origen = 'operaciones' and m2.estado = 'activa' and not exists (select 1 from core.operaciones_origen() o where o.auth_id = m2.user_id and not core.operaciones_excluido(o.rol, o.user_id)) returning m2.user_id)
  select count(*) into susp from s;
  if susp > 0 then perform core.revocar_concesiones(p_empresa, null, 'operaciones', 'baja_en_operaciones'); end if;
  return jsonb_build_object('nuevos', nuevos, 'cambiados', camb, 'suspendidos', susp, 'reactivados', reac, 'sin_rol_mapeado', sin_rol, 'sin_usuario_auth', sin_auth, 'excluidos', exc);
end $$;

create or replace function core.integrar_operaciones(p_aplicar boolean default false, p_empresa_nombre text default 'Empresa NEXA', p_propietario uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare eid uuid; rs jsonb; excl jsonb; ya core.integraciones%rowtype; rolmap jsonb; sin_map jsonb; total int; mapeables int; sin_auth int; rolp uuid;
begin
  select count(*)::int, count(*) filter (where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) and exists (select 1 from auth.users u where u.id = o.auth_id) and not core.operaciones_excluido(o.rol, o.user_id))::int,
         count(*) filter (where not exists (select 1 from auth.users u where u.id = o.auth_id))::int into total, mapeables, sin_auth
  from core.operaciones_origen() o;
  select coalesce(jsonb_object_agg(rol, n), '{}'::jsonb) into rolmap from (select o.rol, count(*) n from core.operaciones_origen() o where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) and not core.operaciones_excluido(o.rol, o.user_id) group by o.rol) x;
  select coalesce(jsonb_object_agg(coalesce(rol, '(vacío)'), n), '{}'::jsonb) into sin_map from (select o.rol, count(*) n from core.operaciones_origen() o where not exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) and not core.operaciones_excluido(o.rol, o.user_id) group by o.rol) x;
  select coalesce(jsonb_object_agg(rol, n), '{}'::jsonb) into excl from (select coalesce(o.rol, '(vacío)') as rol, count(*) n from core.operaciones_origen() o where core.operaciones_excluido(o.rol, o.user_id) group by o.rol) x;
  select * into ya from core.integraciones where modulo = 'operaciones';
  rs := jsonb_build_object('aplicar', p_aplicar, 'perfiles_en_nexa', total, 'integrables', mapeables, 'sin_usuario_auth', sin_auth, 'por_rol', rolmap, 'roles_sin_mapeo', sin_map, 'excluidos_por_decision', excl, 'estado_actual', coalesce(ya.estado, 'sin_integrar'));
  if not p_aplicar then return rs; end if;

  if p_propietario is null or not exists (select 1 from auth.users where id = p_propietario) then raise exception 'CORE_PROPIETARIO_REQUERIDO: indique un usuario existente como propietario de la empresa' using errcode = '22023'; end if;
  if not exists (select 1 from core.modulos where codigo = 'operaciones') then raise exception 'CORE_MODULO_OPERACIONES_NO_REGISTRADO' using errcode = '22023'; end if;
  if ya.modulo is not null then eid := ya.empresa_id;
  else
    insert into core.empresas (nombre_comercial, creado_por) values (p_empresa_nombre, p_propietario) returning id into eid;
    insert into core.integraciones (modulo, empresa_id) values ('operaciones', eid);
  end if;
  update core.integraciones set estado = 'espejo', actualizada_en = now() where modulo = 'operaciones';
  insert into core.empresa_modulos (empresa_id, modulo, estado, origen, activado_en) values (eid, 'operaciones', 'activo', 'manual', now())
  on conflict (empresa_id, modulo) do update set estado = 'activo', origen = 'manual', desactivado_en = null, actualizado_en = now();
  insert into core.perfiles (user_id, nombre) select id, split_part(email, '@', 1) from auth.users where id = p_propietario on conflict do nothing;
  insert into core.membresias (empresa_id, user_id) values (eid, p_propietario) on conflict do nothing;
  select id into rolp from core.roles where empresa_id is null and modulo = 'core' and codigo = 'propietario';
  insert into core.membresia_roles (empresa_id, user_id, rol_id) values (eid, p_propietario, rolp) on conflict do nothing;
  rs := rs || jsonb_build_object('empresa_id', eid) || jsonb_build_object('sincronizacion', core.operaciones_sync(eid));
  update core.integraciones set resumen = rs, actualizada_en = now() where modulo = 'operaciones';
  perform core.auditar(eid, 'operaciones_integrada', 'integracion', 'operaciones', null, rs - 'por_rol');
  perform core.evento('operaciones_integrada', eid, 'operaciones', jsonb_build_object('fase', 'espejo'));
  return rs;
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
