-- M-Z3 · Pruebas de DISPOSITIVOS RECONOCIDOS y de revocación de sesiones, imitando a PostgREST. Todo en una transacción que se deshace. Requiere M-Z2 y la fixture de personas.
-- Un dispositivo reconocido NUNCA sustituye a la autenticación: se prueba que registrarlo exige verificación reciente y que tenerlo no cambia el nivel de ninguna operación.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.como(p_uid text, p_sesion text, p_aal text default 'aal1', p_amr jsonb default null) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', (jsonb_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal) || case when p_amr is null then '{}'::jsonb else jsonb_build_object('amr', p_amr) end)::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.otp(p_hace_seg int) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', (extract(epoch from now()) - p_hace_seg)::bigint)) $$;
create or replace function pg_temp.msg(p_sql text) returns text language plpgsql as $$ declare v text := null; begin begin execute p_sql; exception when others then v := sqlerrm; end; return v; end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v text := pg_temp.msg(p_sql);
begin if v is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if; if v !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v, p_sql; end if; end $$;
create or replace function pg_temp.q(p_sql text) returns text language plpgsql security definer as $$ declare r text; begin execute p_sql into r; return r; end $$;
create or replace function pg_temp.did(n int) returns uuid language sql security definer as $$ select id from public.dispositivos_reconocidos where huella = encode(sha256(('dispositivo-' || n)::bytea), 'hex') $$;
create or replace function pg_temp.h(n int) returns text language sql as $$ select encode(sha256(('dispositivo-' || n)::bytea), 'hex') $$;
-- sesiones de Auth de la prueba
insert into auth.sessions (id, user_id, aal) values
  ('97000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'aal1'), ('97000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'aal2'), ('97000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c4', 'aal1'),
  ('97000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c3', 'aal1'), ('97000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000c3', 'aal1'), ('97000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000d1', 'aal1'),
  ('97000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000a1', 'aal2'), ('97000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-0000000000c2', 'aal1'), ('97000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000d2', 'aal1');
-- 0) esquema: tabla con RLS, sin privilegios para nadie, sin huella legible por la API; funciones solo para authenticated
do $$ begin
  assert (select relrowsecurity from pg_class where oid = 'public.dispositivos_reconocidos'::regclass), 'RLS activada';
  assert not has_table_privilege('authenticated', 'public.dispositivos_reconocidos', 'select') and not has_table_privilege('anon', 'public.dispositivos_reconocidos', 'select') and not has_table_privilege('authenticated', 'public.dispositivos_reconocidos', 'insert'), 'sin acceso directo a la tabla';
  assert (select count(*) from pg_policies where tablename = 'dispositivos_reconocidos') = 3 and exists (select 1 from pg_policies where tablename = 'dispositivos_reconocidos' and policyname = 'sesion_viva' and permissive = 'RESTRICTIVE'), 'políticas: propias, de empresa y sesión viva restrictiva';
  assert not has_function_privilege('anon', 'api.dispositivo_registrar(text,text)', 'execute') and has_function_privilege('authenticated', 'api.dispositivo_registrar(text,text)', 'execute'), 'funciones api solo para authenticated';
  assert not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'dispositivos_reconocidos' and column_name ~ 'ip|agente|user_agent|token|valor'), 'no guarda IP, agente de usuario ni el valor del identificador';
end $$;
-- 1) registrar: exige verificación reciente (aal2 real o código de correo con la regla encendida); la huella tiene forma fija
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1');
select pg_temp.espera($$select api.dispositivo_registrar(pg_temp.h(1), 'Android · Chrome')$$, 'verificación reciente');
select pg_temp.root(); update public.plataforma_parametros set valor = 1 where clave = 'auth_reforzada_correo';
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(700)); select pg_temp.espera($$select api.dispositivo_registrar(pg_temp.h(1), 'Android · Chrome')$$, 'verificación reciente');   -- código demasiado viejo
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(30));
select pg_temp.espera($$select api.dispositivo_registrar('no-es-una-huella', 'x')$$, 'huella de dispositivo no válida');
select pg_temp.espera($$select api.dispositivo_registrar(upper(pg_temp.h(1)), 'x')$$, 'huella de dispositivo no válida');
select pg_temp.espera($$select api.dispositivo_registrar(pg_temp.h(1), 'con <script>')$$, 'etiqueta|check');
select api.dispositivo_registrar(pg_temp.h(1), 'Android · Chrome');
select pg_temp.root();
do $$ declare r record; begin
  select * into r from public.dispositivos_reconocidos where huella = pg_temp.h(1); assert r.user_id = '00000000-0000-0000-0000-0000000000c1' and r.empresa_id = '10000000-0000-0000-0000-00000000000a' and r.revocado_en is null and r.caduca_en > now() + interval '89 days' and r.caduca_en < now() + interval '91 days', 'registrado con la caducidad por omisión (90 días) y la empresa de la sesión';
  assert (select count(*) from public.auditoria where accion = 'acceso.dispositivo_registrado' and entidad_id = r.id::text) = 1, 'registrar deja auditoría';
  assert not exists (select 1 from public.auditoria where accion like 'acceso.dispositivo%' and (datos::text like '%' || pg_temp.h(1) || '%')), 'la auditoría no lleva la huella';
