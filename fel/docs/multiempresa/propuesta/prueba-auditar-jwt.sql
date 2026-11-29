-- W6 · M-Y: auditoría de una petición con JWT (`api.auditar`) y registro de accesos (`api.registrar_acceso`, `fel_acc_anonimo`). Imita a PostgREST (rol + claims). Todo en una transacción que se deshace.
-- Cada rechazo se comprueba por su MENSAJE (la defensa prevista), no por «cualquier error». Se ejecuta ANTES y DESPUÉS de M-W: la auditoría no depende de las sesiones propias que M-W retira.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.como(p_uid text, p_sesion text, p_aal text default 'aal1', p_emp text default null) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', (json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal) :: jsonb || case when p_emp is null then '{}'::jsonb else jsonb_build_object('app_metadata', jsonb_build_object('empresa_id', p_emp)) end)::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.aud(p_id bigint) returns public.auditoria language sql security definer set search_path = '' as $$ select * from public.auditoria where id = p_id $$;   -- lectura del registro como dueño (la RLS de `auditoria` no deja ver a una persona sin `auditoria.ver`)
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
insert into auth.sessions (id, user_id, aal) values
  ('94000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'aal1'), ('94000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'aal1'),
  ('94000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d1', 'aal1'), ('94000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'aal1'),
  ('94000000-0000-0000-0000-0000000000c9', '00000000-0000-0000-0000-0000000000c9', 'aal1');
-- 1) la auditoría la firma la identidad del JWT: actor = sub, empresa = la de la membresía; NINGÚN parámetro de actor ni de empresa
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000c3');
do $$ declare v bigint; f record; begin
  v := api.auditar('documento.prueba_jwt_a', 'documento', 'doc-1', '{"x": 1}'::jsonb);
  select * into f from pg_temp.aud(v);
  assert f.actor_user_id = '00000000-0000-0000-0000-0000000000c3' and f.empresa_id = '10000000-0000-0000-0000-00000000000a' and f.origen = 'fel-api' and f.accion = 'documento.prueba_jwt_a' and f.datos = '{"x": 1}'::jsonb, 'actor = sub, empresa = la de la membresía';
  assert f.actor_email = 'facta@fel.test', 'el correo del actor lo pone la base (auth.users), no el cliente';
  v := api.auditar('correo.prueba_jwt_b', 'correo', 'doc-2', '{}'::jsonb, 'fel-correo'); assert (pg_temp.aud(v)).origen = 'fel-correo', 'origen fel-correo permitido';
  v := api.auditar('receptor.prueba_jwt_c', 'receptor', '', '{"origen": "demo"}'::jsonb); assert v is not null, 'receptor permitido';
end $$;
-- 2) la persona de OTRA empresa audita a SU empresa: aunque el cliente quisiera, no hay forma de nombrar otra
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '94000000-0000-0000-0000-0000000000d1');
do $$ declare v bigint; begin v := api.auditar('documento.prueba_jwt_d', 'documento', 'doc-3'); assert (pg_temp.aud(v)).empresa_id = '10000000-0000-0000-0000-00000000000b', 'la empresa B audita a B';
  assert (pg_temp.aud(v)).actor_user_id = '00000000-0000-0000-0000-0000000000d1'; end $$;
select pg_temp.espera($$select api.auditar('documento.prueba_jwt_e', 'documento', 'x', '{}'::jsonb, 'fel-api', null)$$, 'does not exist|no function matches');
select pg_temp.espera($$select api.auditar(p_accion := 'documento.prueba_jwt_e', p_entidad := 'documento', p_entidad_id := 'x', p_actor := '00000000-0000-0000-0000-0000000000c3')$$, 'does not exist|no function matches');
select pg_temp.espera($$select api.auditar(p_accion := 'documento.prueba_jwt_e', p_entidad := 'documento', p_entidad_id := 'x', p_empresa := '10000000-0000-0000-0000-00000000000a')$$, 'does not exist|no function matches');
do $$ begin
  assert not exists (select 1 from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname in ('auditar', 'registrar_acceso') and (pg_get_function_arguments(p.oid) ~ 'p_actor|p_empresa|p_user')), 'ninguna firma recibe actor ni empresa'; end $$;
