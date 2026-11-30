-- M-Z2 · Pruebas del NIVEL de autenticación por rol y por sensibilidad (excepción del emisor, verificación reforzada por código de correo, aal2 real), imitando a PostgREST (rol `authenticated` + claims en `request.jwt.claims`).
-- Se ejecuta sobre la cadena con la fixture de personas. Todo en una transacción que se deshace. Cada rechazo se comprueba por su MENSAJE (la defensa prevista). Prueba los dos estados de la regla: APAGADA (comportamiento de antes) y ENCENDIDA.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
-- como(usuario, sesión, aal, amr_json, empresa): amr = lista de métodos con sus instantes (epoch); nulo = sin claim
create or replace function pg_temp.como(p_uid text, p_sesion text, p_aal text default 'aal1', p_amr jsonb default null, p_emp text default null) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', (jsonb_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal)
     || case when p_amr is null then '{}'::jsonb else jsonb_build_object('amr', p_amr) end || case when p_emp is null then '{}'::jsonb else jsonb_build_object('app_metadata', jsonb_build_object('empresa_id', p_emp)) end)::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.otp(p_hace_seg int, p_metodo text default 'otp') returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('method', p_metodo, 'timestamp', (extract(epoch from now()) - p_hace_seg)::bigint)) $$;
-- ¿el rechazo es DE NIVEL (la defensa que probamos)? o ¿lo pasó y falló por otra cosa (permiso, documento inexistente…) o salió bien?
create or replace function pg_temp.nivel_bloquea(p_sql text) returns boolean language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  return v_msg is not null and v_msg ~ 'verificación (reforzada|en dos pasos)'; end $$;
create or replace function pg_temp.nivel(p_clase text) returns void language sql security definer as $$ select public.fel__exigir_nivel(p_clase) $$;   -- llama a la clase directamente (como lo hace cada envoltorio)
create or replace function pg_temp.refz() returns boolean language sql security definer as $$ select public.fel__reforzada() $$;   -- como dueño: las funciones internas no se llaman desde fuera, pero leen los MISMOS claims
create or replace function pg_temp.msg(p_sql text) returns text language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end; return v_msg; end $$;
create or replace function pg_temp.espera_nivel(p_sql text, p_ctx text) returns void language plpgsql as $$ begin if not pg_temp.nivel_bloquea(p_sql) then raise exception 'DEBÍA BLOQUEAR EL NIVEL (%): % → %', p_ctx, p_sql, coalesce(pg_temp.msg(p_sql), '(salió bien)'); end if; end $$;
create or replace function pg_temp.espera_pasa(p_sql text, p_ctx text) returns void language plpgsql as $$ begin if pg_temp.nivel_bloquea(p_sql) then raise exception 'EL NIVEL NO DEBÍA BLOQUEAR (%): % → %', p_ctx, p_sql, pg_temp.msg(p_sql); end if; end $$;
-- sesiones de Auth propias de la prueba (una por persona y nivel)
insert into auth.sessions (id, user_id, aal) select ('96000000-0000-0000-0000-' || lpad(to_hex(row_number() over ()::int), 12, '0'))::uuid, u, a from (values
  ('00000000-0000-0000-0000-0000000000c1'::uuid, 'aal1'), ('00000000-0000-0000-0000-0000000000c1', 'aal2'), ('00000000-0000-0000-0000-0000000000c4', 'aal1'), ('00000000-0000-0000-0000-0000000000c4', 'aal2'), ('00000000-0000-0000-0000-0000000000c3', 'aal1'), ('00000000-0000-0000-0000-0000000000c3', 'aal2'),
  ('00000000-0000-0000-0000-0000000000c2', 'aal1'), ('00000000-0000-0000-0000-0000000000d2', 'aal1'), ('00000000-0000-0000-0000-0000000000d1', 'aal1'), ('00000000-0000-0000-0000-0000000000a1', 'aal1'), ('00000000-0000-0000-0000-0000000000a1', 'aal2')) t(u, a);
