-- M-CORE · pruebas CONECTADO COMO el rol real (conexión real, no SET ROLE): el servidor de usuarios (`nexa_app`) solo ejecuta las `fel_core_*` de su lista y no ve ninguna tabla; el trabajador (`nexa_sys`) solo ejecuta `fel_sys_core_*`.
-- Uso: psql -U nexa_app -f prueba-core-roles.sql  (rol «app»)  ·  psql -U nexa_sys -f prueba-core-roles.sql  (rol «sys»). El rol se detecta por current_user. Todo en una transacción que se deshace.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.espera_error(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_ok boolean := false;
begin begin execute p_sql; exception when others then v_ok := (sqlerrm ~ p_patron) or (sqlstate ~ p_patron); end;
  if not v_ok then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if; end $$;
do $$ begin assert current_user in ('nexa_app', 'nexa_sys'), 'se ejecuta como nexa_app o nexa_sys (conexión real)'; end $$;
-- tablas y esquemas: ni uno ni otro los tocan directamente
select pg_temp.espera_error($$select count(*) from public.core_vinculos$$, 'permission denied');
select pg_temp.espera_error($$select count(*) from public.fel_core_sesiones$$, 'permission denied');
select pg_temp.espera_error($$select count(*) from public.core_solicitudes$$, 'permission denied');
select pg_temp.espera_error($$update public.core_empresas set estado = 'activa'$$, 'permission denied');
select pg_temp.espera_error($$select * from auth.users$$, 'permission denied');
select pg_temp.espera_error($$select * from auth.sessions$$, 'permission denied');
-- internas: nadie
select pg_temp.espera_error($$select public.fel__core_cerrar(gen_random_uuid(), 'x')$$, 'permission denied');
select pg_temp.espera_error($$select public.fel__core_miembro_sincronizar(gen_random_uuid(), gen_random_uuid(), array['borradores.ver'], true)$$, 'permission denied');
select pg_temp.espera_error($$select public.fel__core_permisos_permitidos()$$, 'permission denied');
-- api.* (Data API): ni la aplicación ni el sistema
select pg_temp.espera_error($$select api.core_vinculos_listar()$$, 'permission denied');
select pg_temp.espera_error($$select api.core_vinculo_decidir(gen_random_uuid(), 'aprobar')$$, 'permission denied');
do $$ declare r jsonb; begin
  if current_user = 'nexa_app' then
    -- el servidor de usuarios: SÍ puede lo suyo…
    r := public.fel_core_vinculo(gen_random_uuid(), gen_random_uuid()); assert (r ->> 'empresa')::boolean is false, 'fel_core_vinculo (empresa inexistente)';
    perform public.fel_core_rechazo_registrar('pase_invalido');
    assert public.fel_core_sesion_de_auth(gen_random_uuid()) is null, 'fel_core_sesion_de_auth';
    assert (public.fel_core_lease_renovar(gen_random_uuid(), array['borradores.ver'], 180) ->> 'ok')::boolean is false, 'fel_core_lease_renovar sin sesión';
    assert (public.fel_core_revocar(gen_random_uuid(), 'x') ->> 'cerrada')::boolean is false, 'fel_core_revocar sin sesión';
    perform public.fel_core_credencial_anular(gen_random_uuid());
    assert (public.fel_core_credencial_confirmar(gen_random_uuid(), gen_random_uuid(), 180) ->> 'ok')::boolean is false, 'fel_core_credencial_confirmar sin apertura';
  else
    -- el trabajador: SÍ puede lo suyo…
    r := public.fel_sys_core_limpiar(); assert r ? 'sesiones', 'fel_sys_core_limpiar';
    assert jsonb_typeof(public.fel_sys_core_sesiones_pendientes(60, 10)) = 'array', 'fel_sys_core_sesiones_pendientes';
    assert jsonb_typeof(public.fel_sys_core_solicitudes_tomar(false, 5)) = 'array', 'fel_sys_core_solicitudes_tomar';
    assert (public.fel_sys_core_lease_renovar(gen_random_uuid(), array['borradores.ver'], 180, 300) ->> 'ok')::boolean is false, 'fel_sys_core_lease_renovar sin sesión';
    assert (public.fel_sys_core_empresa_estado(gen_random_uuid(), 'suspendida', null) ->> 'existe')::boolean is false, 'fel_sys_core_empresa_estado sin empresa';
  end if;
end $$;
-- …y NO lo del otro
do $$ begin
  if current_user = 'nexa_app' then
    perform pg_temp.espera_error($q$select public.fel_sys_core_limpiar()$q$, 'permission denied');
    perform pg_temp.espera_error($q$select public.fel_sys_core_aprovisionar(gen_random_uuid(), gen_random_uuid(), '{}'::jsonb, null)$q$, 'permission denied');
    perform pg_temp.espera_error($q$select public.fel_sys_core_vincular(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'X', 'aprobacion')$q$, 'permission denied');   -- el servidor de usuarios NO vincula personas
    perform pg_temp.espera_error($q$select public.fel_sys_core_solicitudes_tomar(true, 5)$q$, 'permission denied');
    perform pg_temp.espera_error($q$select public.fel_sys_core_lease_renovar(gen_random_uuid(), array['borradores.ver'], 180, 300)$q$, 'permission denied');   -- ni renueva techos: eso lo confirma el sistema
    perform pg_temp.espera_error($q$select public.fel_core_apagar()$q$, 'permission denied');
    perform pg_temp.espera_error($q$select public.fel_sys_core_apagar()$q$, 'permission denied');
  else
    perform pg_temp.espera_error($q$select public.fel_core_vinculo(gen_random_uuid(), gen_random_uuid())$q$, 'permission denied');
    perform pg_temp.espera_error($q$select public.fel_core_credencial_abrir(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), array['borradores.ver'], 300)$q$, 'permission denied');   -- el sistema no abre sesiones
    perform pg_temp.espera_error($q$select public.fel_core_credencial_confirmar(gen_random_uuid(), gen_random_uuid(), 180)$q$, 'permission denied');
    perform pg_temp.espera_error($q$select public.fel_core_apagar()$q$, 'permission denied');   -- el procedimiento del operador es de service_role; nexa_sys usa su envoltorio fel_sys_core_apagar
    perform pg_temp.espera_error($q$select public.fel_auditar(null, null, 'x.y', 'core', null)$q$, 'permission denied');
  end if;
end $$;
select 'PRUEBAS DE M-CORE COMO ' || upper(current_user) || ' OK';
rollback;
