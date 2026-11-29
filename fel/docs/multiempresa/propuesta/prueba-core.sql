-- M-CORE (v2) · pruebas de la base: sesión de CORE = sesión REAL de Supabase Auth abierta SIN contraseña permanente + arrendamiento impuesto por `fel__sesion_viva`; vínculos y solicitudes; privilegios por rol; apagado.
-- Imita a PostgREST (rol `authenticated` + claims del JWT). Superusuario; todo dentro de una transacción que se deshace. Cada rechazo se comprueba por su MENSAJE (la defensa prevista), no por «cualquier error».
-- Requiere la cadena hasta M-CORE (incluye M-L, M-M, M-N, M-W0). Funciona antes o después de M-W (no usa demo_sesiones ni demo_credenciales).
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.como(p_uid uuid, p_sesion uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
-- cuenta de FEL sintética de una persona de CORE (correo core-<12 hex>@fel.invalid, confirmado, sin contraseña)
create or replace function pg_temp.mk(p uuid) returns void language plpgsql as $$ begin insert into auth.users (id, email, email_confirmed_at) values (p, 'core-' || substr(replace(p::text, '-', ''), 1, 12) || '@fel.invalid', now()); end $$;
-- lo que haría el servidor + GoTrue: abre, «inicia sesión» en Auth (fila en auth.sessions) y confirma. Devuelve (sesión de Auth, ref)
create or replace function pg_temp.entrar(p_ce uuid, p_cu uuid, p_fel uuid, p_permisos text[], p_lease integer default 180, p_techo integer default 300, out o_sid uuid, out o_ref uuid) language plpgsql as $$
declare a jsonb;
begin
  update public.fel_core_sesiones set creada_en = now() - interval '5 minutes' where fel_user_id = p_fel and creada_en > now() - interval '1 minute';   -- (solo pruebas: now() no avanza dentro de la transacción; esto simula que pasó el tiempo para el límite de aperturas)
  a := public.fel_core_credencial_abrir(p_ce, p_cu, gen_random_uuid(), p_permisos, p_techo); o_ref := (a ->> 'ref')::uuid;
  o_sid := gen_random_uuid(); insert into auth.sessions (id, user_id, aal) values (o_sid, p_fel, 'aal1');
  if not (public.fel_core_credencial_confirmar(o_ref, o_sid, p_lease) ->> 'ok')::boolean then raise exception 'la confirmación falló'; end if;
end $$;
create or replace function pg_temp.viva(p_uid uuid, p_sid uuid) returns boolean language plpgsql as $$ declare r boolean; begin perform pg_temp.como(p_uid, p_sid); select public.fel__sesion_viva() into r; perform pg_temp.root(); return r; end $$;
create or replace function pg_temp.activos(p_fel uuid) returns integer language sql as $$ select count(*)::int from public.fel_core_sesiones where fel_user_id = p_fel and estado <> 'cerrada' $$;
create or replace function pg_temp.clave_vacia(p_fel uuid) returns boolean language sql as $$ select coalesce(encrypted_password, '') = '' from auth.users where id = p_fel $$;

-- ===================================================================== 0) datos de prueba: dos empresas de CORE aprovisionadas, personas de CORE y sus cuentas de FEL
select public.fel_sys_core_aprovisionar('c0a00000-0000-4000-8000-00000000000a', gen_random_uuid(), '{"nombre_comercial":"Core A","razon_social":"Core A, S.A.","nit":"T7770001-1"}'::jsonb, null);
select public.fel_sys_core_aprovisionar('c0b00000-0000-4000-8000-00000000000b', gen_random_uuid(), '{"nombre_comercial":"Core B","razon_social":"Core B, S.A.","nit":"T7770002-2"}'::jsonb, null);
select pg_temp.mk('f1000000-0000-4000-8000-000000000001'), pg_temp.mk('f2000000-0000-4000-8000-000000000002'), pg_temp.mk('f3000000-0000-4000-8000-000000000003'), pg_temp.mk('f4000000-0000-4000-8000-000000000004');
select public.fel_sys_core_vincular('c0a00000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Persona Uno', 'aprovisionamiento', false, public.fel__core_permisos_permitidos());
select public.fel_sys_core_vincular('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', 'Persona Dos', 'aprovisionamiento', false, array['borradores.ver', 'clientes.ver', 'empresa.ver']);
select public.fel_sys_core_vincular('c0b00000-0000-4000-8000-00000000000b', 'b1000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000003', 'Persona Uno en B', 'aprovisionamiento', false, array['borradores.ver', 'clientes.ver', 'empresa.ver']);   -- la MISMA persona de CORE en OTRA empresa: otra cuenta de FEL
-- un cliente por empresa (datos que la RLS protege)
insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) select e.empresa_id, 'CF', 'CF', 'Cliente de ' || e.core_empresa_id::text from public.core_empresas e where e.core_empresa_id in ('c0a00000-0000-4000-8000-00000000000a', 'c0b00000-0000-4000-8000-00000000000b');
do $$ begin
  assert (select count(*) from public.core_vinculos) = 3 and (select count(*) from public.miembros where activo and user_id in ('f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000002', 'f3000000-0000-4000-8000-000000000003')) = 0,
    'vinculadas, pero con membresía INACTIVA hasta tener una sesión ligada viva';
  assert (select empresa_id from public.core_empresas where core_empresa_id = 'c0a00000-0000-4000-8000-00000000000a') = 'c0a00000-0000-4000-8000-00000000000a' and (select emision_real_habilitada from public.empresas where id = 'c0a00000-0000-4000-8000-00000000000a') is false, 'mismo id que en CORE; emisión real deshabilitada';
end $$;

