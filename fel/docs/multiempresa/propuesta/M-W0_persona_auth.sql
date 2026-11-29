-- M-W0 · W6 (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización). ADITIVA. Requiere M-L, M-M y M-N. Antes de M-W y de activar `FEL_AUTH=supabase`.
-- `api.mi_persona()`: quién es la persona del JWT, según la BASE (nunca según el navegador ni el servidor). El servidor de FEL (BFF) la llama UNA vez por petición con el JWT de la persona:
--   · comprueba a la vez que la SESIÓN ESTÁ VIVA (cerrar sesión o dar de baja = efecto inmediato en la siguiente petición, aunque el access token no haya vencido);
--   · entrega nombre, empresa (por membresía; el claim `app_metadata.empresa_id` solo SELECCIONA entre las propias), rol, si es de la plataforma, `aal2` confirmado por la sesión guardada y si tiene un factor TOTP verificado
--     (con él, un token `aal1` no sirve para usar la aplicación: el servidor exige completar la verificación en dos pasos).
-- No lanza error por «sin empresa» o «varias empresas»: devuelve `empresa_id` nulo para que el servidor responda con un mensaje claro. Sin sesión viva, perfil activo o identidad: error (la base decide).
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
