-- NEXA CORE · C22 · facturación por empresa desde el panel del creador (Carlos, 7-dic-2026): toda empresa emite RECIBOS por defecto;
-- la FACTURA electrónica (módulo fel) se enciende por empresa y se elige si factura en PRUEBAS o REAL (emision_real_habilitada, clave
-- solo de plataforma del manifiesto de FEL). Control de facturación: sin límites, solo una cantidad de referencia opcional (C20/C21).
-- Solo funciones del panel (maestro con dos pasos para escribir); no crea tablas, no toca RLS, permisos de empresas ni el esquema public.
-- Aditiva e idempotente. Reversión: reversion_C22.sql.
begin;

-- Estado de facturación de una empresa (o de todas, para «Control de facturación»).
create or replace function api.pla_facturacion(p_empresa uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform core.exigir_plataforma();
  return coalesce((select jsonb_agg(x order by x ->> 'activa' desc, x ->> 'nombre') from (
    select jsonb_build_object(
      'empresa_id', e.id, 'nombre', e.nombre_comercial, 'nit', e.nit, 'razon_social', e.razon_social, 'estado_empresa', e.estado,
      'recibos', true,
      'fel_estado', em.estado,
      'activa', coalesce(em.estado in ('activo', 'solicitado', 'aprovisionando'), false),
      'real', coalesce((select (c.valor)::text = 'true' from core.configuracion c where c.ambito = 'modulo' and c.empresa_id = e.id and c.modulo = 'fel' and c.clave = 'emision_real_habilitada'), false),
      'requisitos', jsonb_build_object('nit', e.nit is not null, 'razon_social', nullif(btrim(coalesce(e.razon_social, '')), '') is not null),
      'referencia', nullif(core.limites_vigentes(e.id, 'fel') -> 'certificaciones_mes', 'null'::jsonb),
      'bloquear', coalesce((core.limites_vigentes(e.id, 'fel') ->> 'bloquear_al_llegar') = '1', false),
      'usados', null   -- se llena cuando FEL de producción reporte lo certificado (esquema propio dentro de CORE)
    ) as x
    from core.empresas e left join core.empresa_modulos em on em.empresa_id = e.id and em.modulo = 'fel'
    where (p_empresa is null and e.estado <> 'baja') or e.id = p_empresa) q), '[]'::jsonb);
end $$;

-- Encender o apagar la factura de una empresa y elegir PRUEBAS o REAL. Solo el creador (maestro con dos pasos).
create or replace function api.pla_facturacion_definir(p_empresa uuid, p_activa boolean, p_real boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; e record; est text; antes jsonb; real_ boolean := coalesce(p_real, false) and coalesce(p_activa, false);
begin
  u := core.exigir_maestro_aal2();
  if p_activa is null then raise exception 'CORE_FACTURACION_INVALIDA: indica si la factura queda encendida' using errcode = '22023'; end if;
  select * into e from core.empresas where id = p_empresa;
  if not found then raise exception 'CORE_EMPRESA_INEXISTENTE' using errcode = '22023'; end if;
  select estado into est from core.empresa_modulos where empresa_id = p_empresa and modulo = 'fel';
  antes := (api.pla_facturacion(p_empresa)) -> 0;
  if real_ and (e.nit is null or nullif(btrim(coalesce(e.razon_social, '')), '') is null) then
    raise exception 'CORE_FACTURACION_REQUISITOS: para facturar en REAL la empresa necesita NIT y razón social' using errcode = '22023';
  end if;
  if p_activa and coalesce(est, '') not in ('activo', 'solicitado', 'aprovisionando') then perform core.solicitar_modulo(p_empresa, 'fel', 'activar', 'manual'); end if;
  if not p_activa and est in ('activo', 'solicitado', 'aprovisionando', 'error') then perform core.solicitar_modulo(p_empresa, 'fel', 'desactivar', 'manual'); end if;
  if exists (select 1 from core.empresa_modulos where empresa_id = p_empresa and modulo = 'fel') then
    insert into core.configuracion (ambito, empresa_id, modulo, clave, valor, actualizado_por) values
      ('modulo', p_empresa, 'fel', 'emision_real_habilitada', to_jsonb(real_), u),
      ('modulo', p_empresa, 'fel', 'ambiente', to_jsonb(case when real_ then 'produccion' else 'pruebas' end), u)
    on conflict (ambito, coalesce(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(modulo, ''), clave)
    do update set valor = excluded.valor, actualizado_por = excluded.actualizado_por, actualizado_en = now();
    perform core.evento('config_cambiada', p_empresa, 'fel', jsonb_build_object('clave', 'emision_real_habilitada'));
    perform core.evento('config_cambiada', p_empresa, 'fel', jsonb_build_object('clave', 'ambiente'));
  end if;
  perform core.auditar(p_empresa, 'facturacion_definida', 'empresa_modulo', 'fel', antes, jsonb_build_object('activa', p_activa, 'real', real_), 'plataforma');
  return (api.pla_facturacion(p_empresa)) -> 0;
end $$;

-- ====== privilegios mínimos de lo nuevo (mismo patrón de C06/C14/C20) ======
do $p$ declare f text; begin
  foreach f in array array['api.pla_facturacion(uuid)', 'api.pla_facturacion_definir(uuid,boolean,boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $p$;
commit;