create or replace function pg_temp.ses(p_uid text, p_aal text) returns text language sql as $$ select id::text from auth.sessions where user_id = p_uid::uuid and aal::text = p_aal and id::text like '96000000%' limit 1 $$;
create or replace function pg_temp.p(p_uid text, p_aal text default 'aal1', p_amr jsonb default null) returns void language plpgsql as $$ begin perform pg_temp.root(); perform pg_temp.como(p_uid, pg_temp.ses(p_uid, p_aal), p_aal, p_amr); end $$;
-- operaciones (los argumentos son inventados: lo que se comprueba es el NIVEL, que se evalúa ANTES de tocar nada)
create or replace function pg_temp.op(p_nombre text) returns text language sql as $$ select case p_nombre
  when 'certificacion_iniciar'   then $q$select api.certificacion_iniciar(gen_random_uuid(), 'k', 'h', 'mock')$q$
  when 'certificacion_solicitar' then $q$select api.certificacion_solicitar(gen_random_uuid(), 'k', 'h', gen_random_uuid())$q$
  when 'correo_consentir'        then $q$select api.correo_consentir('x@example.com', now(), 30, 'v1', false)$q$
  when 'operacion_desconocida'   then $q$select api.operacion_desconocida(gen_random_uuid())$q$
  when 'operacion_resolver'      then $q$select api.operacion_resolver(gen_random_uuid(), true, 'resolver', '{}'::jsonb, null, null, null)$q$
  when 'anulacion_iniciar'       then $q$select api.anulacion_iniciar(gen_random_uuid(), 'k', 'h', 'motivo de prueba', 'mock')$q$
  when 'canal_configurar'        then $q$select api.canal_configurar(gen_random_uuid(), 'mock', 'simulado', true)$q$
  when 'emisor_aprobar'          then $q$select api.emisor_aprobar(gen_random_uuid(), 1, 'aaaaaaaaaaaaaaaa')$q$
  when 'digifact_suspender'      then $q$select api.digifact_suspender()$q$
  when 'conciliacion_decidir'    then $q$select api.conciliacion_decidir(gen_random_uuid(), true, null)$q$
  when 'miembro_actualizar'      then $q$select api.miembro_actualizar(gen_random_uuid(), 'lector', '{}', '{}', true)$q$
  when 'invitacion_registrar'    then $q$select api.invitacion_registrar('nuevo@fel.test', 'lector', '{}')$q$
  when 'empresa_datos_guardar'   then $q$select api.empresa_datos_guardar('Comercial', 'Calle 1', '22223333', 'a@fel.test')$q$
  when 'logotipo_quitar'         then $q$select api.logotipo_quitar()$q$
  when 'agente_codigo_crear'     then $q$select api.agente_codigo_crear()$q$ end $$;
-- ============================================================ 0) estado por omisión: TODO APAGADO y el comportamiento es el de antes
do $$ begin
  assert (select valor from public.plataforma_parametros where clave = 'auth_emisor_certifica_aal1') = 0 and (select valor from public.plataforma_parametros where clave = 'auth_reforzada_correo') = 0 and (select valor from public.plataforma_parametros where clave = 'auth_reforzada_ventana_min') = 10, 'parámetros por omisión: apagados, ventana de 10 min';
  assert not exists (select 1 from public.rol_permisos where rol = 'emisor' and permiso = 'fiscal.certificar'), 'el rol emisor NO tiene fiscal.certificar de origen';
  assert not public.fel__rol_exige_mfa('emisor') and public.fel__rol_exige_mfa('propietario') and public.fel__rol_exige_mfa('administrador'), 'política de MFA por rol, como en M-Y2';
  assert (select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'api'::regnamespace and pg_get_functiondef(p.oid) like '%fel__exigir_aal2()%') = 'agente_codigo_crear,agente_revocar,anulacion_iniciar,anulacion_simulada_iniciar,canal_configurar,conciliacion_decidir,core_vinculo_decidir,digifact_conectar,digifact_interruptores,digifact_registrar_prueba,digifact_suspender,emisor_aprobar,emisor_guardar,orden_confirmacion_autorizar,pla_acceso_revocar,pla_acceso_solicitar', 'las operaciones que no se reclasifican (anulaciones, canales, credenciales de Digifact, emisor, agentes, conciliación, CORE, plataforma) siguen en aal2 real';
