-- NEXA CORE · C15 · acciones de plataforma que faltaban en el panel maestro: desactivar un módulo de una empresa y editar sus datos. Auditadas, solo maestro (aal2), con revocación de accesos. Aditivo e idempotente.
begin;
create or replace function api.pla_modulo_desactivar(p_empresa uuid, p_modulo text) returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma(true);
  if p_modulo = 'core' then raise exception 'CORE_MODULO_NO_DESACTIVABLE' using errcode = '22023'; end if;
  return core.solicitar_modulo(p_empresa, p_modulo, 'desactivar', 'manual');
end $$;
create or replace function api.pla_empresa_actualizar(p_empresa uuid, p_nombre text, p_razon text default null, p_nit text default null) returns void language plpgsql security definer set search_path = '' as $$
declare antes jsonb;
begin
  perform core.exigir_plataforma(true);
  select to_jsonb(e) - 'creado_en' - 'actualizado_en' - 'creado_por' into antes from core.empresas e where e.id = p_empresa for update;
  if antes is null then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  update core.empresas set nombre_comercial = coalesce(nullif(btrim(p_nombre), ''), nombre_comercial), razon_social = p_razon, nit = nullif(upper(btrim(p_nit)), ''), actualizado_en = now() where id = p_empresa;
  perform core.auditar(p_empresa, 'empresa_actualizada', 'empresa', p_empresa::text, antes, jsonb_build_object('nombre_comercial', p_nombre, 'razon_social', p_razon, 'nit', p_nit), 'plataforma');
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
