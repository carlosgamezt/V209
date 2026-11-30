-- M-Z2 · Política de AUTENTICACIÓN por rol y por sensibilidad (PROPUESTA; fuera de supabase/migrations; NO se aplica sin autorización). Requiere M-L, M-M y M-N. REVERSIBLE (reversion-M-Z2.sql). Se aplica DESPUÉS de M-CORE/M-Y2 en la cadena (cubre sus funciones api.*).
-- APLICARLA NO CAMBIA NINGÚN COMPORTAMIENTO: las dos reglas nuevas nacen APAGADAS (parámetros de plataforma en 0). Con ambas en 0, `fel__exigir_nivel` responde EXACTAMENTE lo que respondía `fel__exigir_aal2` (aal2 real o rechazo, mismo mensaje).
--
-- NIVELES (de menor a mayor; ninguno se hace pasar por otro):
--   · aal1      contraseña (o el pase de CORE): sesión viva de Supabase Auth.
--   · REFORZADA verificación por CÓDIGO ENVIADO AL CORREO, reciente (método `otp` en el claim `amr` del JWT, dentro de una ventana configurable) y sesión viva. NO ES aal2: aal2 solo lo da un factor MFA real (`fel__aal2`, intacto).
--   · aal2      factor MFA real (TOTP): token Y sesión guardada (M-L).
-- CLASES de operación (las usa `fel__exigir_nivel`; cada función `api.*` sensible declara la suya):
--   · 'aal2'            aal2 REAL, siempre. Anulaciones, canales fiscales, credenciales de Digifact, aprobación del emisor, agentes, plazos/acceso excepcional de plataforma, conciliación, vínculos de CORE… (todo lo que NO se reclasifica abajo queda aquí: falla cerrado).
--   · 'administrativa'  aal2 REAL o REFORZADA, solo para propietario/administrador de la empresa (usuarios, invitaciones, datos de la empresa, establecimientos, asignaciones, destinatarios y configuración de correo, logotipo). Requiere `auth_reforzada_correo` = 1.
--   · 'fiscal_emision'  CERTIFICAR (iniciar/solicitar) y declarar el consentimiento TEST del correo de la factura: aal2 REAL, o el rol `emisor` con aal1 (si `auth_emisor_certifica_aal1` = 1), o REFORZADA de propietario/administrador (si `auth_reforzada_correo` = 1).
--   · 'sin_emisor_aal1' marca puesta a TODA operación `api.*` cuyo paso interno exige `fiscal.certificar` y que no es de emisión (resolver una operación desconocida…): el `emisor` con aal1 queda excluido; el resto de los roles, igual que antes.
-- EL ROL `emisor` NO TIENE `fiscal.certificar` por omisión (solo `fiscal.ver`): el permiso se concede con `activacion-M-Z2-emisor.sql` (decisión del propietario) y se retira con `desactivacion-M-Z2-emisor.sql`. La excepción NO se extiende a nada más: las demás operaciones sensibles siguen
-- exigiendo aal2 real o reforzada de un administrador; el emisor no tiene esos permisos y, además, la clase se lo niega.
-- NO TOCA RLS: ninguna política se debilita; el aislamiento multiempresa, la sesión viva y los permisos por rol siguen decidiendo igual. Solo cambia QUÉ NIVEL de autenticación acepta cada envoltorio `api.*`.
do $$ begin
  if to_regprocedure('public.fel__exigir_aal2()') is null or to_regprocedure('public.fel__aal2()') is null or to_regprocedure('public.fel__ctx()') is null or to_regprocedure('public.fel__parametro(text)') is null or to_regnamespace('api') is null then
    raise exception 'M-Z2 requiere M-L, M-M y M-N (fel__aal2, fel__ctx, fel__exigir_aal2, esquema api)'; end if;
end $$;

insert into public.plataforma_parametros (clave, valor, descripcion) values
  ('auth_emisor_certifica_aal1', 0, '1 = el rol emisor puede CERTIFICAR (y declarar el consentimiento TEST del correo de la factura) con aal1; no se extiende a ninguna otra operación. Exige además que el rol tenga fiscal.certificar (activacion-M-Z2-emisor.sql). 0 = como antes (aal2 real)'),
  ('auth_reforzada_correo',      0, '1 = propietario/administrador de empresa pueden cumplir las operaciones administrativas (y certificar) con verificación REFORZADA por código de correo reciente (NO es aal2); no exigen inscribir TOTP al entrar. 0 = solo aal2 real'),
  ('auth_reforzada_ventana_min', 10, 'Minutos de vigencia de la verificación reforzada por código de correo (de 1 a 60)')
