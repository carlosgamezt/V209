-- M-Y2 · W6 (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización). Requiere M-W0 (api.mi_persona), M-N (api.invitacion_*) y M-Y. REVERSIBLE (reversion-M-Y2.sql). Se puede aplicar antes o después de M-W.
-- Gestión de cuentas con Supabase Auth: lo que la BASE decide para (a) la inscripción obligatoria de MFA por rol y (b) la aceptación de invitaciones.
--   1) `public.fel__rol_exige_mfa(rol)`: un rol es «administrativo» si tiene algún permiso que gobierna una operación SENSIBLE (las que la base ya protege con `fel__exigir_aal2`: usuarios, empresa, agentes, certificar/anular/conciliar,
--      establecimientos) Y el parámetro `mfa_operaciones_sensibles` está en 1. No inventa una política nueva: deriva de la que ya aplica M-L/M-M (propietario y administrador; emisor y lector no).
--   2) `api.mi_persona()` (ver M-W0) agrega dos campos y conserva los demás: `mfa_requerida` (plataforma con `plataforma_mfa_obligatoria = 1`, o rol administrativo) e `invitaciones_pendientes` (invitaciones vigentes
--      dirigidas al correo CONFIRMADO de la persona; el servidor las usa para aceptarlas al iniciar sesión si la cuenta ya existía).
--   3) `api.invitacion_aceptar(nombre)`: la persona de la sesión convierte SUS invitaciones vigentes en membresías. La identidad y el correo salen de Supabase Auth (`auth.uid()` + `auth.users`, correo CONFIRMADO): el cliente no envía
--      correo, rol ni empresa. El rol y los permisos son los que fijó quien invitó (validado por la jerarquía de `fel_op_invitacion_registrar` con aal2). Devuelve cuántas se aceptaron (0 = ninguna vigente: revocada, vencida o ya usada).
--   4) ESTABLECIMIENTO en la invitación (opcional): `api.invitacion_registrar_est(email, rol, permisos, establecimiento)` registra la invitación y deja anotado el establecimiento (tabla `invitaciones_establecimiento`, sin privilegios);
--      quien invita necesita además `establecimientos.asignar` y el establecimiento debe ser ACTIVO de SU empresa. Al aceptar, `api.invitacion_aceptar` aplica la asignación con `fel_op_asignacion_guardar` a nombre de quien invitó;
--      si ese alta falla (p. ej. quien invitó ya no tiene el permiso) la aceptación NO se rompe y la persona queda sin establecimiento (un facturador sin asignación no puede emitir: falla cerrado) hasta que un administrador la asigne.
do $$ begin
  if to_regprocedure('public.fel_op_asignacion_guardar(uuid, uuid, uuid, uuid, boolean, text)') is null then raise exception 'M-Y2 requiere M-F (establecimientos por usuario)'; end if;
end $$;
create table if not exists public.invitaciones_establecimiento (
  invitacion_id uuid primary key references public.invitaciones (id) on delete cascade,
  empresa_id uuid not null, establecimiento_id uuid not null,
  foreign key (establecimiento_id, empresa_id) references public.establecimientos (id, empresa_id)
);
alter table public.invitaciones_establecimiento enable row level security;
revoke all on public.invitaciones_establecimiento from public, anon, authenticated;   -- solo las funciones DEFINER lo tocan
create or replace function public.fel__rol_exige_mfa(p_rol text) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.fel__parametro('mfa_operaciones_sensibles'), 1) = 1
     and exists (select 1 from public.rol_permisos rp where rp.rol = p_rol and rp.permiso in ('usuarios.gestionar', 'empresa.editar', 'agentes.administrar', 'fiscal.certificar', 'fiscal.anular', 'fiscal.conciliar', 'establecimientos.asignar'))
$$;
revoke all on function public.fel__rol_exige_mfa(text) from public, anon, authenticated;

