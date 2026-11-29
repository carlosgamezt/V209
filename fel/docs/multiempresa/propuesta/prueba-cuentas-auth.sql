-- W6 · M-Y2: política de MFA por rol (`fel__rol_exige_mfa`, `api.mi_persona` ampliada) y aceptación de invitaciones por Supabase Auth (`api.invitacion_aceptar`). Imita a PostgREST. Todo en una transacción que se deshace.
-- Cada rechazo se comprueba por su MENSAJE (la defensa prevista). Se ejecuta ANTES y DESPUÉS de M-W.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.como(p_uid text, p_sesion text, p_aal text default 'aal1', p_emp text default null) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', (json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal) :: jsonb || case when p_emp is null then '{}'::jsonb else jsonb_build_object('app_metadata', jsonb_build_object('empresa_id', p_emp)) end)::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.q(p_sql text) returns text language plpgsql security definer set search_path = '' as $$ declare r text; begin execute p_sql into r; return r; end $$;   -- lectura como dueño (la RLS limita lo que ve cada persona)
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
-- cuentas nuevas: n1 (invitada con correo confirmado), n2 (correo SIN confirmar), n3 (invitada a una empresa y luego revocada), n4 (invitación vencida), n5 (invitada a la empresa B)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000e1', 'nueva1@fel.test', now()), ('00000000-0000-0000-0000-0000000000e2', 'nueva2@fel.test', null), ('00000000-0000-0000-0000-0000000000e3', 'nueva3@fel.test', now()),
  ('00000000-0000-0000-0000-0000000000e4', 'nueva4@fel.test', now()), ('00000000-0000-0000-0000-0000000000e5', 'nueva5@fel.test', now());