-- ===================================================================== 1) estructura y privilegios por rol
do $$ declare n int; n2 int; f record; begin
  assert (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('core_empresas', 'core_vinculos', 'core_solicitudes', 'fel_core_sesiones') and c.relrowsecurity) = 4, 'las 4 tablas con RLS';
  assert not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name in ('core_empresas', 'core_vinculos', 'core_solicitudes', 'fel_core_sesiones', 'zz_respaldo_m_core') and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC', 'nexa_app', 'nexa_sys')), 'ningún rol (ni la aplicación ni el sistema) toca las tablas directamente';
  assert not exists (select 1 from pg_policies where tablename in ('core_empresas', 'core_vinculos', 'core_solicitudes', 'fel_core_sesiones')), 'sin políticas: solo las funciones DEFINER las usan';
  -- todas las funciones de M-CORE en public: DEFINER con search_path vacío, nada para anon/PUBLIC/authenticated
  assert not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fel\_core\_%' or p.proname like 'fel\_sys\_core\_%' or p.proname like 'fel\_\_core\_%') and not ((p.prosecdef or p.proname = 'fel__core_permisos_permitidos') and coalesce(p.proconfig, '{}') @> array['search_path=""'])), 'DEFINER con search_path vacío (la lista permitida es inmutable, sin DEFINER, también con search_path vacío)';
  assert not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fel\_core\_%' or p.proname like 'fel\_sys\_core\_%' or p.proname like 'fel\_\_core\_%') and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 'anon y authenticated no ejecutan ninguna de public';
  assert not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fel\_\_core\_%' and has_function_privilege('service_role', p.oid, 'execute')), 'las internas (fel__core_*) no las ejecuta nadie más';
  assert has_function_privilege('service_role', 'public.fel_core_apagar()', 'execute') and has_function_privilege('service_role', 'public.fel_sys_core_limpiar()', 'execute'), 'service_role ejecuta el procedimiento de apagado y la limpieza';
  -- api: dos funciones, solo authenticated
  assert (select count(*) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'core\_%') = 2 and not exists (select 1 from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname like 'core\_%' and (has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute') or not p.prosecdef or not coalesce(p.proconfig, '{}') @> array['search_path=""'])), 'api.core_*: DEFINER, search_path vacío, solo authenticated';
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    for f in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fel\_core\_%' and p.proname <> 'fel_core_apagar' loop assert has_function_privilege('nexa_app', f.oid, 'execute'), 'nexa_app ejecuta ' || f.proname; end loop;
    assert not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fel\_sys\_core\_%' or p.proname = 'fel_core_apagar' or p.proname like 'fel\_\_core\_%') and has_function_privilege('nexa_app', p.oid, 'execute')), 'nexa_app NO ejecuta fel_sys_core_*, el apagado ni las internas: el servidor de cara al usuario no vincula personas ni crea usuarios';
    assert not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('fel_sys_core_vincular', 'fel_sys_core_aprovisionar', 'fel_sys_core_solicitudes_tomar') and has_function_privilege('nexa_app', p.oid, 'execute')), 'vincular/aprovisionar solo el sistema';
  end if;
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then
    select count(*) filter (where p.proname like 'fel\_sys\_%'), count(*) into n, n2 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype and has_function_privilege('nexa_sys', p.oid, 'execute');
    assert n = n2, 'nexa_sys sigue ejecutando SOLO fel_sys_* (' || n || ' de ' || n2 || ')';
    assert (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fel\_sys\_core\_%' and has_function_privilege('nexa_sys', p.oid, 'execute')) = (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'fel\_sys\_core\_%'), 'nexa_sys ejecuta todas las fel_sys_core_*';
    assert not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fel\_core\_%' or p.proname like 'fel\_\_core\_%') and has_function_privilege('nexa_sys', p.oid, 'execute')), 'nexa_sys no ejecuta las funciones del proceso de usuario';
  end if;
end $$;

-- ===================================================================== 2) lista permitida: subconjunto del catálogo, sin gobierno; la base limita lo que el servidor pida
do $$ begin
  assert not exists (select 1 from unnest(public.fel__core_permisos_permitidos()) x where x not in (select codigo from public.permisos_catalogo)), 'toda la lista permitida existe en el catálogo';
  assert not exists (select 1 from unnest(public.fel__core_permisos_permitidos()) x where x ~ '^(usuarios\.|conciliacion\.|agentes\.|auditoria\.|consumo\.|facturacion\.|digifact\.|fiscal\.(configurar|aprobar_emisor|conciliar)|correos\.|empresa\.logotipo|establecimientos\.(asignar|multiples))'), 'la lista permitida no contiene permisos de gobierno';
  assert public.fel__core_filtrar_permisos(array['usuarios.gestionar', 'conciliacion.aprobar', 'agentes.administrar', 'auditoria.ver', 'consumo.ver', 'facturacion.ver', 'fiscal.conciliar', 'cualquier.cosa', 'borradores.ver', 'borradores.ver']) = array['borradores.ver'], 'solo lo permitido, sin repetir';
  assert public.fel__core_filtrar_permisos(null) = '{}'::text[] and public.fel__core_filtrar_permisos('{}') = '{}'::text[], 'nada → nada';
  assert exists (select 1 from public.rol_permisos where rol = 'propietario' and permiso = 'core.vincular') and exists (select 1 from public.rol_permisos where rol = 'administrador' and permiso = 'core.vincular') and not exists (select 1 from public.rol_permisos where rol in ('emisor', 'lector') and permiso = 'core.vincular'), 'core.vincular: propietario y administrador';
end $$;

-- ===================================================================== 3) abrir: cada rechazo por su mensaje
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b9000000-0000-4000-8000-000000000009', gen_random_uuid(), array['borradores.ver'], 300)$$, 'persona sin vínculo vigente');
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['usuarios.gestionar', 'conciliacion.aprobar', 'auditoria.ver'], 300)$$, 'sin permisos de FEL');
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), null, 300)$$, 'sin permisos de FEL');
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0f00000-0000-4000-8000-0000000000ff', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver'], 300)$$, 'empresa no disponible');
do $$ declare a jsonb; v_h text; begin
  -- 3a) apertura correcta: contraseña efímera generada por la base, verificable con crypt, y la sesión aún NO sirve
  a := public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', array['borradores.ver', 'clientes.ver', 'cualquier.cosa', 'usuarios.gestionar'], 300);
  assert a ->> 'correo' = 'core-f20000000000@fel.invalid' and length(a ->> 'clave') >= 64 and a ->> 'rol' = 'lector', 'devuelve correo sintético, clave larga y el rol más cercano';
  select encrypted_password into v_h from auth.users where id = 'f2000000-0000-4000-8000-000000000002';
  assert v_h is not null and v_h <> '' and extensions.crypt(a ->> 'clave', v_h) = v_h and extensions.crypt('otra-clave', v_h) <> v_h, 'la contraseña efímera es verificable y solo esa';
  assert (select estado from public.fel_core_sesiones where ref = (a ->> 'ref')::uuid) = 'abriendo' and (select permisos from public.fel_core_sesiones where ref = (a ->> 'ref')::uuid) = array['borradores.ver', 'clientes.ver'], 'abriendo; permisos limitados por la base (se descartó lo desconocido y el gobierno)';
  assert (select clave_hasta - now() from public.fel_core_sesiones where ref = (a ->> 'ref')::uuid) <= interval '20 seconds', 'la contraseña vale a lo sumo 20 s';
  -- una apertura nueva de la misma persona reemplaza la anterior que no se confirmó
  perform public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', array['borradores.ver', 'clientes.ver'], 300);
  assert (select count(*) from public.fel_core_sesiones where fel_user_id = 'f2000000-0000-4000-8000-000000000002' and estado = 'abriendo') = 1 and (select motivo from public.fel_core_sesiones where concesion = 'c1000000-0000-4000-8000-000000000001') = 'apertura_reemplazada', 'una sola apertura pendiente por persona';
