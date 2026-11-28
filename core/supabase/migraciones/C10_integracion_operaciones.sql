-- NEXA CORE · C10 · integración PROGRESIVA de NEXA Operaciones (producto actual) con CORE.
-- Esta migración NUNCA escribe en pa_docs / pa_profiles / ninguna tabla de NEXA: solo LEE public.pa_profiles y crea el espejo de identidad en CORE (empresa, membresías con origen='operaciones', roles del módulo «operaciones»).
-- Fases: 0 sin cambios en NEXA (solo catálogo) · 1 ensayo: api.pla_integrar_operaciones(false) informa sin escribir · 2 espejo: (true, nombre, propietario) + api.pla_sincronizar_operaciones() · 3 CORE como fuente de verdad (requiere autorización futura; no está en esta migración).
-- Reversible: api.pla_revertir_operaciones() retira el espejo (NEXA no se ve afectado).
begin;
create table if not exists core.integraciones (
  modulo text primary key references core.modulos (codigo), empresa_id uuid not null references core.empresas (id),
  estado text not null default 'espejo' check (estado in ('espejo', 'revertida')), creada_en timestamptz not null default now(), actualizada_en timestamptz not null default now(), resumen jsonb not null default '{}'::jsonb
);
alter table core.integraciones enable row level security;

-- Lectura (solo lectura) de los perfiles actuales de NEXA.
create or replace function core.operaciones_origen() returns table (auth_id uuid, user_id text, rol text, region text, branch text, assigned jsonb) language plpgsql stable security definer set search_path = '' as $$
begin
  if to_regclass('public.pa_profiles') is null then raise exception 'CORE_SIN_PA_PROFILES: no existe public.pa_profiles en este proyecto' using errcode = '22023'; end if;
  return query execute 'select p.auth_id, p.user_id::text, p.role::text, p.region::text, p.branch::text, to_jsonb(p.assigned) from public.pa_profiles p where p.auth_id is not null';
end $$;

create or replace function core.operaciones_sync(p_empresa uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; rid uuid; m core.membresias%rowtype; nuevo jsonb; rol_actual text; nuevos int := 0; camb int := 0; susp int := 0; reac int := 0; sin_rol int := 0; sin_auth int := 0;
begin
  for r in select * from core.operaciones_origen() loop
    if not exists (select 1 from auth.users u where u.id = r.auth_id) then sin_auth := sin_auth + 1; continue; end if;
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
              where m2.empresa_id = p_empresa and m2.origen = 'operaciones' and m2.estado = 'activa' and not exists (select 1 from core.operaciones_origen() o where o.auth_id = m2.user_id) returning m2.user_id)
  select count(*) into susp from s;
  if susp > 0 then perform core.revocar_concesiones(p_empresa, null, 'operaciones', 'baja_en_operaciones'); end if;
  return jsonb_build_object('nuevos', nuevos, 'cambiados', camb, 'suspendidos', susp, 'reactivados', reac, 'sin_rol_mapeado', sin_rol, 'sin_usuario_auth', sin_auth);
end $$;

-- Ensayo (p_aplicar = false: no escribe nada) o aplicación del espejo.
create or replace function core.integrar_operaciones(p_aplicar boolean default false, p_empresa_nombre text default 'Empresa NEXA', p_propietario uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare eid uuid; rs jsonb; ya core.integraciones%rowtype; rolmap jsonb; sin_map jsonb; total int; mapeables int; sin_auth int; rolp uuid;
begin
  select count(*)::int, count(*) filter (where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) and exists (select 1 from auth.users u where u.id = o.auth_id))::int,
         count(*) filter (where not exists (select 1 from auth.users u where u.id = o.auth_id))::int into total, mapeables, sin_auth
  from core.operaciones_origen() o;
  select coalesce(jsonb_object_agg(rol, n), '{}'::jsonb) into rolmap from (select o.rol, count(*) n from core.operaciones_origen() o where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) group by o.rol) x;
  select coalesce(jsonb_object_agg(coalesce(rol, '(vacío)'), n), '{}'::jsonb) into sin_map from (select o.rol, count(*) n from core.operaciones_origen() o where not exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = o.rol) group by o.rol) x;
  select * into ya from core.integraciones where modulo = 'operaciones';
  rs := jsonb_build_object('aplicar', p_aplicar, 'perfiles_en_nexa', total, 'integrables', mapeables, 'sin_usuario_auth', sin_auth, 'por_rol', rolmap, 'roles_sin_mapeo', sin_map, 'estado_actual', coalesce(ya.estado, 'sin_integrar'));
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

create or replace function core.revertir_integracion_operaciones() returns jsonb language plpgsql security definer set search_path = '' as $$
declare i core.integraciones%rowtype; n int;
begin
  select * into i from core.integraciones where modulo = 'operaciones' and estado = 'espejo' for update;
  if not found then raise exception 'CORE_SIN_INTEGRACION_ACTIVA' using errcode = '22023'; end if;
  perform core.revocar_concesiones(i.empresa_id, null, 'operaciones', 'integracion_revertida');
  delete from core.membresias where empresa_id = i.empresa_id and origen = 'operaciones';
  get diagnostics n = row_count;
  delete from core.membresia_roles mr using core.roles ro where ro.id = mr.rol_id and ro.modulo = 'operaciones' and mr.empresa_id = i.empresa_id;
  update core.membresias set alcance = alcance - 'operaciones' where empresa_id = i.empresa_id;
  update core.empresa_modulos set estado = 'desactivado', desactivado_en = now(), actualizado_en = now() where empresa_id = i.empresa_id and modulo = 'operaciones';
  update core.integraciones set estado = 'revertida', actualizada_en = now() where modulo = 'operaciones';
  perform core.auditar(i.empresa_id, 'operaciones_integracion_revertida', 'integracion', 'operaciones', null, jsonb_build_object('membresias_retiradas', n));
  perform core.evento('operaciones_integrada', i.empresa_id, 'operaciones', jsonb_build_object('fase', 'revertida'));
  return jsonb_build_object('membresias_retiradas', n, 'empresa_id', i.empresa_id);
end $$;

create or replace function api.pla_integrar_operaciones(p_aplicar boolean default false, p_empresa_nombre text default 'Empresa NEXA', p_propietario uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform core.exigir_plataforma(true); return core.integrar_operaciones(p_aplicar, p_empresa_nombre, p_propietario); end $$;
create or replace function api.pla_sincronizar_operaciones() returns jsonb language plpgsql security definer set search_path = '' as $$
declare i core.integraciones%rowtype; r jsonb;
begin
  perform core.exigir_plataforma(true);
  select * into i from core.integraciones where modulo = 'operaciones' and estado = 'espejo';
  if not found then raise exception 'CORE_SIN_INTEGRACION_ACTIVA' using errcode = '22023'; end if;
  r := core.operaciones_sync(i.empresa_id);
  update core.integraciones set resumen = i.resumen || jsonb_build_object('ultima_sincronizacion', r), actualizada_en = now() where modulo = 'operaciones';
  perform core.auditar(i.empresa_id, 'operaciones_sincronizada', 'integracion', 'operaciones', null, r);
  return r;
end $$;
create or replace function api.pla_revertir_operaciones() returns jsonb language plpgsql security definer set search_path = '' as $$
begin perform core.exigir_plataforma(true); return core.revertir_integracion_operaciones(); end $$;
commit;