end $$;
select pg_temp.p('00000000-0000-0000-0000-0000000000c3');   -- facta (emisor), aal1
select pg_temp.espera_nivel(pg_temp.op(o), 'APAGADO: emisor aal1 ' || o) from unnest(array['certificacion_iniciar', 'certificacion_solicitar', 'correo_consentir', 'anulacion_iniciar', 'empresa_datos_guardar']) o;
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(60));   -- propa (propietario), aal1 con código de correo de hace 1 min
select pg_temp.espera_nivel(pg_temp.op(o), 'APAGADO: propietario con código de correo ' || o) from unnest(array['certificacion_iniciar', 'empresa_datos_guardar', 'invitacion_registrar', 'anulacion_iniciar']) o;
do $$ begin assert pg_temp.msg(pg_temp.op('empresa_datos_guardar')) = 'FEL_NO_AUTORIZADO: esta operación exige verificación en dos pasos (aal2)', 'APAGADO: el mensaje es EXACTAMENTE el de antes'; end $$;
do $$ begin assert not pg_temp.refz(), 'con auth_reforzada_correo = 0 la verificación reforzada nunca vale'; end $$;
-- aal2 real pasa el nivel en todas las clases
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal2');
select pg_temp.espera_pasa(pg_temp.op(o), 'aal2 real ' || o) from unnest(array['certificacion_iniciar', 'correo_consentir', 'anulacion_iniciar', 'canal_configurar', 'empresa_datos_guardar', 'operacion_resolver']) o;
-- sin la marca de operaciones sensibles (solo pruebas) todo pasa como antes
select pg_temp.root(); update public.plataforma_parametros set valor = 0 where clave = 'mfa_operaciones_sensibles'; select pg_temp.p('00000000-0000-0000-0000-0000000000c2');
select pg_temp.espera_pasa(pg_temp.op('anulacion_iniciar'), 'mfa_operaciones_sensibles = 0'); select pg_temp.root(); update public.plataforma_parametros set valor = 1 where clave = 'mfa_operaciones_sensibles';
-- operaciones marcadas «sin_emisor_aal1»: apagado = nadie cambia (el emisor sin permiso falla por permiso, no por nivel)
select pg_temp.p('00000000-0000-0000-0000-0000000000c3');
select pg_temp.espera_pasa(pg_temp.op(o), 'APAGADO: sin_emisor_aal1 no exige nada ' || o) from unnest(array['operacion_desconocida', 'operacion_resolver']) o;
-- api.nivel_autenticacion
do $$ declare j jsonb; begin j := api.nivel_autenticacion(); assert j ->> 'rol' = 'emisor' and not (j ->> 'aal2')::boolean and not (j ->> 'reforzada')::boolean and not (j ->> 'emisor_aal1')::boolean and not (j ->> 'reforzada_activa')::boolean and (j ->> 'ventana_min')::int = 10, 'nivel_autenticacion (apagado)'; end $$;
-- ============================================================ 1) EXCEPCIÓN DEL EMISOR encendida (el script de activación, tal cual)
select pg_temp.root(); \i docs/multiempresa/propuesta/activacion-M-Z2-emisor.sql
do $$ begin
  assert exists (select 1 from public.rol_permisos where rol = 'emisor' and permiso = 'fiscal.certificar') and (select valor from public.plataforma_parametros where clave = 'auth_emisor_certifica_aal1') = 1, 'la activación concede el permiso y enciende la regla';
  assert not public.fel__rol_exige_mfa('emisor'), 'con la excepción el emisor NO está obligado a inscribir TOTP (aunque tenga fiscal.certificar)';
  assert public.fel__rol_exige_mfa('propietario') and public.fel__rol_exige_mfa('administrador'), 'propietario y administrador siguen obligados';