-- 3) lista CERRADA: nunca las acciones de seguridad, administración, sesión ni de acceso; entidades y orígenes fuera de lista; datos grandes o con secretos
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000c3');
select pg_temp.espera($$select api.auditar('usuario.supervisor', 'documento', 'x')$$, 'acción de auditoría no permitida');
select pg_temp.espera($$select api.auditar('demo.inicio_correcto', 'documento', 'x')$$, 'acción de auditoría no permitida');
select pg_temp.espera($$select api.auditar('invitacion.aceptar', 'documento', 'x')$$, 'acción de auditoría no permitida');
select pg_temp.espera($$select api.auditar('plataforma.empresa_crear', 'documento', 'x')$$, 'acción de auditoría no permitida');
select pg_temp.espera($$select api.auditar('acceso.login_ok', 'documento', 'x')$$, 'acción de auditoría no permitida');
select pg_temp.espera($$select api.auditar('documento.X_mayusculas', 'documento', 'x')$$, 'acción de auditoría no permitida');
select pg_temp.espera($$select api.auditar('documento.ab', 'documento', 'x')$$, 'acción de auditoría no permitida');
select pg_temp.espera($$select api.auditar(null, 'documento', 'x')$$, 'acción de auditoría no permitida');
select pg_temp.espera($$select api.auditar('documento.prueba_jwt_f', 'sesion', 'x')$$, 'entidad de auditoría no permitida');
select pg_temp.espera($$select api.auditar('documento.prueba_jwt_f', 'documento', 'x', '{}'::jsonb, 'acceso')$$, 'origen de auditoría no permitido');
select pg_temp.espera($$select api.auditar('documento.prueba_jwt_f', 'documento', 'x', jsonb_build_object('a', repeat('x', 4100)))$$, 'demasiado grandes');
select pg_temp.espera($$select api.auditar('documento.prueba_jwt_f', 'documento', 'x', '{"clave": "abc"}'::jsonb)$$, 'no pueden llevar secretos');
select pg_temp.espera($$select api.auditar('documento.prueba_jwt_f', 'documento', 'x', '{"Token": "abc"}'::jsonb)$$, 'no pueden llevar secretos');
select pg_temp.espera($$select api.auditar('documento.prueba_jwt_f', 'documento', 'x', '[1,2]'::jsonb)$$, 'deben ser un objeto');
-- 4) sin identidad, sesión ajena o revocada, cuenta desactivada, plataforma, anónimo
select pg_temp.root(); select set_config('role', 'authenticated', true); select pg_temp.espera($$select api.auditar('documento.prueba_jwt_g', 'documento', 'x')$$, 'sin identidad');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000d1'); select pg_temp.espera($$select api.auditar('documento.prueba_jwt_g', 'documento', 'x')$$, 'sesión no válida');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '99999999-0000-0000-0000-000000000000'); select pg_temp.espera($$select api.auditar('documento.prueba_jwt_g', 'documento', 'x')$$, 'sesión no válida');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c9', '94000000-0000-0000-0000-0000000000c9'); select pg_temp.espera($$select api.auditar('documento.prueba_jwt_g', 'documento', 'x')$$, 'cuenta desactivada');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000a1', '94000000-0000-0000-0000-0000000000a1'); select pg_temp.espera($$select api.auditar('documento.prueba_jwt_g', 'documento', 'x')$$, 'es de una empresa');
select pg_temp.root(); select set_config('role', 'anon', true); select pg_temp.espera($$select api.auditar('documento.prueba_jwt_g', 'documento', 'x')$$, 'permission denied');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000c3', 'aal1', '10000000-0000-0000-0000-00000000000b');   -- claim de otra empresa que no es suya
select pg_temp.espera($$select api.auditar('documento.prueba_jwt_g', 'documento', 'x')$$, 'no eres miembro activo');
-- 5) registro de accesos CON identidad: la firma es la del JWT; empresa nula para la plataforma; datos filtrados (nada de secretos ni correos completos)
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000c3');
do $$ declare v bigint; f record; e text; begin
  v := api.registrar_acceso('login_ok', '{"huella": "abcd1234abcd1234", "ip": "ff00ff00", "motivo": "ok", "clave": "SECRETO", "correo": "alguien@x.com", "token": "eyJxxx", "huella2": "x", "factor": "totp", "aal": "aal1", "rol": "emisor", "estado": "ok"}'::jsonb);
  select * into f from pg_temp.aud(v);
  assert f.accion = 'acceso.login_ok' and f.origen = 'acceso' and f.entidad = 'sesion' and f.actor_user_id = '00000000-0000-0000-0000-0000000000c3' and f.empresa_id = '10000000-0000-0000-0000-00000000000a', 'firma del JWT, empresa de la membresía';
  assert f.datos = '{"huella": "abcd1234abcd1234", "ip": "ff00ff00", "motivo": "ok", "factor": "totp", "aal": "aal1", "rol": "emisor", "estado": "ok"}'::jsonb, 'solo los campos permitidos: ' || f.datos::text;
  assert f.datos::text !~ 'SECRETO|alguien|eyJ|@', 'sin secretos ni correos';
  v := api.registrar_acceso('mfa_fallido', '{"huella": "a@b.com", "motivo": "x@y"}'::jsonb); assert (pg_temp.aud(v)).datos = '{}'::jsonb, 'un valor con @ se descarta';
  v := api.registrar_acceso('logout', jsonb_build_object('motivo', repeat('x', 200))); assert length((pg_temp.aud(v)).datos ->> 'motivo') = 64, 'valores acotados a 64';
  v := api.registrar_acceso('logout', '"cadena"'::jsonb); assert (pg_temp.aud(v)).datos = '{}'::jsonb, 'datos que no son objeto: vacío';
  foreach e in array array['login_ok', 'mfa_ok', 'mfa_fallido', 'logout', 'mfa_inscripcion_iniciada', 'mfa_inscrito', 'mfa_baja', 'clave_cambiada', 'clave_cambio_fallido', 'clave_restablecida', 'invitacion_aceptada'] loop perform api.registrar_acceso(e); end loop;