insert into auth.sessions (id, user_id, aal) values
  ('95000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e1', 'aal1'), ('95000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e2', 'aal1'), ('95000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000e3', 'aal1'),
  ('95000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000e4', 'aal1'), ('95000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000e5', 'aal1'),
  ('95000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'aal1'), ('95000000-0100-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'aal2'), ('95000000-0100-0000-0000-0000000000c4', '00000000-0000-0000-0000-0000000000c4', 'aal2'),
  ('95000000-0100-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d1', 'aal2'), ('95000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000c2', 'aal1'), ('95000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'aal1'),
  ('95000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'aal1'), ('95000000-0000-0000-0000-0000000000c9', '00000000-0000-0000-0000-0000000000c9', 'aal1');
-- 1) política de MFA por rol: derivada de la que ya aplica la base (parámetro `mfa_operaciones_sensibles` + permisos de las operaciones sensibles)
do $$ begin
  assert public.fel__rol_exige_mfa('propietario') and public.fel__rol_exige_mfa('administrador'), 'roles administrativos: exigen MFA';
  assert not public.fel__rol_exige_mfa('emisor') and not public.fel__rol_exige_mfa('lector'), 'emisor y lector: no';
  assert not public.fel__rol_exige_mfa('no_existe') and not public.fel__rol_exige_mfa(null), 'rol desconocido o nulo: no';
  update public.plataforma_parametros set valor = 0 where clave = 'mfa_operaciones_sensibles';
  assert not public.fel__rol_exige_mfa('propietario'), 'con el parámetro de operaciones sensibles en 0 (solo pruebas) no se exige';
  update public.plataforma_parametros set valor = 1 where clave = 'mfa_operaciones_sensibles';
end $$;
-- 2) api.mi_persona: conserva lo de M-W0 y agrega `mfa_requerida` e `invitaciones_pendientes`
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '95000000-0000-0000-0000-0000000000c1');
do $$ declare p jsonb; begin p := api.mi_persona(); assert (p ->> 'mfa_requerida')::boolean and p ->> 'rol' = 'propietario' and not (p ->> 'mfa_obligatoria')::boolean and (p ->> 'invitaciones_pendientes')::int = 0, 'propietario: MFA requerida por rol'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '95000000-0000-0000-0000-0000000000c3');
do $$ declare p jsonb; begin p := api.mi_persona(); assert not (p ->> 'mfa_requerida')::boolean and p ->> 'rol' = 'emisor', 'emisor: no se exige'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c2', '95000000-0000-0000-0000-0000000000c2');
do $$ declare p jsonb; begin p := api.mi_persona(); assert not (p ->> 'mfa_requerida')::boolean and p ->> 'rol' = 'lector', 'lector: no se exige'; end $$;
select pg_temp.root(); update public.plataforma_parametros set valor = 0 where clave = 'plataforma_mfa_obligatoria'; select pg_temp.como('00000000-0000-0000-0000-0000000000a1', '95000000-0000-0000-0000-0000000000a1');
do $$ declare p jsonb; begin p := api.mi_persona(); assert (p ->> 'plataforma')::boolean and not (p ->> 'mfa_requerida')::boolean, 'plataforma sin la política obligatoria: no se exige'; end $$;
select pg_temp.root(); update public.plataforma_parametros set valor = 1 where clave = 'plataforma_mfa_obligatoria'; select pg_temp.como('00000000-0000-0000-0000-0000000000a1', '95000000-0000-0000-0000-0000000000a1');
do $$ declare p jsonb; begin p := api.mi_persona(); assert (p ->> 'mfa_requerida')::boolean and (p ->> 'mfa_obligatoria')::boolean, 'plataforma con MFA obligatoria: requerida'; end $$;
select pg_temp.root(); update public.plataforma_parametros set valor = 0 where clave = 'plataforma_mfa_obligatoria';
-- cuenta DESACTIVADA: sigue rechazada; cuenta SIN perfil (invitada que aún no aceptó): identificada pero sin empresa ni rol
select pg_temp.como('00000000-0000-0000-0000-0000000000c9', '95000000-0000-0000-0000-0000000000c9'); select pg_temp.espera($$select api.mi_persona()$$, 'cuenta desactivada');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e1', '95000000-0000-0000-0000-0000000000e1');
do $$ declare p jsonb; begin p := api.mi_persona(); assert p ->> 'empresa_id' is null and p ->> 'rol' is null and not (p ->> 'plataforma')::boolean and not (p ->> 'mfa_requerida')::boolean and p ->> 'nombre' = 'nueva1', 'sin perfil: sin empresa ni rol'; end $$;
-- 3) invitaciones: quien invita pasa por la jerarquía y el aal2 de siempre; la persona invitada acepta con SU identidad de Auth (correo confirmado), sin elegir rol ni empresa
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '95000000-0000-0000-0000-0000000000c1');   -- aal1: no puede invitar
select pg_temp.espera($$select api.invitacion_registrar('nueva1@fel.test', 'emisor', array[]::text[])$$, 'aal2|dos pasos');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c4', '95000000-0100-0000-0000-0000000000c4', 'aal2');   -- administrador de A, aal2
select pg_temp.espera($$select api.invitacion_registrar('nueva1@fel.test', 'propietario', array[]::text[])$$, 'no puedes asignar ese rol');   -- escalada de rol: un administrador no crea propietarios
select pg_temp.espera($$select api.invitacion_registrar('nueva1@fel.test', 'administrador', array[]::text[])$$, 'no puedes asignar ese rol');
select pg_temp.espera($$select api.invitacion_registrar('nueva1@fel.test', 'emisor', array['permiso.inexistente'])$$, 'permisos que no existen');   -- ni permisos fuera del catálogo
create temp table t_inv (k text primary key, id uuid);
grant all on t_inv to public;
do $$ begin
  insert into t_inv values ('e1', api.invitacion_registrar('nueva1@fel.test', 'emisor', array[]::text[]));
  insert into t_inv values ('e2', api.invitacion_registrar('nueva2@fel.test', 'lector', array[]::text[]));
  insert into t_inv values ('e3', api.invitacion_registrar('nueva3@fel.test', 'lector', array[]::text[]));
  insert into t_inv values ('e4', api.invitacion_registrar('nueva4@fel.test', 'emisor', array[]::text[]));
