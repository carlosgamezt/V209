-- Reversión de C24 (crear empresa desde la app + grupos): quita api.creador_empresa_nueva y api.creador_grupo_guardar y devuelve api.creador_empresas a su forma de C23.
-- core.grupos y core.empresas.grupo_id QUEDAN (inertes, sin funciones que los usen) para no perder qué empresas estaban unidas; las empresas creadas desde la app son empresas
-- normales (auditadas con 'empresa_creada', desde 'app') y no se borran.
begin;
set local lock_timeout = '5s';
drop function if exists api.creador_empresa_nueva(text, text, text, text, uuid, text);
drop function if exists api.creador_grupo_guardar(uuid, text, uuid[]);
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
revoke all on function api.creador_empresas(text) from public, anon, authenticated;
grant execute on function api.creador_empresas(text) to authenticated;
select jsonb_build_object('reversion_c24', 'ok', 'quedan', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname in ('creador_empresa_nueva', 'creador_grupo_guardar')),
  'creador_empresas_c23', (select position('grupo' in prosrc) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname = 'creador_empresas'));
commit;
