-- Reversión de M-X (destinatarios de prueba, configuración del correo por empresa y estado de entrega). Se NIEGA si hay datos que perder: exporta antes la lista y la configuración.
-- Conserva todo lo legítimo posterior: no toca envios_correo salvo para devolver su restricción de estados y su guardia a la versión anterior (y solo si ningún envío quedó «rebotado»).
\set ON_ERROR_STOP on
begin;
do $$ begin
  if to_regclass('public.correo_destinatarios_prueba') is not null and exists (select 1 from public.correo_destinatarios_prueba) then raise exception 'M-X: hay destinatarios de prueba guardados; expórtalos y vacía la tabla con autorización antes de revertir'; end if;
  if to_regclass('public.correo_config_empresa') is not null and exists (select 1 from public.correo_config_empresa) then raise exception 'M-X: hay configuración de correo por empresa; expórtala y vacía la tabla con autorización antes de revertir'; end if;
  if to_regclass('public.envios_correo') is not null and exists (select 1 from public.envios_correo where estado = 'rebotado') then raise exception 'M-X: hay envíos en estado «rebotado»; no se puede devolver la restricción anterior sin perder ese dato'; end if;
end $$;
do $$ begin
  if to_regclass('public.envios_correo') is not null then
    alter table public.envios_correo drop constraint if exists envios_correo_estado_check;
    alter table public.envios_correo add constraint envios_correo_estado_check check (estado in ('solicitado', 'aceptado', 'entregado', 'rechazado', 'fallido'));
    alter table public.envios_correo drop column if exists entrega_en;
    execute $f$create or replace function public.fel_envios_correo_guardia() returns trigger language plpgsql set search_path = '' as $g$
      begin
        if tg_op = 'DELETE' then raise exception 'FEL_APPEND_ONLY: envios_correo no admite borrados'; end if;
        if (new.id, new.empresa_id, new.documento_id, new.operacion_id, new.destinatario, new.origen, new.proveedor, new.clave_idempotencia, new.solicitado_por, new.creado_en)
           is distinct from (old.id, old.empresa_id, old.documento_id, old.operacion_id, old.destinatario, old.origen, old.proveedor, old.clave_idempotencia, old.solicitado_por, old.creado_en) then
          raise exception 'FEL_APPEND_ONLY: de un envío solo cambian el estado y el resultado';
        end if;
        if not ((old.estado = 'solicitado' and new.estado in ('aceptado', 'rechazado', 'fallido')) or (old.estado = 'fallido' and new.estado = 'solicitado') or (old.estado = 'aceptado' and new.estado = 'entregado')) then
          raise exception 'FEL_ESTADO_INVALIDO: un envío % no puede pasar a %', old.estado, new.estado;
        end if;
        return new;
      end $g$ $f$;
  end if;
end $$;
drop function if exists public.fel_ses_sys_correo_contexto(text), public.fel_ses_sys_correo_dest_permite(text, text);
drop function if exists public.fel_ses_correo_destinatarios_listar(text), public.fel_ses_correo_destinatario_agregar(text, text), public.fel_ses_correo_destinatario_quitar(text, uuid), public.fel_ses_correo_config_leer(text), public.fel_ses_correo_config_guardar(text, text, text, boolean, boolean),
  public.fel_ses_correo_destinatarios_importar(text, text[]), public.fel_ses_correo_destinatarios_historial(text);
drop function if exists api.correo_destinatarios_listar(), api.correo_destinatario_agregar(text), api.correo_destinatario_quitar(uuid), api.correo_config_leer(), api.correo_config_guardar(text, text, boolean, boolean), api.correo_destinatarios_importar(text[]), api.correo_destinatarios_historial();
drop function if exists public.fel_op_correo_destinatarios_listar(uuid, uuid), public.fel_op_correo_destinatario_agregar(uuid, uuid, text), public.fel_op_correo_destinatario_quitar(uuid, uuid, uuid), public.fel_op_correo_config_leer(uuid, uuid), public.fel_op_correo_config_guardar(uuid, uuid, text, text, boolean, boolean),
  public.fel_op_correo_destinatarios_importar(uuid, uuid, text[]), public.fel_op_correo_destinatarios_historial(uuid, uuid);
drop function if exists public.fel_sys_correo_contexto(uuid), public.fel_sys_correo_dest_permite(uuid, text), public.fel_sys_correo_entrega(text, text, timestamptz);
drop table if exists public.correo_destinatarios_prueba, public.correo_config_empresa;
drop function if exists public.fel_correo_dest_guardia();
delete from public.rol_permisos where permiso in ('correos.destinatarios_prueba', 'correos.configurar');
delete from public.permisos_catalogo where codigo in ('correos.destinatarios_prueba', 'correos.configurar');
commit;
