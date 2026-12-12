-- NEXA CORE C28 (12-dic-2026): el ENCARGADO solo pone nueva contraseña a meseros, cocina, barra y caja (Carlos: «si un encargado lo restablece, solo restablece de meseros o de cocineros»).
-- Gerente (restaurante.administrador) y dueño (core.propietario) siguen igual que en C26 (también a encargados y lectores).
-- Cambia solo core.gerente_restablecer (C26) agregando esa regla. Idempotente. Reversión: core/supabase/migraciones/reversion_C28.sql (definición de C26).
begin;
set local lock_timeout = '5s';

create or replace function core.gerente_restablecer(p_actor uuid, p_empresa uuid, p_user uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not core.gerente_puede(p_actor, p_empresa) then raise exception 'CORE_GERENTE_REQUERIDO' using errcode = '42501'; end if;
  if p_user = p_actor then raise exception 'CORE_PROPIA: tu contraseña la cambias en «Cambiar mi contraseña»' using errcode = '22023'; end if;
  if not exists (select 1 from core.membresias where empresa_id = p_empresa and user_id = p_user) then raise exception 'CORE_MIEMBRO_INEXISTENTE' using errcode = '22023'; end if;
  if exists (select 1 from core.membresias where user_id = p_user and empresa_id <> p_empresa)
     or exists (select 1 from core.plataforma_admins where user_id = p_user) or core.es_cuenta_sistegua(p_user)
     or exists (select 1 from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.user_id = p_user
                and not (r.modulo = 'restaurante' and r.codigo in ('mesero', 'cocina', 'bartender', 'cajero', 'encargado', 'lector')))
    then raise exception 'CORE_NO_PERMITIDO: a esta persona solo le cambia la contraseña el creador de Nexa' using errcode = '42501'; end if;
  -- C28: si quien pide es solo encargado (no dueño ni gerente), únicamente meseros, cocina, barra y caja
  if not exists (select 1 from core.membresias m join core.membresia_roles mr on mr.empresa_id = m.empresa_id and mr.user_id = m.user_id join core.roles r on r.id = mr.rol_id
                 where m.empresa_id = p_empresa and m.user_id = p_actor and m.estado = 'activa'
                   and ((r.modulo = 'core' and r.codigo = 'propietario') or (r.modulo = 'restaurante' and r.codigo = 'administrador')))
     and exists (select 1 from core.membresia_roles mr join core.roles r on r.id = mr.rol_id where mr.user_id = p_user and mr.empresa_id = p_empresa
                 and not (r.modulo = 'restaurante' and r.codigo in ('mesero', 'cocina', 'bartender', 'cajero')))
    then raise exception 'CORE_NO_PERMITIDO: el encargado solo cambia la contraseña de meseros, cocina, barra y caja' using errcode = '42501'; end if;
  insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id) values (p_empresa, p_actor, 'empresa', 'clave_restablecida_gerente', 'perfil', p_user::text);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function core.gerente_restablecer(uuid, uuid, uuid) from public, anon, authenticated;

select jsonb_build_object('paso', 'core_accesos_encargado_limite',
  'regla', (select position('C28' in prosrc) > 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname = 'gerente_restablecer'),
  'anon', has_function_privilege('anon', 'core.gerente_restablecer(uuid, uuid, uuid)', 'execute'),
  'authenticated', has_function_privilege('authenticated', 'core.gerente_restablecer(uuid, uuid, uuid)', 'execute')) as core_accesos_encargado_limite;
commit;
