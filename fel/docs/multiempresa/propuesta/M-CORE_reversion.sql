-- M-CORE · reversión (v2). Retira SOLO lo que creó M-CORE_integracion_core.sql y restaura `fel__sesion_viva()` EXACTA (definición guardada en public.zz_respaldo_m_core por M-CORE).
-- CORTA PRIMERO el acceso derivado de CORE (fel_core_apagar): cierra y borra las sesiones de Auth ligadas, borra cualquier contraseña efímera y desactiva las membresías de las personas vinculadas. DESPUÉS retira el código.
-- CONSERVA (datos históricos: no se borran): empresas creadas desde CORE, cuentas y perfiles de las personas vinculadas (membresías inactivas), cuentas de bolsón, auditoría. Las cuentas de CORE quedan sin forma de entrar (no tienen contraseña).
-- Orden en la cadena: es la ÚLTIMA propuesta; se revierte PRIMERA (antes de M-W). Quitar FEL_CORE del servidor antes de revertir (con FEL_CORE puesto, el servidor fallaría cerrado al no encontrar las funciones).
begin;
do $$ begin
  if to_regclass('public.zz_respaldo_m_core') is null then raise exception 'No hay respaldo de M-CORE (¿ya revertida o nunca aplicada?)'; end if;
  if to_regprocedure('public.fel_core_apagar()') is not null then perform public.fel_core_apagar(); end if;   -- corte inmediato de lo ya abierto
end $$;
-- permiso nuevo y su rastro en membresías
update public.miembros set permisos_extra = array_remove(permisos_extra, 'core.vincular'), permisos_revocados = array_remove(permisos_revocados, 'core.vincular') where 'core.vincular' = any (permisos_extra) or 'core.vincular' = any (permisos_revocados);
delete from public.rol_permisos where permiso = 'core.vincular';
delete from public.permisos_catalogo where codigo = 'core.vincular';
-- API
drop function if exists api.core_vinculo_decidir(uuid, text);
drop function if exists api.core_vinculos_listar();
-- funciones del sistema y del proceso de usuario
drop function if exists public.fel_sys_core_apagar();
drop function if exists public.fel_sys_core_auditar(uuid, text, jsonb);
drop function if exists public.fel_sys_core_limpiar();
drop function if exists public.fel_sys_core_revocar(uuid, text);
drop function if exists public.fel_sys_core_lease_renovar(uuid, text[], integer, integer);
drop function if exists public.fel_sys_core_sesiones_pendientes(integer, integer);
drop function if exists public.fel_sys_core_empresa_estado(uuid, text, uuid);
drop function if exists public.fel_sys_core_aprovisionar(uuid, uuid, jsonb, jsonb);
drop function if exists public.fel_sys_core_solicitudes_tomar(boolean, integer);
drop function if exists public.fel_sys_core_vincular(uuid, uuid, uuid, text, text, boolean, text[], uuid);
drop function if exists public.fel_core_apagar();
drop function if exists public.fel_core_revocar(uuid, text);
drop function if exists public.fel_core_lease_renovar(uuid, text[], integer);
drop function if exists public.fel_core_sesion_de_auth(uuid);
drop function if exists public.fel_core_credencial_anular(uuid);
drop function if exists public.fel_core_credencial_confirmar(uuid, uuid, integer);
drop function if exists public.fel_core_credencial_abrir(uuid, uuid, uuid, text[], integer);
drop function if exists public.fel_core_rechazo_registrar(text);
drop function if exists public.fel_core_solicitud_registrar(uuid, uuid, text, text, boolean);
drop function if exists public.fel_core_vinculo(uuid, uuid);
-- identidad: `fel__sesion_viva()` vuelve a su definición de M-L (se restaura ANTES de retirar las tablas que la nueva definición consulta)
do $$ declare r record; begin
  for r in select definicion from public.zz_respaldo_m_core where firma like '%fel__sesion_viva%' order by orden loop execute r.definicion; end loop;
  if (select pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fel__sesion_viva') ~ 'core_vinculos' then raise exception 'M-CORE: no se pudo restaurar fel__sesion_viva'; end if;
end $$;
drop function if exists public.fel__core_renovar(uuid, text[], integer, integer, boolean);
drop function if exists public.fel__core_cerrar(uuid, text);
drop function if exists public.fel__core_miembro_sincronizar(uuid, uuid, text[], boolean);
drop function if exists public.fel__core_filtrar_permisos(text[]);
drop function if exists public.fel__core_permisos_permitidos();
drop function if exists public.fel__core_auditar(uuid, text, text, text, jsonb, uuid);
-- tablas (las empresas, personas, membresías, bolsón y auditoría NO se tocan)
drop table if exists public.fel_core_sesiones;
drop table if exists public.core_solicitudes;
drop table if exists public.core_vinculos;
drop table if exists public.core_empresas;
drop table public.zz_respaldo_m_core;
commit;
