-- M-CORE · reversión (retira SOLO lo que creó M-CORE_integracion_core.sql). Conserva empresas, personas, membresías, documentos, auditoría y cuentas de bolsón ya creadas (datos históricos: no se borran).
-- Antes de retirar, corta el acceso derivado de CORE: cierra las sesiones ligadas y desactiva las membresías de las personas vinculadas.
begin;
do $$ begin
  if to_regclass('public.core_sesiones') is not null then
    delete from public.demo_sesiones where token_hash in (select token_hash from public.core_sesiones);
    update public.miembros m set activo = false where m.activo and exists (select 1 from public.core_vinculos v where v.fel_user_id = m.user_id);
  end if;
end $$;
drop function if exists public.fel_sys_core_auditar(uuid, text, jsonb);
drop function if exists public.fel_sys_core_limpiar();
drop function if exists public.fel_sys_core_sesiones_pendientes(integer, integer);
drop function if exists public.fel_sys_core_empresa_estado(uuid, text, uuid);
drop function if exists public.fel_sys_core_aprovisionar(uuid, uuid, jsonb, jsonb);
drop function if exists public.fel_core_sesion_cerrar(text, text);
drop function if exists public.fel_core_sesion_tocar(text);
drop function if exists public.fel_core_sesion_leer(text);
drop function if exists public.fel_core_sesion_abrir(text, uuid, uuid, uuid, text[]);
drop function if exists public.fel_core_vincular(uuid, uuid, uuid, text, text, boolean, text[]);
drop function if exists public.fel_core_vinculo(uuid, uuid);
drop function if exists public.fel__core_miembro_sincronizar(uuid, uuid, text[], boolean);
drop function if exists public.fel__core_auditar(uuid, text, text, text, jsonb);
drop table if exists public.core_sesiones;
drop table if exists public.core_vinculos;
drop table if exists public.core_empresas;
commit;
