-- Reversión de M-Y2 (cuentas con Supabase Auth): vuelve `api.mi_persona()` a la definición de M-W0 (sin `mfa_requerida` ni `invitaciones_pendientes`) y retira la aceptación de invitaciones por Auth y la función de política de MFA por rol.
-- Las membresías ya creadas por invitaciones aceptadas se conservan (son datos legítimos). Antes de revertir, apagar `FEL_AUTH_INVITACIONES` y la inscripción de MFA por rol (`FEL_AUTH_MFA_ROL=0`) en el servidor.
-- el establecimiento anotado en una invitación PENDIENTE aún no se aplicó: no se pierde en silencio (las ya aceptadas quedaron en `usuario_establecimientos`)
do $$ begin
  if to_regclass('public.invitaciones_establecimiento') is not null and exists (select 1 from public.invitaciones_establecimiento ie join public.invitaciones v on v.id = ie.invitacion_id where v.estado = 'pendiente') then
    raise exception 'M-Y2 no se revierte: hay invitaciones PENDIENTES con establecimiento anotado (revócalas o espera a que se acepten)'; end if;
end $$;
drop function if exists api.invitacion_registrar_est(text, text, text[], uuid);
drop table if exists public.invitaciones_establecimiento;
drop function if exists api.invitacion_aceptar(text);
create or replace function api.mi_persona() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_u uuid := auth.uid(); v_sel uuid; v_emp uuid; v_rol text; v_n int; v_nombre text; v_plat boolean;
begin
  if v_u is null then raise exception 'FEL_NO_AUTORIZADO: sin identidad'; end if;
  if not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  select coalesce(nullif(pf.nombre, ''), split_part(coalesce(au.email, ''), '@', 1)) into v_nombre from public.perfiles pf left join auth.users au on au.id = pf.user_id where pf.user_id = v_u and pf.activo;
  if not found then raise exception 'FEL_NO_AUTORIZADO: cuenta desactivada'; end if;
  v_plat := exists (select 1 from public.plataforma_admins where user_id = v_u);
  if not v_plat then
    v_sel := nullif(auth.jwt() -> 'app_metadata' ->> 'empresa_id', '')::uuid;
    if v_sel is not null then
      select m.empresa_id, m.rol into v_emp, v_rol from public.miembros m where m.user_id = v_u and m.empresa_id = v_sel and m.activo;
      if v_emp is null then raise exception 'FEL_NO_AUTORIZADO: no eres miembro activo de esa empresa'; end if;
    else
      select count(*), min(m.empresa_id::text)::uuid, min(m.rol) into v_n, v_emp, v_rol from public.miembros m where m.user_id = v_u and m.activo;
      if v_n <> 1 then v_emp := null; v_rol := null; end if;
    end if;
  end if;
  return jsonb_build_object('user_id', v_u, 'nombre', v_nombre, 'plataforma', v_plat, 'empresa_id', v_emp, 'rol', case when v_plat then 'maestro' else v_rol end,
    'aal2', public.fel__aal2(),
    'mfa_inscrito', exists (select 1 from auth.mfa_factors f where f.user_id = v_u and f.factor_type::text = 'totp' and f.status::text = 'verified'),
    'mfa_obligatoria', v_plat and coalesce(public.fel__parametro('plataforma_mfa_obligatoria'), 0) = 1);
end $$;
revoke all on function api.mi_persona() from public, anon;
grant execute on function api.mi_persona() to authenticated;
drop function if exists public.fel__rol_exige_mfa(text);
