-- Reversión de M-X2 (consentimiento declarado en TEST). Se NIEGA si hay consentimientos o contadores que perder: exporta antes. Devuelve a M-X sus dos funciones originales (lista y alta) y retira lo agregado; las altas del administrador y sus bajas se conservan.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if to_regclass('public.correo_destinatarios_prueba') is not null and exists (select 1 from public.correo_destinatarios_prueba where consentimiento_en is not null or baja_motivo is not null) then raise exception 'M-X2: hay consentimientos o motivos de baja guardados; expórtalos y retíralos con autorización antes de revertir'; end if;
  if to_regclass('public.correo_test_solicitudes') is not null and exists (select 1 from public.correo_test_solicitudes) then raise exception 'M-X2: hay contadores de solicitudes de TEST; expórtalos y vacía la tabla con autorización antes de revertir'; end if;
end $$;
drop function if exists public.fel_ses_correo_consentir(text, text, timestamptz, integer, text, boolean), public.fel_ses_correo_destinatario_baja(text, uuid, text);
drop function if exists public.fel_ses_sys_correo_test_estado(text, text, timestamptz), public.fel_ses_sys_correo_test_reservar(text, text, timestamptz, timestamptz, integer, integer), public.fel_ses_sys_correo_test_cerrar(text, uuid, text, timestamptz);
drop function if exists api.correo_consentir(text, timestamptz, integer, text, boolean), api.correo_destinatario_baja(uuid, text);
drop function if exists public.fel_op_correo_consentir(uuid, uuid, text, timestamptz, integer, text, boolean), public.fel_op_correo_destinatario_baja(uuid, uuid, uuid, text);
drop function if exists public.fel_sys_correo_test_estado(uuid, text, timestamptz), public.fel_sys_correo_test_reservar(uuid, uuid, text, timestamptz, timestamptz, integer, integer), public.fel_sys_correo_test_reservar(uuid, text, timestamptz, timestamptz, integer, integer), public.fel_sys_correo_test_cerrar(uuid, uuid, text, timestamptz);
drop table if exists public.correo_test_solicitudes;
alter table public.correo_destinatarios_prueba drop constraint if exists correo_dest_consentimiento_chk;
alter table public.correo_destinatarios_prueba drop column if exists consentimiento_en, drop column if exists consentimiento_por, drop column if exists vence_en, drop column if exists texto_version, drop column if exists baja_motivo;
create or replace function public.fel_op_correo_destinatarios_listar(p_actor uuid, p_empresa uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  return jsonb_build_object('maximo', 50, 'destinatarios', coalesce((select jsonb_agg(to_jsonb(t) order by t.agregado_en desc, t.id) from (
    select d.id, d.destinatario, d.agregado_en, coalesce((select p.nombre from public.perfiles p where p.user_id = d.agregado_por), (select u.email::text from auth.users u where u.id = d.agregado_por)) as agregado_por_nombre from public.correo_destinatarios_prueba d where d.empresa_id = p_empresa and d.activo) t), '[]'::jsonb));   -- el nombre de la persona o, si aún no tiene perfil, su correo de acceso (lo ve solo quien administra la lista)
end $$;
create or replace function public.fel_op_correo_destinatario_agregar(p_actor uuid, p_empresa uuid, p_destinatario text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_d text := lower(btrim(coalesce(p_destinatario, ''))); v_id uuid;
begin
  perform public.fel__exigir_permiso(p_actor, p_empresa, 'correos.destinatarios_prueba');
  if v_d = '' or length(v_d) > 254 or not (v_d ~ '^[^[:space:][:cntrl:]@<>,;''"()\[\]\\]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$' or v_d ~ '^@[a-z0-9.-]{1,190}\.[a-z]{2,24}$') or v_d ~ '\.\.' then raise exception 'FEL_REGLA: escribe un correo válido o un dominio con @ (por ejemplo @empresa.com)'; end if;
  perform pg_advisory_xact_lock(hashtextextended('correo_dest_prueba:' || p_empresa::text, 0));   -- el tope de 50 no se rebasa con altas simultáneas
  if exists (select 1 from public.correo_destinatarios_prueba where empresa_id = p_empresa and activo and destinatario = v_d) then raise exception 'FEL_REGLA: ese destinatario ya está en la lista'; end if;
  if (select count(*) from public.correo_destinatarios_prueba where empresa_id = p_empresa and activo) >= 50 then raise exception 'FEL_REGLA: la lista admite hasta 50 destinatarios de prueba: quita alguno antes de agregar otro'; end if;
  insert into public.correo_destinatarios_prueba (empresa_id, destinatario, agregado_por) values (p_empresa, v_d, p_actor) returning id into v_id;
  perform public.fel_auditar(p_empresa, p_actor, 'correo.destinatario_prueba_agregado', 'correo_destinatario_prueba', v_id::text, jsonb_build_object('tipo', case when left(v_d, 1) = '@' then 'dominio' else 'correo' end, 'destinatario', case when left(v_d, 1) = '@' then v_d else left(v_d, 1) || '***' || substr(v_d, position('@' in v_d)) end));
  return jsonb_build_object('id', v_id);
end $$;
revoke all on function public.fel_op_correo_destinatarios_listar(uuid, uuid), public.fel_op_correo_destinatario_agregar(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fel_op_correo_destinatarios_listar(uuid, uuid), public.fel_op_correo_destinatario_agregar(uuid, uuid, text) to service_role;
commit;
