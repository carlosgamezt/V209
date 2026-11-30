-- Reversión de M-Z3: retira las funciones api de dispositivos y sesiones, la tabla y sus parámetros. Se NIEGA si hay dispositivos reconocidos VIGENTES (son decisiones de personas): revócalos antes (con `api.dispositivo_revocar` o `api.sesiones_revocar`).
-- Las auditorías ya escritas (`acceso.dispositivo_*`, `acceso.sesiones_revocadas`) se conservan. Antes de revertir, apagar en el servidor el reconocimiento de dispositivos (FEL_AUTH_DISPOSITIVOS).
\set ON_ERROR_STOP on
begin;
do $$ begin
  if to_regclass('public.dispositivos_reconocidos') is not null and exists (select 1 from public.dispositivos_reconocidos where revocado_en is null and caduca_en > now()) then
    raise exception 'M-Z3: hay dispositivos reconocidos vigentes; revócalos antes de revertir'; end if;
end $$;
drop function if exists api.dispositivo_comprobar(text), api.dispositivo_registrar(text, text), api.dispositivos_listar(), api.dispositivos_empresa_listar(), api.dispositivo_revocar(uuid), api.sesiones_revocar(uuid, boolean);
drop table if exists public.dispositivos_reconocidos;
delete from public.plataforma_parametros where clave in ('auth_dispositivos_dias', 'auth_dispositivos_max');
commit;
