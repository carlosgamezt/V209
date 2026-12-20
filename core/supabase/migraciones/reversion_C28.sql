-- Reversión de C28: core.gerente_restablecer vuelve a la definición de C26.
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
  insert into core.auditoria (empresa_id, actor_user_id, origen, accion, entidad, entidad_id) values (p_empresa, p_actor, 'empresa', 'clave_restablecida_gerente', 'perfil', p_user::text);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function core.gerente_restablecer(uuid, uuid, uuid) from public, anon, authenticated;
select jsonb_build_object('reversion_c28', 'ok', 'regla', (select position('C28' in prosrc) > 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname = 'gerente_restablecer'));
commit;
