-- NEXA CORE · C23 · EL CREADOR ELIGE EMPRESA AL ENTRAR A CADA APP (decisión de Carlos 11-dic-2026: «si quiero entrar a restaurantes tenga el listado de restaurantes para elegir
-- donde entrar, como soy creador de ellas debo de poder entrar en cualquier momento… también aplica para todas las demás apps»; prototipo aprobado con «Autorizado todo»).
-- Qué hace (2 funciones nuevas, sin tablas nuevas):
--   api.creador_empresas(p_modulo)          → listado de TODAS las empresas con ese módulo (una sola consulta): id, nombre, estado, vigente, usuarios del módulo y si el creador ya tiene rol.
--   api.creador_entrar(p_empresa, p_modulo) → si el creador no tiene rol de ese módulo en esa empresa, le crea la membresía (o la reactiva) y le da el rol de administración del módulo
--                                             (administrador; gerente en Pisos). Queda en core.auditoria de la empresa («creador_entro», origen plataforma).
-- Seguridad: ambas exigen core.exigir_plataforma(true) = administrador MAESTRO de plataforma activo (lo mismo que Dar acceso y el Panel CORE). A cualquier otra cuenta le responden
-- CORE_PLATAFORMA_REQUERIDA. No cambia ninguna política RLS: entrar «como creador» crea una membresía normal, así que las reglas actuales de cada módulo siguen decidiendo qué se ve.
-- SECURITY DEFINER justificado: core.* no es legible ni escribible por authenticated (mismo patrón que C13/C15/C19); cada función valida y audita. Sin permisos para anon.
-- Aditivo e idempotente. Reversión: core/supabase/migraciones/reversion_C23.sql (borra las 2 funciones; las membresías creadas quedan auditadas y se quitan desde el Panel CORE si se desea).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $g$ begin
  if to_regprocedure('core.exigir_plataforma(boolean)') is null or to_regprocedure('core.resolver_roles(uuid,jsonb)') is null or to_regprocedure('core.auditar(uuid,text,text,text,jsonb,jsonb,text)') is null
     or to_regprocedure('core.modulo_vigente(uuid,text)') is null then
    raise exception 'Detenido: falta CORE fase 0 / panel maestro';
  end if;
end $g$;

create or replace function api.creador_empresas(p_modulo text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid; r jsonb;
begin
  u := core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' or not exists (select 1 from core.modulos where codigo = p_modulo) then raise exception 'CORE_MODULO_INEXISTENTE' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'nombre', e.nombre_comercial, 'estado', e.estado, 'modulo_estado', em.estado,
      'vigente', e.estado = 'activa' and core.modulo_vigente(e.id, p_modulo),
      'usuarios', (select count(distinct mr.user_id) from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id join core.membresias m on m.empresa_id = mr.empresa_id and m.user_id = mr.user_id
                   where mr.empresa_id = e.id and ro.modulo = p_modulo and m.estado = 'activa' and mr.user_id <> u),
      'mio', exists (select 1 from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id join core.membresias m on m.empresa_id = mr.empresa_id and m.user_id = mr.user_id
                     where mr.empresa_id = e.id and mr.user_id = u and ro.modulo = p_modulo and m.estado = 'activa'))
    order by (e.estado = 'activa') desc, e.nombre_comercial), '[]'::jsonb)
  into r
  from core.empresa_modulos em join core.empresas e on e.id = em.empresa_id
  where em.modulo = p_modulo and em.estado in ('activo', 'suspendido') and e.estado <> 'baja';
  return r;
end $$;

create or replace function api.creador_entrar(p_empresa uuid, p_modulo text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; cod text; ids uuid[]; est text;
begin
  u := core.exigir_plataforma(true);
  if p_modulo is null or p_modulo = 'core' or not exists (select 1 from core.modulos where codigo = p_modulo) then raise exception 'CORE_MODULO_INEXISTENTE' using errcode = '22023'; end if;
  if not exists (select 1 from core.empresas where id = p_empresa and estado = 'activa') then raise exception 'CORE_EMPRESA_INACTIVA' using errcode = '22023'; end if;
  if not core.modulo_vigente(p_empresa, p_modulo) then raise exception 'CORE_MODULO_NO_VIGENTE: %', p_modulo using errcode = '22023'; end if;
  if exists (select 1 from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id join core.membresias m on m.empresa_id = mr.empresa_id and m.user_id = mr.user_id
             where mr.empresa_id = p_empresa and mr.user_id = u and ro.modulo = p_modulo and m.estado = 'activa') then
    return jsonb_build_object('ok', true, 'ya', true);
  end if;
  select ro.codigo into cod from core.roles ro where ro.modulo = p_modulo and ro.empresa_id is null and ro.codigo in ('administrador', 'gerente')
    order by array_position(array['administrador', 'gerente'], ro.codigo) limit 1;
  if cod is null then raise exception 'CORE_ROL_INEXISTENTE: %.administrador', p_modulo using errcode = '22023'; end if;
  ids := core.resolver_roles(p_empresa, jsonb_build_array(jsonb_build_object('modulo', p_modulo, 'codigo', cod)));
  select estado into est from core.membresias where empresa_id = p_empresa and user_id = u;
  if est is null then
    insert into core.membresias (empresa_id, user_id, invitado_por) values (p_empresa, u, u);
  elsif est <> 'activa' then
    update core.membresias set estado = 'activa', actualizado_en = now() where empresa_id = p_empresa and user_id = u;
  end if;
  insert into core.membresia_roles (empresa_id, user_id, rol_id) select p_empresa, u, x from unnest(ids) x on conflict do nothing;
  perform core.auditar(p_empresa, 'creador_entro', 'membresia', u::text, case when est is null then null else jsonb_build_object('estado', est) end,
    jsonb_build_object('modulo', p_modulo, 'rol', p_modulo || '.' || cod), 'plataforma');
  return jsonb_build_object('ok', true, 'ya', false, 'rol', p_modulo || '.' || cod);
end $$;

revoke all on function api.creador_empresas(text) from public, anon, authenticated;
revoke all on function api.creador_entrar(uuid, text) from public, anon, authenticated;
grant execute on function api.creador_empresas(text) to authenticated;
grant execute on function api.creador_entrar(uuid, text) to authenticated;

select jsonb_build_object('c23', 'ok',
  'funciones', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname in ('creador_empresas', 'creador_entrar') and p.prosecdef
                  and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')),
  'anon_ejecuta', has_function_privilege('anon', 'api.creador_empresas(text)', 'execute') or has_function_privilege('anon', 'api.creador_entrar(uuid,text)', 'execute'),
  'authenticated_ejecuta', has_function_privilege('authenticated', 'api.creador_empresas(text)', 'execute') and has_function_privilege('authenticated', 'api.creador_entrar(uuid,text)', 'execute'));
commit;
