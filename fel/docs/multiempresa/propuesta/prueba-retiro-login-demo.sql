-- W6 · M-W aplicada (retiro del inicio de sesión propio). Superusuario sobre la base de la fixture con M-W0 y M-W aplicadas. Comprueba por catálogo y por comportamiento; cada rechazo por su MENSAJE.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.como(p_uid text, p_sesion text, p_aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal)::text, true); perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
-- 1) catálogo: las tablas y las funciones de sesión propia ya no existen
do $$ declare r text; begin
  assert to_regclass('public.demo_sesiones') is null and to_regclass('public.demo_credenciales') is null and to_regclass('public.demo_intentos') is null, 'las tres tablas de sesión/credenciales/intentos no existen';
  assert to_regprocedure('public.fel__sesion(text)') is null, 'fel__sesion(text) retirada';
  assert not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'fel\_ses\_sys\_%' or proname like 'fel\_pla\_sys\_%' or proname = 'fel_aud_acceso')), 'sin envoltorios de sistema con token ni fel_aud_acceso';
  select string_agg(p.oid::regprocedure::text, ', ') into r from pg_proc p where p.pronamespace = 'public'::regnamespace and pg_get_functiondef(p.oid) ~ 'demo_(sesiones|credenciales|intentos)' and p.proname <> 'fel__sesion_empresa';
  assert r is null, 'ninguna función de public referencia las tablas retiradas: ' || coalesce(r, '');
  assert (select count(*) from pg_proc where pronamespace = 'api'::regnamespace) >= 80, 'la capa api sigue completa';
end $$;
-- 2) nexa_app: sin ningún privilegio sobre tablas de sesión/credenciales, sin EXECUTE sobre funciones que resuelvan token
do $$ declare r text; begin
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    select string_agg(c.relname, ', ') into r from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') and c.relname ~ '(sesion|credencial|intentos)' and c.relname <> 'zz_respaldo_m_w'
       and (has_table_privilege('nexa_app', c.oid, 'select') or has_table_privilege('nexa_app', c.oid, 'insert') or has_table_privilege('nexa_app', c.oid, 'update') or has_table_privilege('nexa_app', c.oid, 'delete'));
    assert r is null, 'nexa_app con privilegios sobre tablas de sesión: ' || coalesce(r, '');
    select string_agg(p.oid::regprocedure::text, ', ') into r from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
       and (p.proname like 'fel\_ses\_%' or p.proname like 'fel\_pla\_%' or p.proname like 'fel\_adm\_%' or p.proname in ('fel__sesion_empresa', 'fel__sesion_maestro')) and has_function_privilege('nexa_app', p.oid, 'execute');
    assert r is null, 'nexa_app ejecuta funciones que resuelven token: ' || coalesce(r, '');
  end if;
  select string_agg(c.relname, ', ') into r from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') and c.relname ~ '(sesion|credencial|intentos)' and c.relname <> 'zz_respaldo_m_w'
     and (has_table_privilege('authenticated', c.oid, 'select') or has_table_privilege('anon', c.oid, 'select'));
  assert r is null, 'authenticated/anon leen tablas de sesión: ' || coalesce(r, '');
end $$;
-- 3) la puerta de identidad: ningún token (ni el de la fixture, ni uno inventado) abre nada; sin token, solo Supabase Auth
select pg_temp.root();
select pg_temp.espera($$select * from public.fel__sesion_empresa('tok-propa-0123456789abcdef')$$, 'sesión no válida');
select pg_temp.espera($$select * from public.fel__sesion_maestro('tok-maestro-0123456789abcdef')$$, 'sesión no válida');
select pg_temp.espera($$select public.fel_ses_cliente_guardar('tok-propa-0123456789abcdef', null, 'NIT', '7200001-1', 'x', null, null, null, null)$$, 'sesión no válida');
select pg_temp.espera($$select public.fel_adm_contexto('tok-propa-0123456789abcdef')$$, 'sesión no válida');
select pg_temp.espera($$select * from public.fel__sesion_empresa(null)$$, 'sin identidad');
-- 4) la ruta de Supabase Auth sigue funcionando completa (api.* con p_sesion := null)
insert into auth.sessions (id, user_id, aal) values ('94000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'aal1'), ('94000000-0100-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'aal2');
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '94000000-0000-0000-0000-0000000000c1');
do $$ declare c jsonb; a jsonb; begin c := api.contexto(); assert c ->> 'empresa_id' = '10000000-0000-0000-0000-00000000000a', 'api.contexto sigue sirviendo';
  a := to_jsonb(api.cliente_guardar(null, 'NIT', '7200002-2', 'Cliente W6', null, null, null, null)); assert a ->> 'empresa_id' = '10000000-0000-0000-0000-00000000000a', 'api.cliente_guardar sigue sirviendo';
  assert api.mi_persona() ->> 'rol' = 'propietario', 'api.mi_persona sigue sirviendo';
  assert jsonb_typeof(api.asignaciones_listar()) = 'object', 'el panel de asignaciones (reescrito sin demo_credenciales) responde'; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000a1', '94000000-0100-0000-0000-0000000000a1', 'aal2');
do $$ begin perform count(*) from api.pla_mfa_recuperacion_listar(); end $$;
-- 5) la sesión de establecimiento activo por Auth no depende de demo_sesiones (sin llave foránea)
select pg_temp.root();
do $$ begin assert not exists (select 1 from pg_constraint where conrelid = 'public.sesion_establecimiento_activo'::regclass and contype = 'f' and confrelid <> 'public.establecimientos'::regclass), 'sin llave foránea a tablas de sesión propia'; end $$;
-- 6) el respaldo de definiciones existe y nadie más que el dueño lo lee
do $$ begin assert (select count(*) from public.zz_respaldo_m_w) >= 5, 'respaldo de definiciones guardado';
  assert not has_table_privilege('authenticated', 'public.zz_respaldo_m_w', 'select') and not has_table_privilege('anon', 'public.zz_respaldo_m_w', 'select'), 'el respaldo no se lee por la Data API'; end $$;
select 'PRUEBAS DEL RETIRO DE LA SESIÓN PROPIA (M-W) OK';
rollback;
