-- W6 · M-W0: `api.mi_persona()` — quién es la persona del JWT según la BASE. Imita a PostgREST (rol `authenticated`/`anon` + claims). Superusuario; todo en una transacción que se deshace.
-- Cada rechazo se comprueba por su MENSAJE (la defensa prevista), no por «cualquier error».
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.como(p_uid text, p_sesion text, p_aal text default 'aal1', p_emp text default null) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', (json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal) :: jsonb || case when p_emp is null then '{}'::jsonb else jsonb_build_object('app_metadata', jsonb_build_object('empresa_id', p_emp)) end)::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
insert into auth.sessions (id, user_id, aal) values
  ('92000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'aal1'), ('92000000-0100-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'aal2'),
  ('92000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'aal1'), ('92000000-0100-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'aal2'),
  ('92000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d1', 'aal1'), ('92000000-0000-0000-0000-0000000000c9', '00000000-0000-0000-0000-0000000000c9', 'aal1'),
  ('92000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'aal1');
update public.perfiles set nombre = 'Propietaria A' where user_id = '00000000-0000-0000-0000-0000000000c1';
-- 1) persona de una empresa: nombre, empresa por membresía, rol; nada de plataforma; sin MFA inscrito ni aal2
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '92000000-0000-0000-0000-0000000000c3');
do $$ declare p jsonb; begin p := api.mi_persona();
  assert p ->> 'user_id' = '00000000-0000-0000-0000-0000000000c3' and p ->> 'empresa_id' = '10000000-0000-0000-0000-00000000000a' and p ->> 'rol' = 'emisor', 'empresa y rol salen de la membresía';
  assert p ->> 'nombre' = 'facta', 'sin nombre de perfil: la parte local del correo';
  assert (p ->> 'plataforma')::boolean is false and (p ->> 'aal2')::boolean is false and (p ->> 'mfa_inscrito')::boolean is false and (p ->> 'mfa_obligatoria')::boolean is false, 'sin plataforma, sin MFA'; end $$;
-- 2) la persona de otra empresa ve la suya; el nombre del perfil manda
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '92000000-0000-0000-0000-0000000000d1');
do $$ begin assert api.mi_persona() ->> 'empresa_id' = '10000000-0000-0000-0000-00000000000b', 'la persona de B queda en B'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '92000000-0000-0000-0000-0000000000c1');
do $$ begin assert api.mi_persona() ->> 'nombre' = 'Propietaria A', 'nombre del perfil'; end $$;
-- 3) MFA: factor TOTP verificado ⇒ mfa_inscrito; aal2 solo si el token Y la sesión guardada lo dicen
select pg_temp.root(); insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ('93000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'totp', 'verified', now(), now()),
  ('93000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'totp', 'unverified', now(), now());
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '92000000-0000-0000-0000-0000000000c1');
do $$ declare p jsonb; begin p := api.mi_persona(); assert (p ->> 'mfa_inscrito')::boolean and not (p ->> 'aal2')::boolean, 'inscrito pero aún aal1'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '92000000-0000-0000-0000-0000000000c1', 'aal2');   -- el token dice aal2 pero la sesión guardada es aal1
do $$ begin assert not (api.mi_persona() ->> 'aal2')::boolean, 'aal2 solo en el token: no vale'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '92000000-0100-0000-0000-0000000000c1', 'aal2');
do $$ begin assert (api.mi_persona() ->> 'aal2')::boolean, 'aal2 confirmado por la sesión'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '92000000-0000-0000-0000-0000000000c3');
do $$ begin assert not (api.mi_persona() ->> 'mfa_inscrito')::boolean, 'un factor SIN verificar no cuenta'; end $$;
-- 4) plataforma: sin empresa, rol maestro; mfa_obligatoria según el parámetro
select pg_temp.root(); update public.plataforma_parametros set valor = 0 where clave = 'plataforma_mfa_obligatoria'; select pg_temp.como('00000000-0000-0000-0000-0000000000a1', '92000000-0000-0000-0000-0000000000a1');
do $$ declare p jsonb; begin p := api.mi_persona(); assert (p ->> 'plataforma')::boolean and p ->> 'empresa_id' is null and p ->> 'rol' = 'maestro' and not (p ->> 'mfa_obligatoria')::boolean, 'plataforma sin empresa'; end $$;
select pg_temp.root(); update public.plataforma_parametros set valor = 1 where clave = 'plataforma_mfa_obligatoria'; select pg_temp.como('00000000-0000-0000-0000-0000000000a1', '92000000-0000-0000-0000-0000000000a1');
do $$ begin assert (api.mi_persona() ->> 'mfa_obligatoria')::boolean, 'MFA obligatoria para la plataforma'; end $$;
select pg_temp.root(); update public.plataforma_parametros set valor = 0 where clave = 'plataforma_mfa_obligatoria';
-- 5) varias empresas: sin selector, empresa nula (el servidor responde claro); con selector propio, esa; con uno ajeno, error
select pg_temp.root(); insert into public.miembros (empresa_id, user_id, rol) values ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c1', 'lector');
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '92000000-0000-0000-0000-0000000000c1');
do $$ begin assert api.mi_persona() ->> 'empresa_id' is null, 'varias empresas sin selector: sin empresa'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '92000000-0000-0000-0000-0000000000c1', 'aal1', '10000000-0000-0000-0000-00000000000b');
do $$ begin assert api.mi_persona() ->> 'empresa_id' = '10000000-0000-0000-0000-00000000000b' and api.mi_persona() ->> 'rol' = 'lector', 'el selector elige entre las propias'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '92000000-0000-0000-0000-0000000000c1', 'aal1', '10000000-0000-0000-0000-0000000000ff');
select pg_temp.espera($$select api.mi_persona()$$, 'no eres miembro activo');
-- 6) sin identidad / sesión ajena o inexistente / cuenta desactivada / anónimo: la base rechaza
select pg_temp.root(); select set_config('role', 'authenticated', true); select pg_temp.espera($$select api.mi_persona()$$, 'sin identidad');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '92000000-0000-0000-0000-0000000000d1'); select pg_temp.espera($$select api.mi_persona()$$, 'sesión no válida');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '99999999-0000-0000-0000-000000000000'); select pg_temp.espera($$select api.mi_persona()$$, 'sesión no válida');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c9', '92000000-0000-0000-0000-0000000000c9'); select pg_temp.espera($$select api.mi_persona()$$, 'cuenta desactivada');
select pg_temp.root(); select set_config('role', 'anon', true); select pg_temp.espera($$select api.mi_persona()$$, 'permission denied');
-- revocación inmediata: se borra la sesión y la MISMA llamada deja de servir
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '92000000-0000-0000-0000-0000000000d1'); do $$ begin perform api.mi_persona(); end $$;
select pg_temp.root(); delete from auth.sessions where id = '92000000-0000-0000-0000-0000000000d1'; select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '92000000-0000-0000-0000-0000000000d1');
select pg_temp.espera($$select api.mi_persona()$$, 'sesión no válida');
-- 7) exposición: SECURITY DEFINER, search_path vacío, sin parámetros, solo authenticated
select pg_temp.root();
do $$ declare p pg_proc; begin select * into p from pg_proc where pronamespace = 'api'::regnamespace and proname = 'mi_persona';
  assert p.prosecdef and p.proconfig @> array['search_path=""'], 'definer con search_path vacío'; assert p.pronargs = 0, 'sin parámetros de identidad';
  assert has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'), 'solo authenticated'; end $$;
select 'PRUEBAS DE api.mi_persona OK';
rollback;