end $$;
select pg_temp.p('00000000-0000-0000-0000-0000000000c3');   -- facta (emisor A), aal1
select pg_temp.espera_pasa(pg_temp.op(o), 'EMISOR aal1 puede ' || o) from unnest(array['certificacion_iniciar', 'certificacion_solicitar', 'correo_consentir']) o;
-- NO se extiende a nada más: ni a lo administrativo, ni a lo aal2 real, ni a lo que ejecuta el sistema o resuelve operaciones desconocidas
select pg_temp.espera_nivel(pg_temp.op(o), 'EMISOR aal1 NO puede ' || o) from unnest(array['anulacion_iniciar', 'canal_configurar', 'emisor_aprobar', 'digifact_suspender', 'conciliacion_decidir', 'agente_codigo_crear', 'miembro_actualizar', 'invitacion_registrar', 'empresa_datos_guardar', 'logotipo_quitar', 'operacion_desconocida', 'operacion_resolver']) o;
-- aunque traiga un código de correo reciente: el emisor no gana la «reforzada» (solo existe para administradores y con su regla encendida)
select pg_temp.p('00000000-0000-0000-0000-0000000000c3', 'aal1', pg_temp.otp(30));
select pg_temp.espera_nivel(pg_temp.op(o), 'EMISOR con código de correo NO puede ' || o) from unnest(array['anulacion_iniciar', 'empresa_datos_guardar', 'operacion_resolver']) o;
-- otros roles NO ganan nada con la excepción del emisor: lector, propietario y administrador con aal1 siguen bloqueados (certificar sigue siendo aal2 real para ellos)
select pg_temp.p('00000000-0000-0000-0000-0000000000c2');
select pg_temp.espera_nivel(pg_temp.op('certificacion_iniciar'), 'LECTOR aal1 no certifica');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1');
select pg_temp.espera_nivel(pg_temp.op('certificacion_iniciar'), 'PROPIETARIO aal1 sigue en aal2 real'); select pg_temp.espera_nivel(pg_temp.op('correo_consentir'), 'PROPIETARIO aal1 sigue en aal2 real (consentimiento)');
select pg_temp.p('00000000-0000-0000-0000-0000000000c4');
select pg_temp.espera_nivel(pg_temp.op('certificacion_solicitar'), 'ADMINISTRADOR aal1 sigue en aal2 real');
select pg_temp.p('00000000-0000-0000-0000-0000000000c4', 'aal2'); select pg_temp.espera_pasa(pg_temp.op('anulacion_iniciar'), 'ADMINISTRADOR aal2 como siempre');
-- el emisor de OTRA empresa (B) recibe la misma regla por su rol, pero NO ve ni toca lo de A: el aislamiento lo siguen decidiendo los permisos y la RLS (esto solo cambia el NIVEL)
select pg_temp.p('00000000-0000-0000-0000-0000000000d2');
select pg_temp.espera_pasa(pg_temp.op('certificacion_iniciar'), 'emisor de B aal1 pasa el nivel');
do $$ declare m text := pg_temp.msg($q$select api.certificacion_iniciar(gen_random_uuid(), 'k', 'h', 'mock')$q$); begin assert m !~ 'verificación (reforzada|en dos pasos)', 'el rechazo (si lo hay) NO es de nivel'; end $$;
select pg_temp.root();
do $$ begin assert (select count(*) from pg_policies where schemaname = 'public' and policyname = 'sesion_viva') > 20, 'la RLS de sesión viva sigue puesta en las tablas de empresa'; end $$;
-- mi_persona: el emisor sigue sin MFA obligatoria
select pg_temp.p('00000000-0000-0000-0000-0000000000c3');
do $$ declare p jsonb; begin p := api.mi_persona(); assert not (p ->> 'mfa_requerida')::boolean and p ->> 'rol' = 'emisor', 'mi_persona: el emisor no necesita TOTP'; end $$;
-- desactivación: todo vuelve a su origen
select pg_temp.root(); \i docs/multiempresa/propuesta/desactivacion-M-Z2-emisor.sql
do $$ begin assert not exists (select 1 from public.rol_permisos where rol = 'emisor' and permiso = 'fiscal.certificar') and (select valor from public.plataforma_parametros where clave = 'auth_emisor_certifica_aal1') = 0, 'desactivación completa'; end $$;
select pg_temp.p('00000000-0000-0000-0000-0000000000c3');
select pg_temp.espera_nivel(pg_temp.op('certificacion_iniciar'), 'tras desactivar: el emisor vuelve a aal2 real');
-- ============================================================ 2) VERIFICACIÓN REFORZADA por código de correo (NO es aal2) encendida
select pg_temp.root(); update public.plataforma_parametros set valor = 1 where clave = 'auth_reforzada_correo';
do $$ begin
  assert not public.fel__rol_exige_mfa('propietario') and not public.fel__rol_exige_mfa('administrador'), 'con la reforzada encendida, propietario/administrador no están OBLIGADOS a inscribir TOTP';
  assert not public.fel__rol_exige_mfa('emisor') and not public.fel__rol_exige_mfa('lector'), 'emisor y lector, igual';
