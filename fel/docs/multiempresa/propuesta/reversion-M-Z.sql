-- Reversión de M-Z (logotipo por empresa). Se NIEGA si hay un logotipo guardado: la imagen es un dato de la empresa y no se pierde en silencio. Exporta o quita los logotipos con autorización (la función `fel_op_logotipo_quitar` deja auditoría) antes de revertir.
-- No toca nada de M-X, M-V1 ni del correo: solo lo que M-Z creó (tabla, funciones, envoltorios generados por M-I/M-K/M-N y el permiso `empresa.logotipo`).
\set ON_ERROR_STOP on
begin;
do $$ begin
  if to_regclass('public.empresa_logotipo') is not null and exists (select 1 from public.empresa_logotipo) then raise exception 'M-Z: hay logotipos guardados; quítalos (o expórtalos) con autorización antes de revertir'; end if;
end $$;
drop function if exists api.logotipo_meta(), api.logotipo_leer(text), api.logotipo_guardar(text, integer, integer, text), api.logotipo_quitar();
drop function if exists public.fel_ses_logotipo_meta(text), public.fel_ses_logotipo_leer(text, text), public.fel_ses_logotipo_guardar(text, text, integer, integer, text), public.fel_ses_logotipo_quitar(text);
drop function if exists public.fel_ses_sys_logotipo_meta(text), public.fel_ses_sys_logotipo_contenido(text, text);
drop function if exists public.fel_op_logotipo_meta(uuid, uuid), public.fel_op_logotipo_leer(uuid, uuid, text), public.fel_op_logotipo_guardar(uuid, uuid, text, integer, integer, text), public.fel_op_logotipo_quitar(uuid, uuid);
drop function if exists public.fel_sys_logotipo_meta(uuid), public.fel_sys_logotipo_contenido(uuid, text);
drop table if exists public.empresa_logotipo;
drop function if exists public.fel_logotipo_guardia();
drop function if exists public.fel_logotipo_valido(text, bytea, integer, integer);
delete from public.rol_permisos where permiso = 'empresa.logotipo';
delete from public.permisos_catalogo where codigo = 'empresa.logotipo';
commit;
