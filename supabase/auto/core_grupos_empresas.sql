-- NEXA CORE · C24 · CREAR EMPRESA DESDE LA APP + GRUPOS DE EMPRESAS DEL MISMO DUEÑO (decisión de Carlos 11-dic-2026: «dame la opción de crear cuando esté dentro de
-- restaurantes… un nuevo restaurante y la opción de unir varios restaurantes por ser del mismo propietario»; prototipo v616 aprobado con «autorizo todo»).
-- Qué agrega:
--   core.grupos                     → tabla nueva (id, nombre). Solo una etiqueta para ordenar el listado del creador: cada empresa sigue separada (su NIT, su carta, su caja, su FEL).
--   core.empresas.grupo_id          → columna nueva opcional (null = sin grupo). Borrar un grupo deja sus empresas «sin grupo».
--   api.creador_empresa_nueva(...)  → crea la empresa, le activa la app (módulo local: queda lista en el acto), le pone el grupo y le da al creador el rol de administración de la app.
--   api.creador_grupo_guardar(...)  → crea/renombra un grupo y define qué empresas lo forman (las que salen quedan sin grupo; un grupo sin empresas se borra).
--   api.creador_empresas(p_modulo)  → igual que C23, ahora también con nit, grupo_id y grupo (mismo arreglo, misma única consulta).
-- El acceso del dueño a todas sus empresas NO se hace aquí: la pantalla usa core-accesos (crear) por empresa con los roles core.propietario + administración de la app.
-- Seguridad: las 3 funciones exigen core.exigir_plataforma(true) = administrador MAESTRO activo. Las tablas de core no son legibles ni escribibles por authenticated/anon (sin cambios de RLS
-- en tablas existentes; core.grupos con RLS activa y sin permisos). SECURITY DEFINER justificado (mismo patrón que C13/C15/C19/C23); cada cambio queda en core.auditoria.
-- Aditivo e idempotente. Reversión: core/supabase/migraciones/reversion_C24.sql (quita las 2 funciones nuevas y devuelve creador_empresas a C23; la tabla y la columna quedan, inertes, para no perder datos).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $g$ begin
  if to_regprocedure('api.creador_entrar(uuid,text)') is null or to_regprocedure('core.solicitar_modulo(uuid,text,text,text)') is null
     or to_regprocedure('core.auditar(uuid,text,text,text,jsonb,jsonb,text)') is null then
    raise exception 'Detenido: falta C23 (creador_entrar) o CORE fase 0';
  end if;
end $g$;

create table if not exists core.grupos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(btrim(nombre)) between 2 and 80),
  creado_por uuid references auth.users (id), creado_en timestamptz not null default now(), actualizado_en timestamptz not null default now()
);
alter table core.grupos enable row level security;
revoke all on core.grupos from public, anon, authenticated;
alter table core.empresas add column if not exists grupo_id uuid references core.grupos (id) on delete set null;
create index if not exists empresas_grupo_idx on core.empresas (grupo_id) where grupo_id is not null;

create or replace function api.creador_empresas(p_modulo text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid; r jsonb;
begin
  u := core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' or not exists (select 1 from core.modulos where codigo = p_modulo) then raise exception 'CORE_MODULO_INEXISTENTE' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'nombre', e.nombre_comercial, 'estado', e.estado, 'modulo_estado', em.estado, 'nit', e.nit, 'grupo_id', e.grupo_id, 'grupo', g.nombre,
      'vigente', e.estado = 'activa' and core.modulo_vigente(e.id, p_modulo),
      'usuarios', (select count(distinct mr.user_id) from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id join core.membresias m on m.empresa_id = mr.empresa_id and m.user_id = mr.user_id
                   where mr.empresa_id = e.id and ro.modulo = p_modulo and m.estado = 'activa' and mr.user_id <> u),
      'mio', exists (select 1 from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id join core.membresias m on m.empresa_id = mr.empresa_id and m.user_id = mr.user_id
                     where mr.empresa_id = e.id and mr.user_id = u and ro.modulo = p_modulo and m.estado = 'activa'))
    order by (e.estado = 'activa') desc, e.nombre_comercial), '[]'::jsonb)
  into r
  from core.empresa_modulos em join core.empresas e on e.id = em.empresa_id left join core.grupos g on g.id = e.grupo_id
  where em.modulo = p_modulo and em.estado in ('activo', 'suspendido') and e.estado <> 'baja';
  return r;
