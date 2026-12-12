-- Reversión de C27: core.gerente_puede vuelve a la definición de C26 (sin encargado).
begin;
set local lock_timeout = '5s';
create or replace function core.gerente_puede(p_actor uuid, p_empresa uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from core.empresas e where e.id = p_empresa and e.estado = 'activa')
     and core.modulo_vigente(p_empresa, 'restaurante')
     and exists (select 1 from core.membresias m join core.membresia_roles mr on mr.empresa_id = m.empresa_id and mr.user_id = m.user_id join core.roles r on r.id = mr.rol_id
                 where m.empresa_id = p_empresa and m.user_id = p_actor and m.estado = 'activa'
                   and ((r.modulo = 'core' and r.codigo = 'propietario') or (r.modulo = 'restaurante' and r.codigo = 'administrador')))
$$;
revoke all on function core.gerente_puede(uuid, uuid) from public, anon, authenticated;
select jsonb_build_object('reversion_c27', 'ok', 'encargado', (select position('encargado' in prosrc) > 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname = 'gerente_puede'));
commit;
