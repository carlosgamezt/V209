-- Reversión de 20261207000100_fel_whatsapp_envios.sql. Retira la tabla del historial, sus funciones y los permisos whatsapp.*. Idempotente.
-- Se NIEGA si el historial tiene envíos (no se borra historia por accidente): primero respáldalo o vacíalo a propósito.
begin;
do $$ begin
  if to_regclass('public.envios_whatsapp') is not null and exists (select 1 from public.envios_whatsapp) then
    raise exception 'FEL_REVERSION: envios_whatsapp tiene envíos; respáldalos antes de revertir';
  end if;
end $$;
drop function if exists public.fel_sys_whatsapp_estado(text, text, timestamptz, text);
drop function if exists public.fel_sys_doc_whatsapp(uuid, uuid);
drop function if exists public.fel_sys_whatsapp_resultado(uuid, uuid, text, text, text);
drop function if exists public.fel_sys_whatsapp_registrar(uuid, uuid, uuid, text, text, text, text, uuid, uuid);
drop function if exists public.fel_sys_whatsapp_conteos(uuid, uuid);
drop function if exists public.fel_sys_whatsapp_previa(uuid, text);
drop function if exists public.fel_sys_whatsapp_historial(uuid, uuid);
drop function if exists public.fel_sys_whatsapp_fila(uuid, uuid);
drop table if exists public.envios_whatsapp;
drop function if exists public.fel_envios_whatsapp_guardia();
delete from public.rol_permisos where permiso in ('whatsapp.ver', 'whatsapp.enviar', 'whatsapp.reenviar');
delete from public.permisos_catalogo where codigo in ('whatsapp.ver', 'whatsapp.enviar', 'whatsapp.reenviar');
commit;