end $$;
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', array['borradores.ver'], 300)$$, 'ya abrió una sesión');
-- 3b) confirmar con la sesión de Auth de OTRA persona / inexistente / ya ligada / vencida: se rechaza, se cierra el intento y se borra la contraseña
do $$ declare v_ref uuid; v_sid uuid := gen_random_uuid(); begin
  select s.ref into v_ref from public.fel_core_sesiones s where s.concesion = 'c1000000-0000-4000-8000-000000000002';
  insert into auth.sessions (id, user_id, aal) values (v_sid, 'f1000000-0000-4000-8000-000000000001', 'aal1');   -- sesión de OTRA persona
  assert (public.fel_core_credencial_confirmar(v_ref, v_sid, 180) ->> 'ok')::boolean is false, 'debió rechazar la sesión de otra persona (sin lanzar excepción)';
  assert (select s.estado from public.fel_core_sesiones s where s.ref = v_ref) = 'cerrada' and pg_temp.clave_vacia('f2000000-0000-4000-8000-000000000002'), 'intento cerrado y contraseña borrada (el cierre SÍ persiste porque no hay excepción)';
end $$;
do $$ declare a jsonb; r jsonb; begin
  a := public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver', 'clientes.ver'], 300);
  r := public.fel_core_credencial_confirmar((a ->> 'ref')::uuid, gen_random_uuid(), 180);
  assert r ->> 'motivo' = 'sesion_de_auth_no_corresponde', 'sesión de Auth inexistente: rechazada'; assert pg_temp.clave_vacia('f2000000-0000-4000-8000-000000000002'), 'sin contraseña';
  a := public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver', 'clientes.ver'], 300);
  update public.fel_core_sesiones set vence_en = now() - interval '1 second' where ref = (a ->> 'ref')::uuid;   -- apertura que tardó demasiado
  insert into auth.sessions (id, user_id, aal) values ('a1000000-0000-4000-8000-0000000000a1', 'f2000000-0000-4000-8000-000000000002', 'aal1');
  r := public.fel_core_credencial_confirmar((a ->> 'ref')::uuid, 'a1000000-0000-4000-8000-0000000000a1', 180);
  assert r ->> 'motivo' = 'apertura_no_valida', 'apertura vencida: rechazada'; assert (select estado from public.fel_core_sesiones where ref = (a ->> 'ref')::uuid) = 'cerrada', 'y cerrada';
  perform public.fel_core_credencial_anular((a ->> 'ref')::uuid); perform public.fel_core_credencial_anular((a ->> 'ref')::uuid);   -- idempotente
  assert pg_temp.clave_vacia('f2000000-0000-4000-8000-000000000002'), 'sin contraseña tras anular';
  delete from auth.sessions where id = 'a1000000-0000-4000-8000-0000000000a1';
end $$;
-- 3c) la cuenta vinculada debe ser exactamente la sintética de CORE, exclusiva de la empresa y no de la plataforma
update auth.users set email = 'otra@persona.example' where id = 'f2000000-0000-4000-8000-000000000002';
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver'], 300)$$, 'no es una cuenta de CORE');
update auth.users set email = 'core-f20000000000@fel.invalid' where id = 'f2000000-0000-4000-8000-000000000002';
insert into public.plataforma_admins (user_id) values ('f2000000-0000-4000-8000-000000000002');
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver'], 300)$$, 'no es exclusiva');
delete from public.plataforma_admins where user_id = 'f2000000-0000-4000-8000-000000000002';
insert into public.miembros (empresa_id, user_id, rol) values ('c0b00000-0000-4000-8000-00000000000b', 'f2000000-0000-4000-8000-000000000002', 'lector');
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver'], 300)$$, 'no es exclusiva');
delete from public.miembros where empresa_id = 'c0b00000-0000-4000-8000-00000000000b' and user_id = 'f2000000-0000-4000-8000-000000000002';
-- 3d) vincular jamás toma una cuenta ajena: correo que no es el sintético, plataforma, miembro de otra empresa, ya vinculada
insert into auth.users (id, email, email_confirmed_at) values ('e0000000-0000-4000-8000-0000000000e0', 'persona.real@empresa.example', now());
select pg_temp.espera($$select public.fel_sys_core_vincular('c0a00000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-0000000000e0', 'Intruso', 'aprobacion')$$, 'no es una cuenta sintética de CORE');
select pg_temp.mk('e1000000-0000-4000-8000-0000000000e1'); insert into public.plataforma_admins (user_id) values ('e1000000-0000-4000-8000-0000000000e1');
select pg_temp.espera($$select public.fel_sys_core_vincular('c0a00000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000005', 'e1000000-0000-4000-8000-0000000000e1', 'Intruso', 'aprobacion')$$, 'no es exclusiva');
delete from public.plataforma_admins where user_id = 'e1000000-0000-4000-8000-0000000000e1';
select pg_temp.espera($$select public.fel_sys_core_vincular('c0a00000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000005', 'f3000000-0000-4000-8000-000000000003', 'Intruso', 'aprobacion')$$, 'no es exclusiva');   -- ya vinculada a otra
select pg_temp.espera($$select public.fel_sys_core_vincular('c0a00000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000005', 'f4000000-0000-4000-8000-000000000004', 'Persona', 'origen_raro')$$, 'origen de vínculo no válido');
-- idempotente: repetir un vínculo existente no crea nada nuevo
do $$ begin assert (public.fel_sys_core_vincular('c0a00000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Persona Uno', 'aprobacion') ->> 'creado')::boolean is false, 'idempotente'; end $$;

-- 3e) límite de aperturas por persona (10 por minuto): la 11.ª se rechaza en la base aunque el servidor lo pidiera
do $$ declare i int; begin
  update public.fel_core_sesiones set creada_en = now() - interval '5 minutes' where fel_user_id = 'f2000000-0000-4000-8000-000000000002';
  for i in 1 .. 10 loop perform public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver'], 300); end loop;
  begin perform public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver'], 300); assert false, 'la 11.ª debió rechazarse'; exception when others then assert sqlerrm ~ 'demasiados intentos de entrada', sqlerrm; end;
  update public.fel_core_sesiones set creada_en = now() - interval '5 minutes' where fel_user_id = 'f2000000-0000-4000-8000-000000000002';
  update public.fel_core_sesiones set estado = 'cerrada', cerrada_en = now(), clave_hasta = null, motivo = 'prueba' where fel_user_id = 'f2000000-0000-4000-8000-000000000002' and estado = 'abriendo';
  update auth.users set encrypted_password = '' where id = 'f2000000-0000-4000-8000-000000000002';
