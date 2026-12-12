-- NEXA CORE C27 (12-dic-2026): el ENCARGADO del restaurante también crea y administra usuarios de su restaurante (Carlos: «dejémoslo también para encargado la creación de usuarios»).
-- Solo cambia quién cuenta como «gerente» en core.gerente_puede (C26): propietario, restaurante.administrador y ahora restaurante.encargado.
-- Los límites de C26 no cambian: solo cuentas NUEVAS, solo roles de operación (mesero, cocina, bartender, cajero, encargado, lector),
-- nueva contraseña solo a quien tiene únicamente esos roles en esa empresa y en ninguna otra; nunca a dueños, gerentes ni cuentas de plataforma. Todo auditado.
-- Idempotente. Reversión: core/supabase/migraciones/reversion_C27.sql (vuelve a la definición de C26).
begin;
set local lock_timeout = '5s';

create or replace function core.gerente_puede(p_actor uuid, p_empresa uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from core.empresas e where e.id = p_empresa and e.estado = 'activa')
     and core.modulo_vigente(p_empresa, 'restaurante')
     and exists (select 1 from core.membresias m join core.membresia_roles mr on mr.empresa_id = m.empresa_id and mr.user_id = m.user_id join core.roles r on r.id = mr.rol_id
                 where m.empresa_id = p_empresa and m.user_id = p_actor and m.estado = 'activa'
                   and ((r.modulo = 'core' and r.codigo = 'propietario') or (r.modulo = 'restaurante' and r.codigo in ('administrador', 'encargado'))))
$$;
revoke all on function core.gerente_puede(uuid, uuid) from public, anon, authenticated;

select jsonb_build_object('paso', 'core_accesos_encargado',
  'encargado', (select position('encargado' in prosrc) > 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname = 'gerente_puede'),
  'anon', has_function_privilege('anon', 'core.gerente_puede(uuid, uuid)', 'execute'),
  'authenticated', has_function_privilege('authenticated', 'core.gerente_puede(uuid, uuid)', 'execute')) as core_accesos_encargado;
commit;