end $$;
select pg_temp.espera($$select api.registrar_acceso('inicio_correcto')$$, 'evento de acceso no permitido');
select pg_temp.espera($$select api.registrar_acceso('usuario.supervisor')$$, 'evento de acceso no permitido');
select pg_temp.espera($$select api.registrar_acceso('login_fallido')$$, 'evento de acceso no permitido');   -- los anónimos no se pueden firmar con una identidad
select pg_temp.espera($$select api.registrar_acceso(null)$$, 'evento de acceso no permitido');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000a1', '94000000-0000-0000-0000-0000000000a1');
do $$ declare v bigint; begin v := api.registrar_acceso('login_ok'); assert (pg_temp.aud(v)).empresa_id is null and (pg_temp.aud(v)).actor_user_id = '00000000-0000-0000-0000-0000000000a1', 'la plataforma se registra sin empresa'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '94000000-0000-0000-0000-0000000000d1'); select pg_temp.espera($$select api.registrar_acceso('login_ok')$$, 'sesión no válida');
select pg_temp.root(); select set_config('role', 'anon', true); select pg_temp.espera($$select api.registrar_acceso('login_ok')$$, 'permission denied');
-- 6) eventos SIN identidad: solo la conexión de la aplicación (`nexa_app`), sin actor ni empresa, lista cerrada, tope de inundación
select pg_temp.root();
do $$ declare v bigint; f record; e text; begin
  v := public.fel_acc_anonimo('login_fallido', '{"huella": "0123456789abcdef", "ip": "aa11", "correo": "x@y.com", "clave": "mala"}'::jsonb); select * into f from pg_temp.aud(v);
  assert f.actor_user_id is null and f.empresa_id is null and f.origen = 'acceso' and f.accion = 'acceso.login_fallido' and f.entidad_id = '0123456789abcdef', 'sin actor ni empresa; la huella identifica';
  assert f.datos = '{"huella": "0123456789abcdef", "ip": "aa11"}'::jsonb, 'datos filtrados: ' || f.datos::text;
  foreach e in array array['login_fallido', 'login_bloqueado', 'recuperacion_solicitada', 'recuperacion_invalida', 'recuperacion_bloqueada', 'invitacion_invalida', 'invitacion_bloqueada'] loop perform public.fel_acc_anonimo(e, '{"huella": "h"}'::jsonb); end loop;