end $$;

create or replace function api.creador_empresa_nueva(p_modulo text, p_nombre text, p_nit text default null, p_razon text default null, p_grupo uuid default null, p_grupo_nombre text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; eid uuid; gid uuid; n text := btrim(coalesce(p_nombre, '')); v_nit text; ent jsonb := null; vig boolean;
begin
  u := core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' or not exists (select 1 from core.modulos where codigo = p_modulo and aprovisionable and estado <> 'retirado') then raise exception 'CORE_MODULO_INEXISTENTE' using errcode = '22023'; end if;
  if length(n) not between 2 and 120 then raise exception 'CORE_NOMBRE_INVALIDO: escribe el nombre (2 a 120 letras)' using errcode = '22023'; end if;
  v_nit := nullif(upper(regexp_replace(coalesce(p_nit, ''), '\s', '', 'g')), '');
  if v_nit = 'CF' then v_nit := null; end if;
  if v_nit is not null and v_nit !~ '^[0-9A-Z-]{2,20}$' then raise exception 'CORE_NIT_INVALIDO: el NIT solo lleva números, letras y guion' using errcode = '22023'; end if;
  if v_nit is not null and exists (select 1 from core.empresas e where e.nit = v_nit and e.estado <> 'baja') then
    raise exception 'CORE_NIT_DUPLICADO: ese NIT ya es de %', (select e.nombre_comercial from core.empresas e where e.nit = v_nit and e.estado <> 'baja' limit 1) using errcode = '23505';
  end if;
  if p_grupo is not null then
    select id into gid from core.grupos where id = p_grupo; if gid is null then raise exception 'CORE_GRUPO_INEXISTENTE' using errcode = '22023'; end if;
  elsif length(btrim(coalesce(p_grupo_nombre, ''))) >= 2 then
    insert into core.grupos (nombre, creado_por) values (left(btrim(p_grupo_nombre), 80), u) returning id into gid;
    perform core.auditar(null, 'grupo_creado', 'grupo', gid::text, null, jsonb_build_object('nombre', btrim(p_grupo_nombre)), 'plataforma');
  end if;
  insert into core.empresas (nombre_comercial, razon_social, nit, creado_por, grupo_id) values (n, nullif(btrim(coalesce(p_razon, '')), ''), v_nit, u, gid) returning id into eid;
  perform core.auditar(eid, 'empresa_creada', 'empresa', eid::text, null, jsonb_build_object('nombre', n, 'modulo', p_modulo, 'grupo', gid, 'desde', 'app'), 'plataforma');
  perform core.evento('empresa_creada', eid, null, jsonb_build_object('nombre', n));
  perform core.solicitar_modulo(eid, p_modulo, 'activar', 'manual');
  vig := core.modulo_vigente(eid, p_modulo);
  if vig then ent := api.creador_entrar(eid, p_modulo); end if;
  return jsonb_build_object('ok', true, 'id', eid, 'nombre', n, 'nit', v_nit, 'grupo_id', gid, 'vigente', vig, 'rol', ent ->> 'rol');
end $$;

create or replace function api.creador_grupo_guardar(p_grupo uuid, p_nombre text, p_empresas uuid[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; gid uuid := p_grupo; nom text := btrim(coalesce(p_nombre, '')); ids uuid[] := coalesce(p_empresas, '{}'::uuid[]); x record; n int;
begin
  u := core.exigir_plataforma(true);
  if exists (select 1 from unnest(ids) i where not exists (select 1 from core.empresas e where e.id = i and e.estado <> 'baja')) then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  if gid is null then
    if cardinality(ids) < 2 then raise exception 'CORE_GRUPO_MINIMO: elige al menos 2 empresas para unirlas' using errcode = '22023'; end if;
    if length(nom) not between 2 and 80 then raise exception 'CORE_NOMBRE_INVALIDO: escribe el nombre del grupo' using errcode = '22023'; end if;
    insert into core.grupos (nombre, creado_por) values (nom, u) returning id into gid;
    perform core.auditar(null, 'grupo_creado', 'grupo', gid::text, null, jsonb_build_object('nombre', nom), 'plataforma');
  else
    perform 1 from core.grupos where id = gid for update; if not found then raise exception 'CORE_GRUPO_INEXISTENTE' using errcode = '22023'; end if;
    if length(nom) between 2 and 80 then
      update core.grupos set nombre = nom, actualizado_en = now() where id = gid and nombre <> nom;
      if found then perform core.auditar(null, 'grupo_renombrado', 'grupo', gid::text, null, jsonb_build_object('nombre', nom), 'plataforma'); end if;
    end if;
  end if;
  for x in select e.id, e.grupo_id from core.empresas e where (e.grupo_id = gid and not (e.id = any (ids))) or (e.id = any (ids) and e.grupo_id is distinct from gid) loop
    update core.empresas set grupo_id = case when x.id = any (ids) then gid else null end, actualizado_en = now() where id = x.id;
    perform core.auditar(x.id, 'empresa_grupo_cambiado', 'empresa', x.id::text, jsonb_build_object('grupo', x.grupo_id),
      jsonb_build_object('grupo', case when x.id = any (ids) then gid end), 'plataforma');
  end loop;
  select count(*) into n from core.empresas where grupo_id = gid;
  if n = 0 then
    delete from core.grupos where id = gid;
    perform core.auditar(null, 'grupo_borrado', 'grupo', gid::text, null, null, 'plataforma');
    return jsonb_build_object('ok', true, 'grupo_id', null, 'empresas', 0);
  end if;
  return jsonb_build_object('ok', true, 'grupo_id', gid, 'empresas', n);
end $$;

revoke all on function api.creador_empresas(text) from public, anon, authenticated;
revoke all on function api.creador_empresa_nueva(text, text, text, text, uuid, text) from public, anon, authenticated;
revoke all on function api.creador_grupo_guardar(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function api.creador_empresas(text) to authenticated;
grant execute on function api.creador_empresa_nueva(text, text, text, text, uuid, text) to authenticated;
grant execute on function api.creador_grupo_guardar(uuid, text, uuid[]) to authenticated;

select jsonb_build_object('c24', 'ok',
  'funciones', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname in ('creador_empresas', 'creador_empresa_nueva', 'creador_grupo_guardar') and p.prosecdef
                  and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')),
  'grupos_rls', (select relrowsecurity from pg_class where oid = 'core.grupos'::regclass),
  'grupos_authenticated', has_table_privilege('authenticated', 'core.grupos', 'select'),
  'columna_grupo', exists (select 1 from information_schema.columns where table_schema = 'core' and table_name = 'empresas' and column_name = 'grupo_id'),
  'anon_ejecuta', has_function_privilege('anon', 'api.creador_empresa_nueva(text,text,text,text,uuid,text)', 'execute') or has_function_privilege('anon', 'api.creador_grupo_guardar(uuid,text,uuid[])', 'execute'),
  'authenticated_ejecuta', has_function_privilege('authenticated', 'api.creador_empresa_nueva(text,text,text,text,uuid,text)', 'execute') and has_function_privilege('authenticated', 'api.creador_grupo_guardar(uuid,text,uuid[])', 'execute'));
commit;