end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '95000000-0100-0000-0000-0000000000d1', 'aal2');   -- propietario de B invita a nueva5
do $$ begin insert into t_inv values ('e5', api.invitacion_registrar('nueva5@fel.test', 'emisor', array[]::text[])); end $$;
-- revocación: solo la empresa que invitó (otra empresa no puede ni verla); la de la empresa A se revoca (e3)
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '95000000-0100-0000-0000-0000000000c1', 'aal2');
do $$ declare v uuid := (select id from t_inv where k = 'e5'); begin
  begin perform api.invitacion_revocar(v); raise exception 'NO DEBIÓ REVOCAR la invitación de otra empresa'; exception when others then assert sqlerrm ~ 'invitación pendiente no encontrada', 'otra empresa: ' || sqlerrm; end;
  perform api.invitacion_revocar((select id from t_inv where k = 'e3')); end $$;
select pg_temp.root(); update public.invitaciones set expira_en = now() - interval '1 day' where id = (select id from t_inv where k = 'e4');
-- 3a) e1: invitación vigente → la base la ve en mi_persona; acepta; rol y empresa son los de la invitación; el nombre se fija una sola vez
select pg_temp.como('00000000-0000-0000-0000-0000000000e1', '95000000-0000-0000-0000-0000000000e1');
do $$ declare p jsonb; n int; begin
  p := api.mi_persona(); assert (p ->> 'invitaciones_pendientes')::int = 1 and p ->> 'empresa_id' is null, 've su invitación pendiente, aún sin empresa';
  begin perform api.invitacion_aceptar('ab'); raise exception 'NO DEBIÓ'; exception when others then assert sqlerrm ~ 'nombre debe tener', 'nombre corto: ' || sqlerrm; end;
  n := api.invitacion_aceptar('Nueva Uno'); assert n = 1, 'aceptó una invitación';
  p := api.mi_persona(); assert p ->> 'empresa_id' = '10000000-0000-0000-0000-00000000000a' and p ->> 'rol' = 'emisor' and p ->> 'nombre' = 'Nueva Uno' and (p ->> 'invitaciones_pendientes')::int = 0 and not (p ->> 'mfa_requerida')::boolean, 'membresía de la invitación: empresa A, emisor';
  assert pg_temp.q(format('select estado from public.invitaciones where id = %L', (select id from t_inv where k = 'e1'))) = 'aceptada', 'invitación marcada aceptada';
  assert api.invitacion_aceptar('Otro Nombre') = 0, 'reutilizar la invitación: 0 aceptadas';
  assert pg_temp.q($q$select nombre from public.perfiles where user_id = '00000000-0000-0000-0000-0000000000e1'$q$) = 'Nueva Uno', 'el nombre ya fijado no se pisa';
  assert pg_temp.q($q$select count(*) from public.miembros where user_id = '00000000-0000-0000-0000-0000000000e1'$q$) = '1', 'una sola membresía';
  assert pg_temp.q($q$select count(*) from public.auditoria where accion = 'invitacion.aceptar' and actor_user_id = '00000000-0000-0000-0000-0000000000e1' and empresa_id = '10000000-0000-0000-0000-00000000000a'$q$) = '1', 'auditada con la identidad de la persona que aceptó';
