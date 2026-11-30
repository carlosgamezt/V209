-- Reversión de M-Z4: retira las funciones de límites del correo de autenticación, su tabla de solicitudes y sus parámetros. Las auditorías ya escritas (`acceso.auth_correo_alerta`, `acceso.auth_correo_bloqueado`) se conservan.
-- Antes de revertir, apagar en el servidor el refuerzo por correo (FEL_AUTH_REFUERZO): sin estas funciones el servidor no podría reservar cupo y respondería «servicio no disponible» al pedir un código.
\set ON_ERROR_STOP on
begin;
drop function if exists api.auth_correo_reservar(text), api.auth_correo_estado(), public.fel_sys_auth_correos_estado(), public.fel__auth_param(text, int, int, int);
drop table if exists public.auth_correos_enviados;
delete from public.plataforma_parametros where clave in ('auth_correos_hora_persona', 'auth_correos_dia_persona', 'auth_correos_dia_total', 'auth_correos_alerta_pct', 'auth_correos_espera_base_s');
commit;