end $$;
-- ===================================================================== 4) sesión de CORE = sesión REAL de Auth; la base decide con el MISMO JWT que cualquier persona
create temp table t_s (nombre text primary key, sid uuid, ref uuid); grant select on t_s to public;
insert into t_s select 'p1', o_sid, o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', public.fel__core_permisos_permitidos());
insert into t_s select 'p2', o_sid, o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', array['borradores.ver', 'clientes.ver', 'empresa.ver']);
insert into t_s select 'p1b', o_sid, o_ref from pg_temp.entrar('c0b00000-0000-4000-8000-00000000000b', 'b1000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000003', array['borradores.ver', 'clientes.ver', 'empresa.ver']);
do $$ declare s uuid; begin
  assert pg_temp.clave_vacia('f1000000-0000-4000-8000-000000000001') and pg_temp.clave_vacia('f2000000-0000-4000-8000-000000000002') and pg_temp.clave_vacia('f3000000-0000-4000-8000-000000000003'), 'al confirmar no queda NINGUNA contraseña';
  assert (select count(*) from public.miembros where activo and user_id in ('f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000002', 'f3000000-0000-4000-8000-000000000003')) = 3, 'membresías activas mientras hay sesión ligada';
  assert public.fel_permisos_efectivos('c0a00000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-000000000002') = array['borradores.ver', 'clientes.ver', 'empresa.ver'], 'permisos efectivos = exactamente los traducidos (el rol más cercano más la diferencia)';
  assert public.fel_permisos_efectivos('c0a00000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-000000000001') = public.fel__core_permisos_permitidos(), 'el administrador de CORE recibe exactamente la lista permitida (ni usuarios.* ni auditoría)';
  assert not 'usuarios.gestionar' = any (public.fel_permisos_efectivos('c0a00000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-000000000001')), 'jamás usuarios.gestionar';
  assert not exists (select 1 from public.miembros m join public.core_vinculos v on v.fel_user_id = m.user_id where m.rol not in ('emisor', 'lector')), 'las personas de CORE nunca reciben un rol administrativo (propietario/administrador): solo emisor o lector con los permisos exactos';
  select sid into s from t_s where nombre = 'p2';
  assert pg_temp.viva('f2000000-0000-4000-8000-000000000002', s), 'sesión de CORE viva';
end $$;
-- api.mi_persona: identidad, empresa y rol los decide la base (el claim de empresa no existe; sale de la membresía)
select pg_temp.como('f2000000-0000-4000-8000-000000000002', (select sid from t_s where nombre = 'p2'));
do $$ declare p jsonb; begin p := api.mi_persona(); assert p ->> 'empresa_id' = 'c0a00000-0000-4000-8000-00000000000a' and p ->> 'rol' = 'lector' and (p ->> 'plataforma')::boolean is false and (p ->> 'aal2')::boolean is false and (p ->> 'mfa_inscrito')::boolean is false, 'mi_persona: empresa y rol de la membresía, aal1 (una sesión de CORE NO es aal2)'; end $$;
-- RLS: la persona ve los clientes de SU empresa y de ninguna otra (política restrictiva de sesión viva incluida)
do $$ begin
  assert (select count(*) from public.clientes) = 1 and (select empresa_id from public.clientes) = 'c0a00000-0000-4000-8000-00000000000a', 've solo los datos de su empresa';
  assert (select count(*) from public.clientes where empresa_id = 'c0b00000-0000-4000-8000-00000000000b') = 0, 'no ve la otra empresa';
end $$;
select pg_temp.root();
-- operación sensible: exige aal2 y la sesión de CORE es aal1 → la base lo niega (igual que con cualquier JWT)
select pg_temp.como('f1000000-0000-4000-8000-000000000001', (select sid from t_s where nombre = 'p1'));
select pg_temp.espera($$select api.core_vinculo_decidir('b9000000-0000-4000-8000-000000000009', 'aprobar')$$, 'aal2');
select pg_temp.root();
-- una sesión de Auth de la MISMA cuenta que NO está ligada a una concesión (otro inicio de sesión) no sirve: falla cerrado
insert into auth.sessions (id, user_id, aal) values ('a2000000-0000-4000-8000-0000000000a2', 'f2000000-0000-4000-8000-000000000002', 'aal1');
do $$ begin assert not pg_temp.viva('f2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-0000000000a2'), 'sesión de Auth de una cuenta de CORE sin concesión: NO sirve'; end $$;
select pg_temp.como('f2000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-0000000000a2'); select pg_temp.espera($$select api.mi_persona()$$, 'sesión no válida');
do $$ begin assert (select count(*) from public.clientes) = 0, 'y la RLS tampoco le deja ver datos'; end $$;
select pg_temp.root();
-- una persona NO vinculada a CORE (cuenta normal de FEL) se comporta exactamente como antes
select pg_temp.mk('d0000000-0000-4000-8000-0000000000d0');   -- reutiliza el generador; luego se le pone un correo normal
update auth.users set email = 'nativa@empresa.example' where id = 'd0000000-0000-4000-8000-0000000000d0';
insert into public.perfiles (user_id, nombre) values ('d0000000-0000-4000-8000-0000000000d0', 'Nativa Propietaria'); insert into public.miembros (empresa_id, user_id, rol) values ('c0a00000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-0000000000d0', 'propietario');
insert into auth.sessions (id, user_id, aal) values ('b0000000-0000-4000-8000-0000000000b0', 'd0000000-0000-4000-8000-0000000000d0', 'aal1'), ('b0000000-0100-4000-8000-0000000000b0', 'd0000000-0000-4000-8000-0000000000d0', 'aal2');
do $$ begin assert pg_temp.viva('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0000-4000-8000-0000000000b0'), 'cuenta normal de FEL: sesión viva como siempre (sin filas de CORE)'; assert not pg_temp.viva('d0000000-0000-4000-8000-0000000000d0', gen_random_uuid()), 'y una sesión inexistente no sirve'; end $$;

-- ===================================================================== 5) arrendamiento: la base corta sola
do $$ declare s uuid; r uuid; j jsonb; begin
  select sid, ref into s, r from t_s where nombre = 'p2';
  update public.fel_core_sesiones set vence_en = now() - interval '1 second' where ref = r;   -- nadie renovó (CORE o el servidor o el trabajador dejaron de responder, o se quitó FEL_CORE)
  assert not pg_temp.viva('f2000000-0000-4000-8000-000000000002', s), 'arrendamiento vencido: la sesión muere sola en la SIGUIENTE petición';
  perform pg_temp.como('f2000000-0000-4000-8000-000000000002', s);
  begin perform api.mi_persona(); assert false, 'mi_persona debió fallar'; exception when others then assert sqlerrm ~ 'sesión no válida', sqlerrm; end;
  assert (select count(*) from public.clientes) = 0, 'sin arrendamiento la RLS tampoco muestra datos';
  perform pg_temp.root();
  -- una vez vencido NO se resucita: renovar la cierra
  j := public.fel_core_lease_renovar(s, array['borradores.ver', 'clientes.ver', 'empresa.ver'], 180);
  assert (j ->> 'ok')::boolean is false, 'vencido: no se prolonga'; assert (select estado from public.fel_core_sesiones where ref = r) = 'cerrada' and (select motivo from public.fel_core_sesiones where ref = r) = 'arrendamiento_vencido', 'vencido ⇒ cerrada';
  assert not exists (select 1 from auth.sessions where id = s), 'y la sesión de Auth se borra';