on conflict (clave) do nothing;

-- ¿la sesión trae una verificación por código de correo RECIENTE? Se lee del claim `amr` del JWT (lo firma Supabase) y la sesión debe seguir viva. Con `auth_reforzada_correo` = 0 siempre es falso.
create or replace function public.fel__reforzada() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.fel__parametro('auth_reforzada_correo'), 0) = 1
     and public.fel__sesion_viva()
     and exists (
       select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) a
        where a ->> 'method' = 'otp' and (a ->> 'timestamp') ~ '^[0-9]{9,11}$'
          and to_timestamp((a ->> 'timestamp')::bigint) >  now() - make_interval(mins => least(greatest(coalesce(public.fel__parametro('auth_reforzada_ventana_min'), 10), 1), 60)::int)
          and to_timestamp((a ->> 'timestamp')::bigint) <= now() + interval '1 minute')
$$;
-- rol de la persona en SU empresa activa (la de la sesión); nulo si no hay (plataforma, sin empresa, cuenta desactivada…): sin rol no hay excepción
create or replace function public.fel__rol_en_empresa() returns text language plpgsql stable security definer set search_path = '' as $$
declare v_u uuid; v_e uuid; v_rol text;
begin
  select c.o_user, c.o_empresa into v_u, v_e from public.fel__ctx() c;
  select m.rol into v_rol from public.miembros m where m.user_id = v_u and m.empresa_id = v_e and m.activo;
  return v_rol;
exception when others then return null;
end $$;
create or replace function public.fel__exigir_nivel(p_clase text) returns void language plpgsql stable security definer set search_path = '' as $$
declare v_emisor boolean; v_refz boolean; v_rol text;
begin
  if p_clase is null or p_clase not in ('aal2', 'administrativa', 'fiscal_emision', 'sin_emisor_aal1') then raise exception 'FEL_REGLA: clase de nivel desconocida'; end if;
  if coalesce(public.fel__parametro('mfa_operaciones_sensibles'), 1) <> 1 then return; end if;   -- el mismo apagado de pruebas que fel__exigir_aal2
  if public.fel__aal2() then return; end if;                                                   -- aal2 REAL siempre vale
  v_emisor := coalesce(public.fel__parametro('auth_emisor_certifica_aal1'), 0) = 1; v_refz := coalesce(public.fel__parametro('auth_reforzada_correo'), 0) = 1;
  if p_clase = 'sin_emisor_aal1' then   -- no exigía nada antes: solo se excluye al emisor con aal1 cuando la excepción está encendida
    if v_emisor and public.fel__rol_en_empresa() = 'emisor' then raise exception 'FEL_NO_AUTORIZADO: esta operación exige verificación en dos pasos (aal2)'; end if;
    return; end if;
  if p_clase <> 'aal2' and (v_emisor or v_refz) then
    v_rol := public.fel__rol_en_empresa();
    if p_clase = 'fiscal_emision' and v_emisor and v_rol = 'emisor' then return; end if;
    if v_refz and v_rol in ('propietario', 'administrador') and public.fel__reforzada() then return; end if;
    if v_refz and v_rol in ('propietario', 'administrador') then raise exception 'FEL_NO_AUTORIZADO: esta operación exige verificación reforzada (código del correo reciente) o en dos pasos (aal2)'; end if;
  end if;
  raise exception 'FEL_NO_AUTORIZADO: esta operación exige verificación en dos pasos (aal2)';
end $$;
revoke all on function public.fel__reforzada(), public.fel__rol_en_empresa(), public.fel__exigir_nivel(text) from public, anon, authenticated;   -- las usan los envoltorios api.* (DEFINER) y las funciones de esta propuesta

