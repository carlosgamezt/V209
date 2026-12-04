-- NEXA CORE · reversión de C20 (límites de uso). Conserva lo legítimo: los límites guardados en los planes (core.plan_modulos.limites) no se tocan
-- y las excepciones por empresa se RESPALDAN en core.respaldo_empresa_limites antes de retirar la tabla. Restaura las versiones de C06 de las dos funciones redefinidas.
begin;
create table if not exists core.respaldo_empresa_limites (like core.empresa_limites including defaults, respaldado_en timestamptz not null default now());
alter table core.respaldo_empresa_limites enable row level security;
revoke all on core.respaldo_empresa_limites from public, anon, authenticated;
do $r$ begin
  if to_regclass('core.empresa_limites') is not null then
    insert into core.respaldo_empresa_limites (empresa_id, modulo, limites, motivo, definido_por, definido_en) select empresa_id, modulo, limites, motivo, definido_por, definido_en from core.empresa_limites;
  end if;
end $r$;
create or replace function core_sys.empresa_contexto(p_modulo text, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_modulo(p_modulo);
  return (select jsonb_build_object('empresa', jsonb_build_object('id', e.id, 'nombre_comercial', e.nombre_comercial, 'razon_social', e.razon_social, 'nit', e.nit, 'pais', e.pais, 'moneda', e.moneda, 'zona_horaria', e.zona_horaria, 'estado', e.estado),
      'modulo', jsonb_build_object('estado', em.estado, 'vigente', core.modulo_vigente(e.id, p_modulo), 'config', em.config),
      'configuracion', coalesce((select jsonb_object_agg(c.clave, c.valor) from core.configuracion c where c.empresa_id = e.id and c.modulo = p_modulo and c.ambito = 'modulo'), '{}'::jsonb))
    from core.empresas e join core.empresa_modulos em on em.empresa_id = e.id and em.modulo = p_modulo where e.id = p_empresa);
end $$;
create or replace function api.pla_plan_definir(p_plan jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare cod text := p_plan ->> 'codigo'; x jsonb;
begin
  perform core.exigir_plataforma(true);
  insert into core.planes (codigo, nombre, descripcion, periodo, precio_centavos, moneda, limites, activo)
  values (cod, coalesce(p_plan ->> 'nombre', cod), p_plan ->> 'descripcion', coalesce(p_plan ->> 'periodo', 'mensual'), (p_plan ->> 'precio_centavos')::int, coalesce(p_plan ->> 'moneda', 'GTQ'), coalesce(p_plan -> 'limites', '{}'::jsonb), coalesce((p_plan ->> 'activo')::boolean, true))
  on conflict (codigo) do update set nombre = excluded.nombre, descripcion = excluded.descripcion, periodo = excluded.periodo, precio_centavos = excluded.precio_centavos, moneda = excluded.moneda, limites = excluded.limites, activo = excluded.activo;
  delete from core.plan_modulos where plan_codigo = cod;
  for x in select * from jsonb_array_elements(coalesce(p_plan -> 'modulos', '[]'::jsonb)) loop
    insert into core.plan_modulos (plan_codigo, modulo, limites) values (cod, x ->> 'modulo', coalesce(x -> 'limites', '{}'::jsonb));
  end loop;
  perform core.auditar(null, 'plan_definido', 'plan', cod, null, p_plan);
end $$;
revoke all on function core_sys.empresa_contexto(text, uuid) from public, anon, authenticated;
revoke all on function api.pla_plan_definir(jsonb) from public, anon;
grant execute on function api.pla_plan_definir(jsonb) to authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'core_worker') then execute 'grant execute on function core_sys.empresa_contexto(text,uuid) to core_worker'; end if; end $g$;
drop function if exists api.pla_limites_resumen();
drop function if exists api.pla_empresa_limites(uuid);
drop function if exists api.pla_plan_limites_definir(text, text, jsonb);
drop function if exists api.pla_empresa_limites_definir(uuid, text, jsonb, text);
drop function if exists core.limites_avisar(uuid, text, text);
drop function if exists core.limites_vigentes(uuid, text);
drop function if exists core.limites_validar(text, jsonb, boolean);
drop function if exists core.exigir_maestro_aal2();
drop table if exists core.empresa_limites;
drop table if exists core.limites_catalogo;
-- el tipo de evento «limites_cambiados» se conserva: los eventos ya emitidos lo referencian (historial)
commit;