end $$;
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(120));   -- propietario, código de correo de hace 2 min
select pg_temp.espera_pasa(pg_temp.op(o), 'REFORZADA vale para ' || o) from unnest(array['empresa_datos_guardar', 'invitacion_registrar', 'miembro_actualizar', 'logotipo_quitar', 'certificacion_iniciar', 'correo_consentir']) o;
-- lo que exige aal2 REAL sigue exigiéndolo aunque el código de correo sea de hace 2 s
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(2));
select pg_temp.espera_nivel(pg_temp.op(o), 'REFORZADA NO vale para ' || o) from unnest(array['anulacion_iniciar', 'canal_configurar', 'emisor_aprobar', 'digifact_suspender', 'conciliacion_decidir', 'agente_codigo_crear']) o;
-- la clase 'aal2' (la de todo lo no reclasificado) NO acepta la reforzada: aal2 real, siempre
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(2)); select pg_temp.espera_nivel($$select pg_temp.nivel('aal2')$$, 'clase aal2 con código de correo de hace 2 s');
select pg_temp.espera_pasa($$select pg_temp.nivel('administrativa')$$, 'clase administrativa con código de correo'); select pg_temp.espera_pasa($$select pg_temp.nivel('fiscal_emision')$$, 'clase de emisión con código de correo del propietario');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal2'); select pg_temp.espera_pasa($$select pg_temp.nivel('aal2')$$, 'clase aal2 con aal2 real');
-- administrador igual que propietario; el mensaje distingue el caso
select pg_temp.p('00000000-0000-0000-0000-0000000000c4', 'aal1', pg_temp.otp(100)); select pg_temp.espera_pasa(pg_temp.op('empresa_datos_guardar'), 'administrador con código de correo');
do $$ declare p jsonb; begin p := api.nivel_autenticacion(); assert (p ->> 'reforzada')::boolean and not (p ->> 'aal2')::boolean and (p ->> 'reforzada_activa')::boolean, 'nivel_autenticacion: reforzada, no aal2'; end $$;
-- NO vale: sin código, código viejo, de otro método, en el futuro, mal formado, sin sesión viva, y para quien no es administrador
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1');   select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'sin amr');
do $$ begin assert pg_temp.msg(pg_temp.op('empresa_datos_guardar')) like '%reforzada%', 'con la regla encendida el mensaje ofrece la verificación reforzada'; end $$;
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(601)); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'código de hace 10 min 1 s (ventana de 10)');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(599)); select pg_temp.espera_pasa(pg_temp.op('empresa_datos_guardar'), 'código de hace 9 min 59 s');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(-3600)); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'instante en el futuro');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(30, 'password')); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'método password');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(30, 'recovery')); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'método recovery');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(30, 'totp')); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'un claim «totp» en un token aal1 no es aal2 ni reforzada');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', '"otp"'::jsonb); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'amr que no es una lista');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', '[{"method":"otp","timestamp":"ayer"}]'::jsonb); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'instante mal formado');
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', '[{"method":"otp"}]'::jsonb); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'sin instante');
-- ventana configurable (1 a 60) y con tope
select pg_temp.root(); update public.plataforma_parametros set valor = 1 where clave = 'auth_reforzada_ventana_min'; select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(90)); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'ventana de 1 min: código de 90 s');
select pg_temp.root(); update public.plataforma_parametros set valor = 9999 where clave = 'auth_reforzada_ventana_min'; select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(3700)); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'tope de 60 min aunque el parámetro diga más');
select pg_temp.root(); update public.plataforma_parametros set valor = 10 where clave = 'auth_reforzada_ventana_min';
-- sesión NO viva: el token trae un código reciente pero la sesión ya no existe en Auth (revocada) → rechazada antes de mirar el nivel
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '96000000-0000-0000-0000-0000000fffff', 'aal1', pg_temp.otp(10));
do $$ begin assert not pg_temp.refz(), 'sesión no viva: la reforzada no vale'; assert pg_temp.msg(pg_temp.op('empresa_datos_guardar')) ~ 'sesión no válida|verificación', 'sin sesión viva: rechazada'; end $$;
-- quien NO es administrador no obtiene la reforzada: emisor, lector
select pg_temp.p('00000000-0000-0000-0000-0000000000c3', 'aal1', pg_temp.otp(10)); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'emisor con código: no administrativo'); select pg_temp.espera_nivel(pg_temp.op('certificacion_iniciar'), 'emisor con código y SIN excepción: no certifica');
select pg_temp.p('00000000-0000-0000-0000-0000000000c2', 'aal1', pg_temp.otp(10)); select pg_temp.espera_nivel(pg_temp.op('certificacion_iniciar'), 'lector con código');
-- la PLATAFORMA (administrador maestro) sigue exigiendo aal2 real: ni el código de correo ni la excepción le sirven; sus operaciones propias siguen en aal2
select pg_temp.p('00000000-0000-0000-0000-0000000000a1', 'aal1', pg_temp.otp(10));
do $$ begin assert pg_temp.msg($q$select api.pla_acceso_solicitar(gen_random_uuid(), 'configuracion', 'motivo de prueba', gen_random_uuid(), 1)$q$) ~ 'verificación en dos pasos|dos pasos|aal2', 'plataforma con código de correo: rechazada por nivel'; end $$;
select pg_temp.root(); update public.plataforma_parametros set valor = 0 where clave = 'auth_reforzada_correo';
select pg_temp.p('00000000-0000-0000-0000-0000000000c1', 'aal1', pg_temp.otp(10)); select pg_temp.espera_nivel(pg_temp.op('empresa_datos_guardar'), 'reforzada APAGADA de nuevo: el código de correo ya no vale');
-- ============================================================ 3) invariantes de catálogo
select pg_temp.root();
do $$ declare mal text; begin
  -- NINGÚN envoltorio api.* cuyo paso interno exija fiscal.certificar queda sin clase de nivel (certificar o sin_emisor_aal1) ni sin aal2
  select string_agg(p.proname, ', ') into mal from pg_proc p where p.pronamespace = 'api'::regnamespace and p.prokind = 'f'
     and exists (select 1 from pg_proc o where o.pronamespace = 'public'::regnamespace and o.proname = 'fel_op_' || p.proname and pg_get_functiondef(o.oid) like '%fiscal.certificar%')
     and pg_get_functiondef(p.oid) !~ 'fel__exigir_(nivel|aal2)\(';
  assert mal is null, 'envoltorios con fiscal.certificar sin clase de nivel: ' || coalesce(mal, '');
  -- las clases de nivel están en las funciones previstas y solo ahí
  assert (select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'api'::regnamespace and pg_get_functiondef(p.oid) like '%exigir_nivel(''fiscal_emision'')%') = 'certificacion_iniciar,certificacion_solicitar,correo_consentir', 'solo estas tres son de emisión';
  assert (select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'api'::regnamespace and pg_get_functiondef(p.oid) like '%exigir_nivel(''sin_emisor_aal1'')%') = 'operacion_desconocida,operacion_resolver', 'solo estas dos excluyen al emisor aal1';
  assert not exists (select 1 from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname ~ '^(anulacion|canal_|emisor_|digifact_|agente_|conciliacion|orden_confirmacion|pla_|core_)' and pg_get_functiondef(p.oid) ~ 'exigir_nivel\(''(fiscal_emision|administrativa)''\)'), 'anulaciones, canales, emisor, Digifact, agentes, conciliación, CORE y plataforma NUNCA son de emisión ni administrativas';
  -- privilegios: las funciones de nivel no se llaman desde fuera; api.nivel_autenticacion solo para authenticated
  assert not has_function_privilege('authenticated', 'public.fel__exigir_nivel(text)', 'execute') and not has_function_privilege('anon', 'public.fel__exigir_nivel(text)', 'execute') and not has_function_privilege('authenticated', 'public.fel__reforzada()', 'execute') and not has_function_privilege('authenticated', 'public.fel__rol_en_empresa()', 'execute'), 'ayudantes internos sin acceso externo';
  assert has_function_privilege('authenticated', 'api.nivel_autenticacion()', 'execute') and not has_function_privilege('anon', 'api.nivel_autenticacion()', 'execute'), 'api.nivel_autenticacion solo para authenticated';
  assert pg_temp.msg($q$select public.fel__exigir_nivel('inventada')$q$) like '%clase de nivel desconocida%', 'una clase desconocida falla cerrado';
end $$;
select 'PRUEBAS DE NIVEL DE AUTENTICACIÓN (M-Z2) OK';
rollback;