end $$;
-- se vuelve a entrar (nuevo pase) y se prueban las renovaciones
update public.core_vinculos set estado = estado where core_user_id = 'b2000000-0000-4000-8000-000000000002';
update t_s set sid = x.o_sid, ref = x.o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', array['borradores.ver', 'clientes.ver', 'empresa.ver'], 60, 120) x where nombre = 'p2';
do $$ declare s uuid; r uuid; j jsonb; v1 timestamptz; begin
  select sid, ref into s, r from t_s where nombre = 'p2';
  -- el servidor (nexa_app) renueva: el arrendamiento se extiende, pero NUNCA más allá del techo de confianza (sistema_hasta)
  j := public.fel_core_lease_renovar(s, array['borradores.ver', 'clientes.ver', 'empresa.ver'], 600);
  assert (j ->> 'ok')::boolean and (select vence_en <= sistema_hasta from public.fel_core_sesiones where ref = r), 'el servidor no puede pasar del techo';
  assert (select sistema_hasta - now() from public.fel_core_sesiones where ref = r) <= interval '121 seconds', 'techo = lo que pidió la apertura (120 s)';
  -- llega el techo sin que el SISTEMA confirme: el servidor ya no puede prolongarla (un servidor comprometido que invente concesiones queda acotado)
  update public.fel_core_sesiones set sistema_hasta = now() - interval '1 second' where ref = r;
  j := public.fel_core_lease_renovar(s, array['borradores.ver', 'clientes.ver', 'empresa.ver'], 180);
  assert (j ->> 'ok')::boolean is false and j ->> 'motivo' = 'sin_confirmacion_de_sistema' and (select estado from public.fel_core_sesiones where ref = r) = 'cerrada', 'pasado el techo sin confirmación de sistema: cerrada';
end $$;
update t_s set sid = x.o_sid, ref = x.o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', array['borradores.ver', 'clientes.ver', 'empresa.ver'], 60, 120) x where nombre = 'p2';
do $$ declare s uuid; r uuid; j jsonb; begin
  select sid, ref into s, r from t_s where nombre = 'p2';
  -- el trabajador (sistema) confirma con CORE: renueva también el techo
  assert exists (select 1 from jsonb_array_elements(public.fel_sys_core_sesiones_pendientes(0, 50)) x where (x ->> 'ref')::uuid = r), 'sin confirmación de sistema aún: está pendiente de verificar';
  j := public.fel_sys_core_lease_renovar(r, array['borradores.ver', 'clientes.ver', 'empresa.ver'], 180, 600);
  assert (j ->> 'ok')::boolean and (select sistema_en is not null and sistema_hasta > now() + interval '500 seconds' from public.fel_core_sesiones where ref = r), 'el sistema renueva techo y arrendamiento';
  assert not exists (select 1 from jsonb_array_elements(public.fel_sys_core_sesiones_pendientes(60, 50)) x where (x ->> 'ref')::uuid = r), 'recién verificada: no se vuelve a consultar a CORE (sin consultas redundantes)';
  -- los permisos de CORE cambiaron: ni el servidor ni el sistema los amplían en silencio; la sesión se cierra y se entra de nuevo con un pase
  j := public.fel_sys_core_lease_renovar(r, array['borradores.ver', 'clientes.ver', 'empresa.ver', 'fiscal.certificar'], 180, 600);
  assert (j ->> 'ok')::boolean is false and j ->> 'motivo' = 'permisos_cambiaron' and (select estado from public.fel_core_sesiones where ref = r) = 'cerrada', 'permisos distintos ⇒ cerrada';
  assert not 'fiscal.certificar' = any (public.fel_permisos_efectivos('c0a00000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-000000000002')) and (select count(*) from public.miembros where user_id = 'f2000000-0000-4000-8000-000000000002' and activo) = 0, 'sin ampliar y con la membresía desactivada';
end $$;

-- ===================================================================== 6) revocación (concesión, persona, empresa, módulo) y membresía con varias sesiones
update t_s set sid = x.o_sid, ref = x.o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', array['borradores.ver', 'clientes.ver', 'empresa.ver']) x where nombre = 'p2';
do $$ declare s1 uuid; r1 uuid; e2 record; j jsonb; begin
  select sid, ref into s1, r1 from t_s where nombre = 'p2';
  select * into e2 from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', array['borradores.ver', 'clientes.ver', 'empresa.ver']);   -- segunda pestaña
  assert pg_temp.activos('f2000000-0000-4000-8000-000000000002') = 2, 'dos sesiones ligadas';
  assert (public.fel_core_revocar(s1, 'revocada') ->> 'membresia_activa')::boolean, 'quedó la otra: la membresía sigue activa';
  assert not pg_temp.viva('f2000000-0000-4000-8000-000000000002', s1) and pg_temp.viva('f2000000-0000-4000-8000-000000000002', e2.o_sid), 'revocar corta SOLO esa sesión';
  assert not exists (select 1 from auth.sessions where id = s1), 'su sesión de Auth se borra';
  j := public.fel_core_revocar(e2.o_sid, 'revocada');
  assert (j ->> 'membresia_activa')::boolean is false, 'la última ya no deja membresía activa'; assert (select count(*) from public.miembros where user_id = 'f2000000-0000-4000-8000-000000000002' and activo) = 0, 'la última desactiva la membresía';
  assert (public.fel_core_revocar(e2.o_sid, 'otra vez') ->> 'cerrada')::boolean is false, 'idempotente';
end $$;
-- empresa suspendida (módulo desactivado en CORE): cierra todas sus sesiones, desactiva membresías y suspende la empresa en FEL; las demás empresas no se tocan
do $$ declare r jsonb; sa uuid; sb uuid; begin
  select sid into sa from t_s where nombre = 'p1'; select sid into sb from t_s where nombre = 'p1b';
  assert pg_temp.viva('f1000000-0000-4000-8000-000000000001', sa) and pg_temp.viva('f3000000-0000-4000-8000-000000000003', sb), 'ambas vivas';
  r := public.fel_sys_core_empresa_estado('c0a00000-0000-4000-8000-00000000000a', 'suspendida', gen_random_uuid());
  assert (r ->> 'sesiones_cerradas')::int = 1 and not pg_temp.viva('f1000000-0000-4000-8000-000000000001', sa) and pg_temp.viva('f3000000-0000-4000-8000-000000000003', sb), 'solo la empresa A cae; la misma persona de CORE en B sigue';
  assert (select estado from public.empresas where id = 'c0a00000-0000-4000-8000-00000000000a') = 'suspendida', 'empresa suspendida en FEL';
  perform pg_temp.espera('select public.fel_core_credencial_abrir(''c0a00000-0000-4000-8000-00000000000a'', ''b1000000-0000-4000-8000-000000000001'', gen_random_uuid(), array[''borradores.ver''], 300)', 'empresa no disponible');
  perform public.fel_sys_core_empresa_estado('c0a00000-0000-4000-8000-00000000000a', 'activa', gen_random_uuid());
  assert (select estado from public.empresas where id = 'c0a00000-0000-4000-8000-00000000000a') = 'habilitada' and not pg_temp.viva('f1000000-0000-4000-8000-000000000001', sa), 'reanudar no resucita sesiones cerradas';