-- RECLASIFICACIÓN de los envoltorios api.* que hoy llaman a fel__exigir_aal2(): SOLO los de esta lista cambian de clase; todo lo demás sigue en aal2 real (falla cerrado). Se hace sobre la definición ya existente (CREATE OR REPLACE conserva los privilegios).
-- Además, cualquier envoltorio api.X cuyo paso interno fel_op_X exija `fiscal.certificar` y no esté en la lista de emisión recibe la clase 'sin_emisor_aal1' (el emisor con aal1 no gana nada fuera de emitir).
do $$
declare r record; v_def text; v_nueva text; n_f int := 0; n_a int := 0; n_s int := 0;
  v_fiscal text[] := array['certificacion_iniciar', 'certificacion_solicitar', 'correo_consentir'];
  v_admin  text[] := array['miembro_actualizar', 'invitacion_registrar', 'invitacion_revocar', 'invitacion_registrar_est', 'empresa_datos_guardar', 'establecimiento_guardar', 'establecimiento_nombre', 'tipos_empresa_guardar', 'asignar', 'asignacion_revocar', 'supervisor', 'borrador_trasladar',
                           'correo_destinatario_agregar', 'correo_destinatario_baja', 'correo_destinatario_quitar', 'correo_config_guardar', 'correo_destinatarios_importar', 'logotipo_guardar', 'logotipo_quitar'];
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'api'::regnamespace and p.prokind = 'f' order by p.proname, p.oid loop
    v_def := pg_get_functiondef(r.oid);
    if v_def like '%perform public.fel__exigir_aal2();%' then
      if r.proname = any (v_fiscal) then v_nueva := 'fiscal_emision'; n_f := n_f + 1;
      elsif r.proname = any (v_admin) then v_nueva := 'administrativa'; n_a := n_a + 1;
      else continue; end if;
      execute replace(v_def, 'perform public.fel__exigir_aal2();', format('perform public.fel__exigir_nivel(%L);', v_nueva));
    elsif v_def not like '%fel__exigir_nivel(%' and exists (select 1 from pg_proc o where o.pronamespace = 'public'::regnamespace and o.proname = 'fel_op_' || r.proname and pg_get_functiondef(o.oid) like '%fiscal.certificar%')
          and v_def ~ '\$function\$\s*begin\s' then
      -- la marca va justo después del `begin` del cuerpo (la reversión quita exactamente este texto)
      execute regexp_replace(v_def, '(\$function\$\s*begin )', '\1perform public.fel__exigir_nivel(''sin_emisor_aal1''); ');
      n_s := n_s + 1;
    end if;
  end loop;
  raise notice 'M-Z2: % envoltorios de emisión, % administrativos, % marcados sin_emisor_aal1', n_f, n_a, n_s;
end $$;

-- Política de inscripción obligatoria de MFA (M-Y2, si está aplicada): con la excepción del emisor encendida, `fiscal.certificar` NO obliga al rol emisor a inscribir TOTP; con la verificación reforzada encendida, propietario/administrador tampoco están OBLIGADOS a inscribirlo
-- (se les pedirá un factor real solo cuando la operación lo exija). Apagadas ambas reglas, la función responde igual que la de M-Y2.
do $m$ begin
  if to_regprocedure('public.fel__rol_exige_mfa(text)') is not null then
    execute $f$
create or replace function public.fel__rol_exige_mfa(p_rol text) returns boolean language sql stable security definer set search_path = '' as $b$
  select coalesce(public.fel__parametro('mfa_operaciones_sensibles'), 1) = 1
     and not (coalesce(public.fel__parametro('auth_reforzada_correo'), 0) = 1 and p_rol in ('propietario', 'administrador'))
     and exists (select 1 from public.rol_permisos rp where rp.rol = p_rol and rp.permiso in ('usuarios.gestionar', 'empresa.editar', 'agentes.administrar', 'fiscal.certificar', 'fiscal.anular', 'fiscal.conciliar', 'establecimientos.asignar')
                  and not (p_rol = 'emisor' and rp.permiso = 'fiscal.certificar' and coalesce(public.fel__parametro('auth_emisor_certifica_aal1'), 0) = 1))
$b$ $f$;
  end if;
end $m$;

-- Estado de la política para la interfaz y el servidor (solo lectura; sin datos sensibles): qué nivel tiene la sesión y qué reglas están encendidas.
create or replace function api.nivel_autenticacion() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.fel__sesion_viva() then raise exception 'FEL_NO_AUTORIZADO: sesión no válida'; end if;
  return jsonb_build_object('aal2', public.fel__aal2(), 'reforzada', public.fel__reforzada(), 'rol', public.fel__rol_en_empresa(),
    'emisor_aal1', coalesce(public.fel__parametro('auth_emisor_certifica_aal1'), 0) = 1, 'reforzada_activa', coalesce(public.fel__parametro('auth_reforzada_correo'), 0) = 1,
    'ventana_min', least(greatest(coalesce(public.fel__parametro('auth_reforzada_ventana_min'), 10), 1), 60)::int);
end $$;
revoke all on function api.nivel_autenticacion() from public, anon;
grant execute on function api.nivel_autenticacion() to authenticated;
