-- Reversión de 20261207000100_fel_whatsapp_envios.sql. NO borra el historial: lo renombra (envios_whatsapp_retirado) para conservarlo.
-- Quita los permisos nuevos de los roles y las funciones del servidor. Idempotente.
begin;
drop function if exists public.fel_sys_whatsapp_estado(text, text, timestamptz, text);
drop function if exists public.fel_sys_doc_whatsapp(uuid, uuid);
do $$ begin
  if to_regclass('public.envios_whatsapp') is not null then
    drop trigger if exists envios_whatsapp_guardia on public.envios_whatsapp;
    alter table public.envios_whatsapp rename to envios_whatsapp_retirado;
    revoke all on public.envios_whatsapp_retirado from authenticated;
  end if;
end $$;
drop function if exists public.fel_envios_whatsapp_guardia();
delete from public.rol_permisos where permiso in ('whatsapp.ver', 'whatsapp.enviar', 'whatsapp.reenviar');
delete from public.permisos_catalogo where codigo in ('whatsapp.ver', 'whatsapp.enviar', 'whatsapp.reenviar');
commit;