end $$;
-- 2) comprobar: solo el dueño ve su dispositivo vigente; otra persona no
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1');
do $$ begin assert api.dispositivo_comprobar(pg_temp.h(1)) and not api.dispositivo_comprobar(pg_temp.h(2)) and not api.dispositivo_comprobar('x'), 'comprobar: el registrado sí, el desconocido y el mal formado no'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c4', '97000000-0000-0000-0000-000000000003', 'aal1');
do $$ begin assert not api.dispositivo_comprobar(pg_temp.h(1)), 'el dispositivo de otra persona NO vale para mí'; end $$;
-- NUNCA es un nivel: tener un dispositivo reconocido no cambia lo que exige ninguna operación
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1');
select pg_temp.espera($$select api.empresa_datos_guardar('Comercial', 'Calle 1', '22223333', 'a@fel.test')$$, 'verificación (reforzada|en dos pasos)');
-- 3) límite por persona y caducidad
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(10));
select api.dispositivo_registrar(pg_temp.h(n), 'Equipo ' || n) from generate_series(2, 5) n;
select pg_temp.espera($$select api.dispositivo_registrar(pg_temp.h(6), 'Sexto')$$, 'ya tienes 5 dispositivos');
select api.dispositivo_registrar(pg_temp.h(3), 'Equipo 3 otra vez');   -- el mismo dispositivo se renueva sin ocupar otro lugar
select pg_temp.root(); update public.dispositivos_reconocidos set caduca_en = now() - interval '1 second' where huella = pg_temp.h(5);
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1');
do $$ begin assert not api.dispositivo_comprobar(pg_temp.h(5)), 'caducado: no vale'; end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(10)); select api.dispositivo_registrar(pg_temp.h(6), 'Sexto (el caducado liberó lugar)');
-- 4) listar: los propios sin huella; los de la empresa solo con usuarios.gestionar
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare n int; begin select count(*) into n from api.dispositivos_listar(); assert n = 6, 'listar: los 6 propios (vigentes y caducados)'; assert not exists (select 1 from api.dispositivos_listar() t where t::text like '%' || pg_temp.h(1) || '%'), 'la huella no sale'; end $$;
do $$ begin assert (select count(*) from api.dispositivos_empresa_listar()) >= 6, 'el propietario ve los de su empresa'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '97000000-0000-0000-0000-000000000004', 'aal1');
select pg_temp.espera($$select * from api.dispositivos_empresa_listar()$$, 'sin permiso para ver los dispositivos');
do $$ begin assert (select count(*) from api.dispositivos_listar()) = 0, 'el emisor no ve los de otros'; end $$;
-- 5) el EMISOR (solo contraseña) registra el suyo solo con verificación reciente; con la reforzada del correo puede, sin ella no
select pg_temp.espera($$select api.dispositivo_registrar(pg_temp.h(20), 'Caja 1')$$, 'verificación reciente');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '97000000-0000-0000-0000-000000000004', 'aal1', pg_temp.otp(20)); select api.dispositivo_registrar(pg_temp.h(20), 'Caja 1');
-- 6) revocar: lo propio siempre; lo ajeno solo el administrador de la MISMA empresa con nivel suficiente; otra empresa ni siquiera sabe que existe
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '97000000-0000-0000-0000-000000000006', 'aal1', pg_temp.otp(20));
select pg_temp.espera($$select api.dispositivo_revocar(pg_temp.did(20))$$, 'ese dispositivo no existe');   -- propietario de B sobre uno de A
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1');   -- propietario de A SIN código reciente
select pg_temp.espera($$select api.dispositivo_revocar(pg_temp.did(20))$$, 'verificación (reforzada|en dos pasos)');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(20)); select api.dispositivo_revocar(pg_temp.did(20));
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '97000000-0000-0000-0000-000000000004', 'aal1');
do $$ begin assert not api.dispositivo_comprobar(pg_temp.h(20)), 'revocado por el administrador: ya no vale'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1');   -- revocar uno PROPIO no pide nivel alguno
select api.dispositivo_revocar(pg_temp.did(1));
do $$ begin assert not api.dispositivo_comprobar(pg_temp.h(1)), 'revocado por su dueño'; end $$;
select pg_temp.root();
do $$ begin assert (select count(*) from public.auditoria where accion = 'acceso.dispositivo_revocado') = 2, 'ambas revocaciones auditadas'; end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(20));
select pg_temp.espera($$select api.dispositivo_revocar(gen_random_uuid())$$, 'ese dispositivo no existe');
-- un dispositivo revocado se puede volver a registrar (con verificación reciente)
select api.dispositivo_registrar(pg_temp.h(1), 'Android · Chrome (de nuevo)');
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1'); do $$ begin assert api.dispositivo_comprobar(pg_temp.h(1)), 'registrado otra vez'; end $$;
-- 7) revocar sesiones de una persona de la empresa: solo con usuarios.gestionar y nivel administrativo; destruye sus sesiones al instante; no alcanza a otras empresas ni a la plataforma
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1');
select pg_temp.espera($$select api.sesiones_revocar('00000000-0000-0000-0000-0000000000c3')$$, 'verificación (reforzada|en dos pasos)');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '97000000-0000-0000-0000-000000000004', 'aal1', pg_temp.otp(20));
select pg_temp.espera($$select api.sesiones_revocar('00000000-0000-0000-0000-0000000000c2')$$, 'sin permiso para gestionar usuarios');   -- un emisor no revoca a nadie, ni con código de correo
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(20));
select pg_temp.espera($$select api.sesiones_revocar('00000000-0000-0000-0000-0000000000d2')$$, 'no es miembro de la empresa');   -- emisor de B
select pg_temp.espera($$select api.sesiones_revocar('00000000-0000-0000-0000-0000000000a1')$$, 'no es miembro de la empresa');   -- maestro
select pg_temp.espera($$select api.sesiones_revocar(null)$$, 'no es miembro de la empresa');
do $$ declare n int; begin
  assert pg_temp.q($q$select count(*)::text from auth.sessions where user_id = '00000000-0000-0000-0000-0000000000c3'$q$)::int = 2, 'la persona tiene 2 sesiones antes';
  n := api.sesiones_revocar('00000000-0000-0000-0000-0000000000c3'); assert n = 2, 'se revocaron sus 2 sesiones';
  assert pg_temp.q($q$select count(*)::text from auth.sessions where user_id = '00000000-0000-0000-0000-0000000000c3'$q$)::int = 0, 'sin sesiones';
  assert pg_temp.q($q$select count(*)::text from auth.sessions where user_id = '00000000-0000-0000-0000-0000000000c1'$q$)::int >= 1, 'las demás cuentas no se tocaron';
  assert pg_temp.q($q$select count(*)::text from public.dispositivos_reconocidos where user_id = '00000000-0000-0000-0000-0000000000c3' and revocado_en is null$q$)::int = 0, 'y sus dispositivos quedaron revocados';
  assert pg_temp.q($q$select count(*)::text from public.auditoria where accion = 'acceso.sesiones_revocadas'$q$)::int = 1, 'auditado';