end $$;
update t_s set sid = x.o_sid, ref = x.o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', public.fel__core_permisos_permitidos()) x where nombre = 'p1';
-- limpieza: cierre de sesión en Auth, aperturas abandonadas, contraseñas que sobren, membresías sin sesión
do $$ declare s uuid; r uuid; a jsonb; res jsonb; begin
  select sid, ref into s, r from t_s where nombre = 'p1';
  delete from auth.sessions where id = s;   -- la persona cerró sesión (GoTrue borra la fila)
  assert not pg_temp.viva('f1000000-0000-4000-8000-000000000001', s), 'sin sesión de Auth no hay sesión';
  a := public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver', 'clientes.ver', 'empresa.ver'], 300);
  update public.fel_core_sesiones set vence_en = now() - interval '1 second', clave_hasta = now() - interval '1 second' where ref = (a ->> 'ref')::uuid;   -- el servidor murió a mitad de la apertura
  update auth.users set encrypted_password = extensions.crypt('x', extensions.gen_salt('bf')) where id = 'f3000000-0000-4000-8000-000000000003';   -- una contraseña que no debería existir
  res := public.fel_sys_core_limpiar();
  assert (select estado from public.fel_core_sesiones where ref = r) = 'cerrada' and (res ->> 'sesiones')::int >= 1, 'cierra la sesión sin sesión de Auth';
  assert (select estado from public.fel_core_sesiones where ref = (a ->> 'ref')::uuid) = 'cerrada' and (res ->> 'aperturas')::int >= 1, 'cierra la apertura abandonada';
  assert pg_temp.clave_vacia('f2000000-0000-4000-8000-000000000002') and pg_temp.clave_vacia('f3000000-0000-4000-8000-000000000003'), 'ninguna cuenta vinculada conserva contraseña';
  assert (select count(*) from public.miembros where user_id = 'f1000000-0000-4000-8000-000000000001' and activo) = 0, 'membresía desactivada';
  assert (public.fel_sys_core_limpiar() ->> 'sesiones')::int = 0, 'idempotente';
end $$;