create or replace function api.mi_persona() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_u uuid := auth.uid(); v_sel uuid; v_emp uuid; v_rol text; v_n int; v_nombre text; v_plat boolean; v_oblig boolean;
begin
  if v_u is null then raise exception 'FEL_NO_AUTORIZADO: sin identidad'; end if;
  if not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  select coalesce(nullif(pf.nombre, ''), split_part(coalesce(au.email, ''), '@', 1)) into v_nombre from public.perfiles pf left join auth.users au on au.id = pf.user_id where pf.user_id = v_u and pf.activo;
  if not found then
    -- sin perfil (invitado que aún no aceptó): se identifica por Auth, pero SIN empresa ni rol; solo sirve para aceptar la invitación. Con perfil desactivado: rechazado.
    if exists (select 1 from public.perfiles where user_id = v_u) then raise exception 'FEL_NO_AUTORIZADO: cuenta desactivada'; end if;
    select split_part(coalesce(au.email, ''), '@', 1) into v_nombre from auth.users au where au.id = v_u;
  end if;
  v_plat := exists (select 1 from public.plataforma_admins where user_id = v_u);
  v_oblig := v_plat and coalesce(public.fel__parametro('plataforma_mfa_obligatoria'), 0) = 1;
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
    'mfa_obligatoria', v_oblig,
    'mfa_requerida', v_oblig or (not v_plat and v_rol is not null and public.fel__rol_exige_mfa(v_rol)),
    'invitaciones_pendientes', (select count(*) from public.invitaciones i join auth.users au on au.id = v_u where i.email = lower(btrim(au.email)) and au.email_confirmed_at is not null and i.estado = 'pendiente' and i.expira_en > now()));
end $$;
revoke all on function api.mi_persona() from public, anon;
grant execute on function api.mi_persona() to authenticated;

create or replace function api.invitacion_aceptar(p_nombre text default null) returns integer language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); v_email text; n int; r record;
begin
  if u is null then raise exception 'FEL_NO_AUTORIZADO: sin identidad'; end if;
  if not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  if exists (select 1 from public.perfiles where user_id = u and not activo) then raise exception 'FEL_NO_AUTORIZADO: cuenta desactivada'; end if;
  select lower(btrim(au.email)) into v_email from auth.users au where au.id = u and au.email_confirmed_at is not null;
  if v_email is null then raise exception 'FEL_NO_AUTORIZADO: la cuenta no tiene el correo confirmado'; end if;
  if p_nombre is not null and (length(btrim(p_nombre)) < 3 or length(p_nombre) > 80 or p_nombre ~ '[\x00-\x1f]') then raise exception 'FEL_REGLA: el nombre debe tener de 3 a 80 caracteres'; end if;
  n := public.fel_op_invitacion_aceptar(u, v_email);
  if n > 0 and p_nombre is not null then update public.perfiles set nombre = btrim(p_nombre) where user_id = u and coalesce(nombre, '') = ''; end if;   -- el nombre solo se fija si el perfil no tenía
  if n > 0 then   -- establecimiento anotado en la invitación: se asigna a nombre de quien invitó (con SU permiso `establecimientos.asignar`); si no se puede, la persona queda sin asignación (falla cerrado) y no se rompe la aceptación
    for r in select v.invitado_por, v.empresa_id, ie.establecimiento_id from public.invitaciones v join public.invitaciones_establecimiento ie on ie.invitacion_id = v.id where v.user_id = u and v.estado = 'aceptada' and v.aceptada_en = now() loop
      begin perform public.fel_op_asignacion_guardar(r.invitado_por, r.empresa_id, u, r.establecimiento_id, true, 'alta por invitación'); exception when others then null; end;
    end loop;
  end if;
  return n;
end $$;
revoke all on function api.invitacion_aceptar(text) from public, anon;
grant execute on function api.invitacion_aceptar(text) to authenticated;

-- invitación con establecimiento opcional (los mismos controles que `api.invitacion_registrar`: permiso, aal2, jerarquía; más `establecimientos.asignar` y un establecimiento activo de la empresa)
create or replace function api.invitacion_registrar_est(p_email text, p_rol text, p_permisos_extra text[], p_establecimiento uuid default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare c record; v_id uuid;
begin
  perform public.fel__exigir_aal2();
  select * into c from public.fel__ctx();
  if p_establecimiento is not null then
    perform public.fel__exigir_permiso(c.o_user, c.o_empresa, 'establecimientos.asignar');
    if not exists (select 1 from public.establecimientos e where e.id = p_establecimiento and e.empresa_id = c.o_empresa and e.estado = 'activo') then raise exception 'FEL_REGLA: establecimiento no válido para esta empresa'; end if;
  end if;
  v_id := public.fel_op_invitacion_registrar(c.o_user, c.o_empresa, p_email, p_rol, p_permisos_extra);
  if p_establecimiento is not null then insert into public.invitaciones_establecimiento (invitacion_id, empresa_id, establecimiento_id) values (v_id, c.o_empresa, p_establecimiento); end if;
  return v_id;
end $$;
revoke all on function api.invitacion_registrar_est(text, text, text[], uuid) from public, anon;
grant execute on function api.invitacion_registrar_est(text, text, text[], uuid) to authenticated;