end $$;
-- la sesión revocada deja de valer AL INSTANTE (M-L: sesión viva)
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '97000000-0000-0000-0000-000000000004', 'aal1');
select pg_temp.espera($$select api.dispositivos_listar()$$, 'sesión no válida');
-- una cuenta con DOS empresas no la revoca el administrador de una sola (lo decide la plataforma)
select pg_temp.root(); insert into public.miembros (empresa_id, user_id, rol) values ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c4', 'lector');
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(20));
select pg_temp.espera($$select api.sesiones_revocar('00000000-0000-0000-0000-0000000000c4')$$, 'más de una empresa o a la plataforma');
-- sin sesión viva ni identidad no hay nada
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-0000000fffff', 'aal1', pg_temp.otp(20));
select pg_temp.espera($$select api.dispositivo_comprobar(pg_temp.h(1))$$, 'sesión no válida'); select pg_temp.espera($$select api.dispositivo_registrar(pg_temp.h(1), 'x')$$, 'sesión no válida|sin identidad');
select pg_temp.root(); set local role anon; select pg_temp.espera($$select api.dispositivo_comprobar(pg_temp.h(1))$$, 'permission denied'); select pg_temp.root();
-- 8) con la reforzada APAGADA nadie puede registrar dispositivos con el código de correo (solo aal2 real)
select pg_temp.root(); update public.plataforma_parametros set valor = 0 where clave = 'auth_reforzada_correo'; select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000001', 'aal1', pg_temp.otp(5));
select pg_temp.espera($$select api.dispositivo_registrar(pg_temp.h(30), 'x')$$, 'verificación reciente');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '97000000-0000-0000-0000-000000000002', 'aal2'); select api.dispositivo_revocar(pg_temp.did(2)); select api.dispositivo_registrar(pg_temp.h(30), 'con aal2 real');
select 'PRUEBAS DE DISPOSITIVOS RECONOCIDOS (M-Z3) OK';
rollback;