-- ===================================================================== 7) vínculos y solicitudes: administración por la Data API (permiso core.vincular; aprobar y reactivar exigen aal2)
do $$ declare e text; begin
  -- solicitudes: una persona con pase válido pero sin vínculo deja una solicitud; no da acceso ni crea cuenta
  assert public.fel_core_solicitud_registrar('c0a00000-0000-4000-8000-00000000000a', 'b6000000-0000-4000-8000-000000000006', 'Persona Seis', 'seis@correo.example', false) = 'pendiente', 'solicitud pendiente';
  e := public.fel_core_solicitud_registrar('c0a00000-0000-4000-8000-00000000000a', 'b6000000-0000-4000-8000-000000000006', 'Persona Seis', 'seis@correo.example', false);
  assert e = 'pendiente', 'repetir sigue pendiente'; assert (select intentos from public.core_solicitudes where core_user_id = 'b6000000-0000-4000-8000-000000000006') = 2 and (select count(*) from public.core_solicitudes where core_user_id = 'b6000000-0000-4000-8000-000000000006') = 1, 'repetir no duplica; cuenta intentos';
  assert public.fel_core_solicitud_registrar('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'Persona Dos', null, false) = 'vinculada', 'una persona ya vinculada no genera solicitud';
  assert (public.fel_core_vinculo('c0a00000-0000-4000-8000-00000000000a', 'b6000000-0000-4000-8000-000000000006') ->> 'solicitud') = 'pendiente' and (public.fel_core_vinculo('c0a00000-0000-4000-8000-00000000000a', 'b6000000-0000-4000-8000-000000000006') ->> 'vinculo') is null, 'sin vínculo todavía';
  assert not exists (select 1 from public.core_vinculos where core_user_id = 'b6000000-0000-4000-8000-000000000006'), 'ninguna cuenta creada por una solicitud';
  assert (public.fel_core_vinculo('c0f00000-0000-4000-8000-0000000000ff', 'b6000000-0000-4000-8000-000000000006') ->> 'empresa')::boolean is false, 'empresa no aprovisionada';
  -- sin autovinculación salvo configuración expresa
  assert not exists (select 1 from jsonb_array_elements(public.fel_sys_core_solicitudes_tomar(false, 20)) x), 'nada listo para vincular (sin aprobar y sin autovinculación)';
end $$;
-- la empresa B no tiene personas con administración; una solicitud con permiso de administración solo se toma si el trabajador lo habilita expresamente, y solo la PRIMERA
do $$ begin
  perform public.fel_core_solicitud_registrar('c0b00000-0000-4000-8000-00000000000b', 'b7000000-0000-4000-8000-000000000007', 'Persona Siete', null, true);
  assert not exists (select 1 from jsonb_array_elements(public.fel_sys_core_solicitudes_tomar(false, 20)) x where x ->> 'origen' = 'primer_admin'), 'autovincular apagado: nunca';
  assert (select count(*) from jsonb_array_elements(public.fel_sys_core_solicitudes_tomar(true, 20)) x where x ->> 'origen' = 'primer_admin') = 0, 'con autovincular, pero la empresa B ya tiene un vínculo: no es la primera';
end $$;
select public.fel_sys_core_aprovisionar('c0c00000-0000-4000-8000-00000000000c', gen_random_uuid(), '{"nombre_comercial":"Core C","razon_social":"Core C, S.A.","nit":"T7770003-3"}'::jsonb, null);   -- empresa C sin personas vinculadas
do $$ begin
  perform public.fel_core_solicitud_registrar('c0c00000-0000-4000-8000-00000000000c', 'b8000000-0000-4000-8000-000000000008', 'Persona Ocho', null, true);
  perform public.fel_core_solicitud_registrar('c0c00000-0000-4000-8000-00000000000c', 'b9000000-0000-4000-8000-000000000009', 'Persona Nueve', null, true);
  assert (select count(*) from jsonb_array_elements(public.fel_sys_core_solicitudes_tomar(true, 20)) x where x ->> 'origen' = 'primer_admin' and x ->> 'core_empresa' = 'c0c00000-0000-4000-8000-00000000000c') = 1 and (select x ->> 'core_user' from jsonb_array_elements(public.fel_sys_core_solicitudes_tomar(true, 20)) x where x ->> 'origen' = 'primer_admin') = 'b8000000-0000-4000-8000-000000000008', 'solo la primera';
end $$;
select pg_temp.mk('f8000000-0000-4000-8000-000000000008'), pg_temp.mk('f9000000-0000-4000-8000-000000000009');
select public.fel_sys_core_vincular('c0c00000-0000-4000-8000-00000000000c', 'b8000000-0000-4000-8000-000000000008', 'f8000000-0000-4000-8000-000000000008', 'Persona Ocho', 'primer_admin', true);
select pg_temp.espera($$select public.fel_sys_core_vincular('c0c00000-0000-4000-8000-00000000000c', 'b9000000-0000-4000-8000-000000000009', 'f9000000-0000-4000-8000-000000000009', 'Persona Nueve', 'primer_admin', true)$$, 'ya tiene personas vinculadas');   -- regla atómica del primer administrador
do $$ begin assert (select estado from public.core_solicitudes where core_user_id = 'b8000000-0000-4000-8000-000000000008') = 'completada', 'la solicitud queda completada'; end $$;
-- administración por la Data API
select pg_temp.como('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0000-4000-8000-0000000000b0');   -- propietaria nativa de FEL, aal1
do $$ declare l jsonb; begin
  l := api.core_vinculos_listar();
  assert (l ->> 'conectada')::boolean and jsonb_array_length(l -> 'vinculos') = 2 and exists (select 1 from jsonb_array_elements(l -> 'solicitudes') x where x ->> 'estado' = 'pendiente' and x ->> 'nombre' = 'Persona Seis'), 'lista los vínculos y las solicitudes de SU empresa';
  assert not exists (select 1 from jsonb_array_elements(l -> 'vinculos') x where x ->> 'core_user' = 'b8000000-0000-4000-8000-000000000008'), 'no ve los vínculos de otra empresa';
end $$;
select pg_temp.espera($$select api.core_vinculo_decidir('b6000000-0000-4000-8000-000000000006', 'aprobar')$$, 'aal2');   -- dar acceso exige verificación en dos pasos
select pg_temp.espera($$select api.core_vinculo_decidir('b6000000-0000-4000-8000-000000000006', 'invento')$$, 'decisión no válida');
select pg_temp.root(); select pg_temp.como('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0100-4000-8000-0000000000b0', 'aal2');
do $$ declare r jsonb; begin r := api.core_vinculo_decidir('b6000000-0000-4000-8000-000000000006', 'aprobar'); assert r ->> 'estado' = 'aprobada', 'aprobada con aal2'; end $$;
select pg_temp.root();   -- lo siguiente lo mira el sistema (las tablas no son legibles por authenticated)
do $$ begin
  assert exists (select 1 from jsonb_array_elements(public.fel_sys_core_solicitudes_tomar(false, 20)) x where x ->> 'core_user' = 'b6000000-0000-4000-8000-000000000006' and x ->> 'origen' = 'aprobacion'), 'queda lista para que el trabajador cree la cuenta y vincule';
  assert (select decidida_por from public.core_solicitudes where core_user_id = 'b6000000-0000-4000-8000-000000000006') = 'd0000000-0000-4000-8000-0000000000d0', 'queda quién la aprobó';
  assert exists (select 1 from public.auditoria where accion = 'core.vinculo_aprobado' and actor_user_id = 'd0000000-0000-4000-8000-0000000000d0'), 'auditado con la identidad del JWT';
end $$;
select pg_temp.como('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0100-4000-8000-0000000000b0', 'aal2');
select pg_temp.espera($$select api.core_vinculo_decidir('b6000000-0000-4000-8000-000000000099', 'aprobar')$$, 'no hay una solicitud pendiente');
select pg_temp.espera($$select api.core_vinculo_decidir('b6000000-0000-4000-8000-000000000006', 'rechazar')$$, 'no hay una solicitud pendiente');   -- ya aprobada: rechazar solo opera sobre pendientes
select pg_temp.espera($$select api.core_vinculo_decidir('b6000000-0000-4000-8000-000000000006', 'revocar')$$, 'esa persona no está vinculada');
select pg_temp.root(); select public.fel_core_solicitud_registrar('c0a00000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000005', 'Persona Cinco', null, false);
select pg_temp.como('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0100-4000-8000-0000000000b0', 'aal2');
do $$ begin assert api.core_vinculo_decidir('b5000000-0000-4000-8000-000000000005', 'rechazar') ->> 'estado' = 'rechazada', 'rechazada'; end $$;
select pg_temp.root();   -- insistir no la revive y el trabajador no la toma
do $$ begin
  assert public.fel_core_solicitud_registrar('c0a00000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000005', 'Persona Cinco', null, false) = 'rechazada', 'una solicitud rechazada se queda rechazada (no se vuelve a pendiente por insistir)';
  assert not exists (select 1 from jsonb_array_elements(public.fel_sys_core_solicitudes_tomar(true, 20)) x where x ->> 'core_user' = 'b5000000-0000-4000-8000-000000000005'), 'y el trabajador no la toma';
end $$;
select pg_temp.como('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0100-4000-8000-0000000000b0', 'aal2');
select pg_temp.root();
-- el trabajador crea la cuenta (API de administración de Auth) y vincula; la persona ya puede entrar
select pg_temp.mk('f6000000-0000-4000-8000-000000000006');
select public.fel_sys_core_vincular('c0a00000-0000-4000-8000-00000000000a', 'b6000000-0000-4000-8000-000000000006', 'f6000000-0000-4000-8000-000000000006', 'Persona Seis', 'aprobacion', false, null, 'd0000000-0000-4000-8000-0000000000d0');
do $$ declare e record; begin
  assert (select estado from public.core_solicitudes where core_user_id = 'b6000000-0000-4000-8000-000000000006') = 'completada' and (select origen || decidido_por::text from public.core_vinculos where core_user_id = 'b6000000-0000-4000-8000-000000000006') = 'aprobaciond0000000-0000-4000-8000-0000000000d0', 'vínculo creado por aprobación';
  select * into e from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b6000000-0000-4000-8000-000000000006', 'f6000000-0000-4000-8000-000000000006', array['borradores.ver']);
  assert pg_temp.viva('f6000000-0000-4000-8000-000000000006', e.o_sid), 'entra por pase tras la aprobación';
end $$;
-- una persona de CORE con sesión de FEL pero sin core.vincular no administra; la que sí lo tiene (administrador de CORE) puede listar pero no aprobar sin aal2
select pg_temp.como('f6000000-0000-4000-8000-000000000006', (select s.auth_session_id from public.fel_core_sesiones s where s.fel_user_id = 'f6000000-0000-4000-8000-000000000006' and s.estado = 'activa'));
select pg_temp.espera($$select api.core_vinculos_listar()$$, 'no tienes permiso');
select pg_temp.root();
update t_s set sid = x.o_sid, ref = x.o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', public.fel__core_permisos_permitidos()) x where nombre = 'p1';
select pg_temp.como('f1000000-0000-4000-8000-000000000001', (select sid from t_s where nombre = 'p1'));
do $$ begin assert jsonb_array_length(api.core_vinculos_listar() -> 'vinculos') = 3, 'el administrador de CORE (core.vincular) lista'; end $$;
select pg_temp.espera($$select api.core_vinculo_decidir('b1000000-0000-4000-8000-000000000001', 'revocar')$$, 'no puedes revocar tu propio vínculo');
do $$ declare r jsonb; begin
  r := api.core_vinculo_decidir('b2000000-0000-4000-8000-000000000002', 'revocar');   -- revocar NO exige aal2 (quitar acceso es seguro)
  assert r ->> 'estado' = 'revocado', 'revocó el vínculo';
  assert api.core_vinculo_decidir('b2000000-0000-4000-8000-000000000002', 'revocar') ->> 'estado' = 'revocado', 'idempotente';
end $$;
select pg_temp.espera($$select api.core_vinculo_decidir('b2000000-0000-4000-8000-000000000002', 'reactivar')$$, 'aal2');   -- reactivar es dar acceso
select pg_temp.root();
select pg_temp.espera($$select public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', gen_random_uuid(), array['borradores.ver'], 300)$$, 'persona sin vínculo vigente');   -- vínculo revocado: no abre
do $$ begin assert (select estado from public.core_vinculos where core_user_id = 'b2000000-0000-4000-8000-000000000002') = 'revocado' and (public.fel_core_vinculo('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002') -> 'vinculo' ->> 'estado') = 'revocado', 'el servidor ve «revocado»'; end $$;

-- ===================================================================== 8) revocar un vínculo con sesión abierta la corta; rechazos auditados; aislamiento entre empresas; APAGADO COMPLETO
update public.core_vinculos set estado = 'activo' where core_user_id = 'b2000000-0000-4000-8000-000000000002';   -- (lo reactiva quien tiene aal2; aquí, directo)
update t_s set sid = x.o_sid, ref = x.o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', array['borradores.ver', 'clientes.ver', 'empresa.ver']) x where nombre = 'p2';
select pg_temp.como('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0000-4000-8000-0000000000b0');
do $$ declare r jsonb; sp2 uuid; begin
  select sid into sp2 from t_s where nombre = 'p2';
  assert pg_temp.viva('f2000000-0000-4000-8000-000000000002', sp2), 'p2 viva';
  perform pg_temp.como('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0000-4000-8000-0000000000b0');   -- (viva() devuelve el rol a root: se vuelve a la propietaria nativa)
  r := api.core_vinculo_decidir('b2000000-0000-4000-8000-000000000002', 'revocar'); perform pg_temp.root();
  assert (r ->> 'sesiones_cerradas')::int = 1 and not pg_temp.viva('f2000000-0000-4000-8000-000000000002', sp2) and not exists (select 1 from auth.sessions where id = sp2) and (select count(*) from public.miembros where user_id = 'f2000000-0000-4000-8000-000000000002' and activo) = 0, 'revocar el vínculo corta la sesión abierta, borra la de Auth y desactiva la membresía';
end $$;
select pg_temp.root();
do $$ declare t int; begin
  perform public.fel_core_rechazo_registrar('pase_reutilizado'); perform public.fel_core_rechazo_registrar('texto libre con datos de alguien');
  assert (select count(*) from public.auditoria where accion = 'core.pase_rechazado' and datos ->> 'motivo' = 'pase_reutilizado') = 1 and (select count(*) from public.auditoria where accion = 'core.pase_rechazado' and datos ->> 'motivo' = 'otro') = 1, 'rechazos: solo motivos de lista cerrada (lo demás es «otro»)';
  assert not exists (select 1 from public.auditoria where datos::text like '%texto libre%'), 'ningún texto libre llega a la auditoría';
end $$;
-- aislamiento: la persona de CORE de la empresa A no ve nada de B (y su otra cuenta, en B, no ve A)
update t_s set sid = x.o_sid, ref = x.o_ref from pg_temp.entrar('c0a00000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', public.fel__core_permisos_permitidos()) x where nombre = 'p1';
select pg_temp.como('f1000000-0000-4000-8000-000000000001', (select sid from t_s where nombre = 'p1'));
do $$ begin
  assert (select count(*) from public.clientes where empresa_id = 'c0b00000-0000-4000-8000-00000000000b') = 0 and (select count(*) from public.clientes) = 1, 'A no ve B';
  assert not exists (select 1 from jsonb_array_elements(api.core_vinculos_listar() -> 'vinculos') x where x ->> 'core_user' = 'b8000000-0000-4000-8000-000000000008'), 'la administración de vínculos es solo de SU empresa';
end $$;
select pg_temp.root(); do $$ begin assert public.fel_permisos_efectivos('c0b00000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-000000000001') = '{}'::text[], 'la cuenta de A no tiene permisos en B'; end $$;
select pg_temp.como('f3000000-0000-4000-8000-000000000003', (select sid from t_s where nombre = 'p1b'));
do $$ begin assert (select count(*) from public.clientes where empresa_id = 'c0a00000-0000-4000-8000-00000000000a') = 0 and (select count(*) from public.clientes) = 1, 'la misma persona de CORE en B (otra cuenta de FEL) no ve A'; end $$;
select pg_temp.root();
-- APAGADO COMPLETO: corta lo ya abierto, borra contraseñas, desactiva membresías; idempotente; con auditoría
do $$ declare j jsonb; sa uuid; sb uuid; begin
  select sid into sa from t_s where nombre = 'p1'; select sid into sb from t_s where nombre = 'p1b';
  assert pg_temp.viva('f1000000-0000-4000-8000-000000000001', sa) and pg_temp.viva('f3000000-0000-4000-8000-000000000003', sb) and pg_temp.activos('f6000000-0000-4000-8000-000000000006') >= 1, 'hay sesiones abiertas de varias empresas antes de apagar';
  perform public.fel_core_credencial_abrir('c0a00000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-000000000001', gen_random_uuid(), array['borradores.ver'], 300);   -- y una apertura con contraseña puesta
  assert not pg_temp.clave_vacia('f1000000-0000-4000-8000-000000000001'), 'hay una contraseña efímera puesta';
  j := public.fel_core_apagar();
  assert (j ->> 'sesiones_cerradas')::int >= 4, 'cerró todas: ' || j::text;
  assert not pg_temp.viva('f1000000-0000-4000-8000-000000000001', sa) and not pg_temp.viva('f3000000-0000-4000-8000-000000000003', sb), 'ninguna sesión de CORE sirve';
  assert not exists (select 1 from public.fel_core_sesiones where estado <> 'cerrada') and not exists (select 1 from auth.sessions s where s.user_id in (select fel_user_id from public.core_vinculos)), 'sin sesiones ligadas ni de Auth de cuentas de CORE';
  assert not exists (select 1 from auth.users u join public.core_vinculos v on v.fel_user_id = u.id where coalesce(u.encrypted_password, '') <> ''), 'ninguna contraseña';
  assert not exists (select 1 from public.miembros m join public.core_vinculos v on v.fel_user_id = m.user_id where m.activo), 'ninguna membresía de CORE activa';
  assert exists (select 1 from public.auditoria where accion = 'core.apagado'), 'auditado';
  assert (public.fel_core_apagar() ->> 'sesiones_cerradas')::int = 0 and (public.fel_sys_core_apagar() ->> 'sesiones_cerradas')::int = 0, 'idempotente (también por la función de sistema)';
  assert pg_temp.viva('d0000000-0000-4000-8000-0000000000d0', 'b0000000-0000-4000-8000-0000000000b0'), 'las cuentas normales de FEL no se tocan';
  assert (select count(*) from public.core_vinculos) >= 5 and (select count(*) from public.core_empresas) = 3, 'los vínculos y empresas (datos) se conservan';
end $$;
select 'PRUEBAS DE M-CORE OK';
rollback;