end $$;
-- 3b) correo SIN confirmar: no acepta (la invitación llega al buzón de otra persona hasta que se confirme)
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e2', '95000000-0000-0000-0000-0000000000e2');
do $$ begin assert (api.mi_persona() ->> 'invitaciones_pendientes')::int = 0, 'sin confirmar: no cuenta'; end $$;
select pg_temp.espera($$select api.invitacion_aceptar()$$, 'correo confirmado');
-- 3c) invitación revocada (e3) y vencida (e4): 0 aceptadas, sin membresía
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e3', '95000000-0000-0000-0000-0000000000e3');
do $$ begin begin perform api.invitacion_aceptar(); raise exception 'NO DEBIÓ ACEPTAR una invitación revocada'; exception when others then assert sqlerrm ~ 'no tienes una invitación vigente', 'revocada: ' || sqlerrm; end; assert pg_temp.q($q$select count(*) from public.miembros where user_id = '00000000-0000-0000-0000-0000000000e3'$q$) = '0', 'sin membresía'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e4', '95000000-0000-0000-0000-0000000000e4');
do $$ begin assert (api.mi_persona() ->> 'invitaciones_pendientes')::int = 0, 'vencida: no cuenta'; begin perform api.invitacion_aceptar(); raise exception 'NO DEBIÓ ACEPTAR una invitación vencida'; exception when others then assert sqlerrm ~ 'no tienes una invitación vigente', 'vencida: ' || sqlerrm; end; assert pg_temp.q($q$select count(*) from public.miembros where user_id = '00000000-0000-0000-0000-0000000000e4'$q$) = '0', 'sin membresía'; end $$;
-- 3d) la invitación de la empresa B solo da acceso a B (aislamiento entre empresas)
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e5', '95000000-0000-0000-0000-0000000000e5');
do $$ begin assert api.invitacion_aceptar() = 1; assert (api.mi_persona() ->> 'empresa_id') = '10000000-0000-0000-0000-00000000000b', 'quedó en B'; assert pg_temp.q($q$select count(*) from public.miembros where user_id = '00000000-0000-0000-0000-0000000000e5' and empresa_id = '10000000-0000-0000-0000-00000000000a'$q$) = '0', 'y no en A'; end $$;
-- 3e) la identidad y el correo salen de Auth: la función no recibe correo, rol, empresa ni usuario; una cuenta desactivada, sin sesión viva, anónima o sin identidad no acepta
select pg_temp.root();
do $$ begin assert (select pg_get_function_arguments(p.oid) from pg_proc p where p.pronamespace = 'api'::regnamespace and p.proname = 'invitacion_aceptar') = 'p_nombre text DEFAULT NULL::text', 'solo recibe el nombre'; end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000c9', '95000000-0000-0000-0000-0000000000c9'); select pg_temp.espera($$select api.invitacion_aceptar()$$, 'cuenta desactivada');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e1', '95000000-0000-0000-0000-0000000000e2'); select pg_temp.espera($$select api.invitacion_aceptar()$$, 'sesión no válida');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e1', '99999999-0000-0000-0000-000000000000'); select pg_temp.espera($$select api.invitacion_aceptar()$$, 'sesión no válida');
select pg_temp.root(); select set_config('role', 'authenticated', true); select pg_temp.espera($$select api.invitacion_aceptar()$$, 'sin identidad');
select pg_temp.root(); select set_config('role', 'anon', true); select pg_temp.espera($$select api.invitacion_aceptar()$$, 'permission denied');
-- 3f) establecimiento en la invitación (opcional): permiso y aal2 de siempre + `establecimientos.asignar` y un establecimiento ACTIVO de SU empresa; se asigna al aceptar, a nombre de quien invitó
select pg_temp.root();
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-0000000000e6', 'nueva6@fel.test', now()), ('00000000-0000-0000-0000-0000000000e7', 'nueva7@fel.test', now());
insert into auth.sessions (id, user_id, aal) values ('95000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000e6', 'aal1'), ('95000000-0000-0000-0000-0000000000e7', '00000000-0000-0000-0000-0000000000e7', 'aal1');
create temp table t_est as select (select id from public.establecimientos where empresa_id = '10000000-0000-0000-0000-00000000000a' and estado = 'activo' order by codigo_sat limit 1) ea, (select id from public.establecimientos where empresa_id = '10000000-0000-0000-0000-00000000000b' and estado = 'activo' limit 1) eb;
grant all on t_est to public;
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '95000000-0000-0000-0000-0000000000c3');   -- un emisor ni siquiera llega (aal1 y sin permiso)
select pg_temp.espera($$select api.invitacion_registrar_est('est1@fel.test', 'lector', array[]::text[], (select ea from t_est))$$, 'aal2|dos pasos|no puedes');
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c4', '95000000-0100-0000-0000-0000000000c4', 'aal2');
select pg_temp.espera($$select api.invitacion_registrar_est('est1@fel.test', 'emisor', array[]::text[], (select eb from t_est))$$, 'establecimiento no válido');   -- el de OTRA empresa
select pg_temp.espera($$select api.invitacion_registrar_est('est1@fel.test', 'emisor', array[]::text[], gen_random_uuid())$$, 'establecimiento no válido');
select pg_temp.espera($$select api.invitacion_registrar_est('est1@fel.test', 'administrador', array[]::text[], (select ea from t_est))$$, 'no puedes asignar ese rol');   -- la jerarquía de roles sigue mandando
do $$ begin
  assert pg_temp.q($q$select count(*) from public.invitaciones where email = 'est1@fel.test'$q$) = '0', 'ninguna invitación a medias tras los rechazos';
  insert into t_inv values ('e6', api.invitacion_registrar_est('nueva6@fel.test', 'emisor', array[]::text[], (select ea from t_est)));
  insert into t_inv values ('e7', api.invitacion_registrar_est('nueva7@fel.test', 'emisor', array[]::text[], (select ea from t_est)));
  insert into t_inv values ('e8', api.invitacion_registrar_est('sin-est@fel.test', 'lector', array[]::text[]));
