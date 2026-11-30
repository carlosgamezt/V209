-- Reversión de M-Z2: devuelve los envoltorios api.* a `perform public.fel__exigir_aal2();` (texto exacto), quita las marcas 'sin_emisor_aal1', restaura `fel__rol_exige_mfa` de M-Y2 (si existe), y retira las funciones y los parámetros de M-Z2.
-- Si la excepción del emisor sigue ENCENDIDA o el permiso concedido, se retiran también (el rol vuelve a su origen). Los datos de empresas y las membresías no se tocan. Antes de revertir, apagar en el servidor el uso de «verificación reforzada» (FEL_AUTH_REFORZADA).
\set ON_ERROR_STOP on
begin;
do $$
declare r record; v_def text;
begin
  for r in select p.oid from pg_proc p where p.pronamespace = 'api'::regnamespace and p.prokind = 'f' order by p.proname, p.oid loop
    v_def := pg_get_functiondef(r.oid);
    if v_def like '%perform public.fel__exigir_nivel(''sin_emisor_aal1''); %' then
      execute replace(v_def, 'perform public.fel__exigir_nivel(''sin_emisor_aal1''); ', '');
    elsif v_def ~ 'perform public\.fel__exigir_nivel\(''(fiscal_emision|administrativa|aal2)''\);' then
      execute regexp_replace(v_def, 'perform public\.fel__exigir_nivel\(''(fiscal_emision|administrativa|aal2)''\);', 'perform public.fel__exigir_aal2();', 'g');
    end if;
  end loop;
end $$;
do $m$ begin
  if to_regprocedure('public.fel__rol_exige_mfa(text)') is not null then
    execute $f$
create or replace function public.fel__rol_exige_mfa(p_rol text) returns boolean language sql stable security definer set search_path = '' as $b$
  select coalesce(public.fel__parametro('mfa_operaciones_sensibles'), 1) = 1
     and exists (select 1 from public.rol_permisos rp where rp.rol = p_rol and rp.permiso in ('usuarios.gestionar', 'empresa.editar', 'agentes.administrar', 'fiscal.certificar', 'fiscal.anular', 'fiscal.conciliar', 'establecimientos.asignar'))
$b$ $f$;
  end if;
end $m$;
-- el permiso concedido por la activación se retira (no existía de origen)
delete from public.rol_permisos where rol = 'emisor' and permiso = 'fiscal.certificar';
drop function if exists api.nivel_autenticacion();
drop function if exists public.fel__exigir_nivel(text);
drop function if exists public.fel__rol_en_empresa();
drop function if exists public.fel__reforzada();
delete from public.plataforma_parametros where clave in ('auth_emisor_certifica_aal1', 'auth_reforzada_correo', 'auth_reforzada_ventana_min');
commit;