end $$;
select pg_temp.espera($$select public.fel_acc_anonimo('login_ok')$$, 'evento de acceso no permitido');
select pg_temp.espera($$select public.fel_acc_anonimo('usuario.supervisor')$$, 'evento de acceso no permitido');
select pg_temp.espera($$select public.fel_acc_anonimo(null)$$, 'evento de acceso no permitido');
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    perform set_config('role', 'nexa_app', true);
    assert public.fel_acc_anonimo('login_bloqueado', '{"huella": "z"}'::jsonb) is not null, 'nexa_app registra eventos anónimos';
    perform set_config('role', 'postgres', true);
  end if; end $$;
select pg_temp.root(); select set_config('role', 'authenticated', true); select pg_temp.espera($$select public.fel_acc_anonimo('login_fallido')$$, 'permission denied');   -- la persona no los escribe
select pg_temp.root(); select set_config('role', 'anon', true); select pg_temp.espera($$select public.fel_acc_anonimo('login_fallido')$$, 'permission denied');
select pg_temp.root();
do $$ declare v bigint; begin
  insert into public.auditoria (accion, entidad, origen) select 'acceso.login_fallido', 'sesion', 'acceso' from generate_series(1, 600);
  v := public.fel_acc_anonimo('login_fallido', '{"huella": "inundacion"}'::jsonb); assert v is null, 'tope de inundación: el evento 601 en el minuto se descarta sin romper nada';
  assert not exists (select 1 from public.auditoria where entidad_id = 'inundacion'), 'no se escribió';
end $$;
-- 7) exposición: DEFINER con search_path vacío; `api.*` solo `authenticated`; `fel_acc_anonimo` y los ayudantes sin acceso para personas; `nexa_app` NO ve el esquema api ni `fel_auditar`
do $$ declare p pg_proc; n text; begin
  foreach n in array array['auditar', 'registrar_acceso'] loop
    select * into p from pg_proc where pronamespace = 'api'::regnamespace and proname = n;
    assert p.prosecdef and p.proconfig @> array['search_path=""'], n || ': definer con search_path vacío';
    assert has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('public', p.oid, 'execute'), n || ': solo authenticated';
  end loop;
  foreach n in array array['fel_acc_anonimo', 'fel__acceso_contexto', 'fel__datos_acceso'] loop
    select * into p from pg_proc where pronamespace = 'public'::regnamespace and proname = n;
    assert not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('public', p.oid, 'execute'), n || ': sin acceso para personas';
    if n = 'fel__acceso_contexto' then assert p.prosecdef and p.proconfig @> array['search_path=""'], n || ': definer con search_path vacío'; end if;   -- fel__datos_acceso es una función pura (sin tablas)
  end loop;
  select * into p from pg_proc where pronamespace = 'public'::regnamespace and proname = 'fel_acc_anonimo'; assert p.prosecdef and p.proconfig @> array['search_path=""'], 'fel_acc_anonimo: definer con search_path vacío';
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    assert has_function_privilege('nexa_app', 'public.fel_acc_anonimo(text, jsonb)', 'execute'), 'nexa_app puede registrar eventos anónimos';
    assert not has_schema_privilege('nexa_app', 'api', 'usage'), 'nexa_app no ve el esquema api';
    assert not has_function_privilege('nexa_app', 'public.fel_auditar(uuid, uuid, text, text, text, jsonb, text)', 'execute'), 'nexa_app sigue sin poder firmar auditoría a nombre de otro';
  end if; end $$;
select 'PRUEBAS DE AUDITORÍA CON JWT Y REGISTRO DE ACCESOS (M-Y) OK';
rollback;