end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e6', '95000000-0000-0000-0000-0000000000e6');
do $$ begin
  assert api.invitacion_aceptar('Nueva Seis') = 1;
  assert pg_temp.q($q$select count(*) from public.usuario_establecimientos where user_id = '00000000-0000-0000-0000-0000000000e6' and revocado_en is null and predeterminado and establecimiento_id = (select ea from t_est)$q$) = '1', 'el establecimiento de la invitación quedó asignado';
  assert pg_temp.q($q$select count(*) from public.auditoria where accion = 'usuario.establecimiento' and entidad_id = '00000000-0000-0000-0000-0000000000e6' and actor_user_id = '00000000-0000-0000-0000-0000000000c4'$q$) = '1', 'la asignación se audita a nombre de quien invitó';
end $$;
-- quien invitó pierde su cuenta ANTES de que la persona acepte: la aceptación no se rompe, pero la persona queda SIN establecimiento (un facturador sin asignación no puede emitir: falla cerrado)
select pg_temp.root(); update public.miembros set activo = false where user_id = '00000000-0000-0000-0000-0000000000c4';
select pg_temp.como('00000000-0000-0000-0000-0000000000e7', '95000000-0000-0000-0000-0000000000e7');
do $$ begin
  assert api.invitacion_aceptar('Nueva Siete') = 1, 'aceptó igual';
  assert pg_temp.q($q$select count(*) from public.usuario_establecimientos where user_id = '00000000-0000-0000-0000-0000000000e7'$q$) = '0', 'sin permiso de quien invitó no se asigna nada';
  assert pg_temp.q($q$select count(*) from public.miembros where user_id = '00000000-0000-0000-0000-0000000000e7' and activo$q$) = '1', 'pero sí es miembro';
end $$;
select pg_temp.root();
do $$ declare p pg_proc; begin
  select * into p from pg_proc where pronamespace = 'api'::regnamespace and proname = 'invitacion_registrar_est';
  assert p.prosecdef and p.proconfig @> array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('public', p.oid, 'execute'), 'invitacion_registrar_est: definer, search_path vacío, solo authenticated';
  assert not has_table_privilege('authenticated', 'public.invitaciones_establecimiento', 'select') and not has_table_privilege('anon', 'public.invitaciones_establecimiento', 'select'), 'la tabla de establecimientos anotados no se lee ni escribe desde fuera';
  assert pg_get_function_arguments(p.oid) !~ 'p_actor|p_empresa|p_user', 'sin identidad por parámetro'; end $$;
-- 4) exposición
select pg_temp.root();
do $$ declare p pg_proc; n text; begin
  foreach n in array array['invitacion_aceptar', 'mi_persona'] loop
    select * into p from pg_proc where pronamespace = 'api'::regnamespace and proname = n;
    assert p.prosecdef and p.proconfig @> array['search_path=""'], n || ': definer con search_path vacío';
    assert has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('public', p.oid, 'execute'), n || ': solo authenticated';
  end loop;
  select * into p from pg_proc where pronamespace = 'public'::regnamespace and proname = 'fel__rol_exige_mfa';
  assert not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'), 'la política de MFA no se llama desde fuera';
end $$;
select 'PRUEBAS DE CUENTAS CON SUPABASE AUTH (M-Y2) OK';
rollback;
