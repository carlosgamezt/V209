-- M-Z4 · Pruebas de los LÍMITES DE CONSUMO y ALERTAS del correo de autenticación, imitando a PostgREST. Todo en una transacción que se deshace. Requiere M-Z2/M-Z4 y la fixture de personas.
-- Se prueba: cuenta antes de pedir, espera creciente, tope por hora y por día de la persona, tope del PROYECTO con bloqueo seguro, alerta al 80 % una vez al día, aislamiento entre empresas, nada de correos/códigos en la tabla ni en la auditoría, y que NADA se amplía solo.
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
-- sesiones de Auth de la prueba (propa c1 propietaria A, admina c4 administrador A, facta c3 emisor A, lectora c2, propb d1 propietaria B, maestro a1 plataforma)
insert into auth.sessions (id, user_id, aal) values
  ('98000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'aal1'), ('98000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c4', 'aal1'), ('98000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c3', 'aal1'),
  ('98000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000d1', 'aal1'), ('98000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000a1', 'aal2'), ('98000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000c2', 'aal1');
create or replace function pg_temp.cuenta(p_u text) returns int language sql security definer as $$ select count(*)::int from public.auth_correos_enviados where user_id = p_u::uuid $$;
create or replace function pg_temp.total() returns int language sql security definer as $$ select count(*)::int from public.auth_correos_enviados $$;
create or replace function pg_temp.atras(p_u text, p_min int, p_n int) returns void language sql security definer as $$ insert into public.auth_correos_enviados (user_id, empresa_id, tipo, creado_en) select p_u::uuid, '10000000-0000-0000-0000-00000000000a', 'codigo_reforzada', now() - make_interval(mins => p_min) from generate_series(1, p_n) $$;
-- 0) esquema: tabla con RLS y sin privilegios ni políticas; solo authenticated ejecuta las de api; la de sistema solo nexa_sys; sin columnas de correo/código
do $$ begin
  assert (select relrowsecurity from pg_class where oid = 'public.auth_correos_enviados'::regclass), 'RLS activada';
  assert not has_table_privilege('authenticated', 'public.auth_correos_enviados', 'select') and not has_table_privilege('anon', 'public.auth_correos_enviados', 'select') and not has_table_privilege('authenticated', 'public.auth_correos_enviados', 'insert') and not has_table_privilege('authenticated', 'public.auth_correos_enviados', 'delete'), 'nadie toca la tabla directo';
  assert (select count(*) from pg_policies where tablename = 'auth_correos_enviados') = 0, 'sin políticas (todo por funciones)';
  assert not has_function_privilege('anon', 'api.auth_correo_reservar(text)', 'execute') and has_function_privilege('authenticated', 'api.auth_correo_reservar(text)', 'execute'), 'reservar: solo authenticated';
  assert not has_function_privilege('anon', 'api.auth_correo_estado()', 'execute') and has_function_privilege('authenticated', 'api.auth_correo_estado()', 'execute'), 'estado: solo authenticated';
  assert not has_function_privilege('authenticated', 'public.fel_sys_auth_correos_estado()', 'execute') and not has_function_privilege('anon', 'public.fel_sys_auth_correos_estado()', 'execute'), 'la función de sistema no la ejecuta ni authenticated ni anon';
  assert not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'auth_correos_enviados' and column_name ~ '^(correo|email|codigo|token|ip|agente|user_agent|valor)$'), 'la tabla no guarda correo, código, token ni IP';
  assert (select valor from public.plataforma_parametros where clave = 'auth_correos_hora_persona') = 3 and (select valor from public.plataforma_parametros where clave = 'auth_correos_dia_persona') = 10 and (select valor from public.plataforma_parametros where clave = 'auth_correos_dia_total') = 100, 'topes por omisión conservadores (3/h, 10/día, 100/día)';
  assert (select valor from public.plataforma_parametros where clave = 'auth_correos_dia_total') < 300, 'el tope del proyecto queda por debajo del plan gratuito de Brevo (300/día)';
end $$;
-- 1) sin sesión viva no se reserva nada; tipo inválido; anon no ejecuta
select pg_temp.root(); select pg_temp.espera($$select api.auth_correo_reservar('codigo_reforzada')$$, 'FEL_NO_AUTORIZADO|permission denied|sesión no válida');
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-0000000000ff', 'aal1'); select pg_temp.espera($$select api.auth_correo_reservar('codigo_reforzada')$$, 'FEL_NO_AUTORIZADO|sesión no válida');
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1'); select pg_temp.espera($$select api.auth_correo_reservar('recuperacion')$$, 'tipo de correo de autenticación no válido');
select pg_temp.espera($$select api.auth_correo_reservar('x'' or 1=1')$$, 'tipo de correo de autenticación no válido');
select pg_temp.root(); set local role anon; select pg_temp.espera($$select api.auth_correo_reservar('codigo_reforzada')$$, 'permission denied'); select pg_temp.root();
do $$ begin assert pg_temp.total() = 0, 'nada se contó con solicitudes rechazadas'; end $$;
-- 2) espera creciente entre solicitudes de la misma persona (30 s, 60 s, 120 s…) y respuesta con cuánto esperar
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin
  r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean and (r ->> 'usados_total')::int = 1 and (r ->> 'tope_total')::int = 100 and not (r ->> 'alerta')::boolean, 'la primera pasa: ' || r::text;
  r := api.auth_correo_reservar(); assert not (r ->> 'ok')::boolean and r ->> 'motivo' = 'espera' and (r ->> 'reintentar_en_s')::int between 1 and 30, 'la segunda inmediata espera ≤ 30 s: ' || r::text;
end $$;
select pg_temp.root(); do $$ begin assert pg_temp.cuenta('00000000-0000-0000-0000-0000000000c1') = 1, 'la solicitud en espera NO se contó'; end $$;
-- pasados 31 s la segunda pasa y la tercera exige ≥ 60 s
select pg_temp.root(); update public.auth_correos_enviados set creado_en = now() - interval '31 seconds';
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean, 'tras 31 s pasa'; r := api.auth_correo_reservar(); assert r ->> 'motivo' = 'espera' and (r ->> 'reintentar_en_s')::int between 31 and 60, 'ahora la espera es el doble (60 s): ' || r::text; end $$;
-- 3) tope por hora (3): con la espera apagada se llega al tope y se dice cuánto falta
select pg_temp.root(); update public.plataforma_parametros set valor = 0 where clave = 'auth_correos_espera_base_s'; update public.auth_correos_enviados set creado_en = now() - interval '5 minutes';
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean, 'la 3.ª de la hora pasa'; r := api.auth_correo_reservar(); assert r ->> 'motivo' = 'limite_persona_hora' and (r ->> 'reintentar_en_s')::int between 1 and 3600, 'la 4.ª de la hora se rechaza: ' || r::text; end $$;
select pg_temp.root(); do $$ begin assert pg_temp.cuenta('00000000-0000-0000-0000-0000000000c1') = 3, 'solo 3 contadas'; end $$;
-- 4) tope por día (10): solicitudes de hace más de una hora cuentan para el día, no para la hora
select pg_temp.root(); select pg_temp.atras('00000000-0000-0000-0000-0000000000c1', 120, 7);
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert r ->> 'motivo' = 'limite_persona_hora', 'siguen las 3 de la hora'; end $$;
select pg_temp.root(); update public.auth_correos_enviados set creado_en = now() - interval '3 hours' where user_id = '00000000-0000-0000-0000-0000000000c1';
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert r ->> 'motivo' = 'limite_persona_dia', 'ya van 10 en el día: ' || r::text; end $$;
-- 5) otra persona NO se ve afectada por el tope de la primera (aislamiento por persona)
select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '98000000-0000-0000-0000-000000000004', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean, 'otra persona pasa: ' || r::text; end $$;
-- 6) alerta al 80 % del tope del PROYECTO (una vez al día) y bloqueo al 100 % (auditado una vez); nada se amplía solo
select pg_temp.root(); delete from public.auth_correos_enviados; update public.plataforma_parametros set valor = 10 where clave = 'auth_correos_dia_total'; update public.plataforma_parametros set valor = 100 where clave in ('auth_correos_hora_persona', 'auth_correos_dia_persona');
select pg_temp.atras('00000000-0000-0000-0000-0000000000c4', 60 * 3, 6);
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean and (r ->> 'usados_total')::int = 7 and not (r ->> 'alerta')::boolean, '7 de 10 (70 %): sin alerta: ' || r::text; end $$;
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean and (r ->> 'usados_total')::int = 8 and (r ->> 'alerta')::boolean, '8 de 10 (80 %): alerta: ' || r::text; end $$;
select pg_temp.root(); do $$ begin assert (select count(*) from public.auditoria where accion = 'acceso.auth_correo_alerta') = 1, 'la alerta se audita'; end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean and (r ->> 'alerta')::boolean, '9 de 10: sigue la alerta'; r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean and (r ->> 'usados_total')::int = 10, '10 de 10 (la última pasa)'; r := api.auth_correo_reservar(); assert not (r ->> 'ok')::boolean and r ->> 'motivo' = 'limite_total', 'el 11.º se bloquea: ' || r::text; r := api.auth_correo_reservar(); assert r ->> 'motivo' = 'limite_total', 'sigue bloqueado'; end $$;
select pg_temp.root(); do $$ begin
  assert (select count(*) from public.auditoria where accion = 'acceso.auth_correo_alerta') = 1, 'una sola alerta por día'; assert (select count(*) from public.auditoria where accion = 'acceso.auth_correo_bloqueado') = 1, 'un solo evento de bloqueo por día';
  assert pg_temp.total() = 10, 'el bloqueo no contó nada más';
  assert (select valor from public.plataforma_parametros where clave = 'auth_correos_dia_total') = 10, 'NADA se amplía solo: el tope sigue como estaba';
  assert not exists (select 1 from public.auditoria where accion like 'acceso.auth_correo%' and datos::text ~ '@|codigo|token'), 'la auditoría no lleva correos, códigos ni tokens';
end $$;
-- 7) estado: la administración de la empresa lo ve SIN cifras del proyecto; la plataforma sí; el emisor y el lector no
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_estado(); assert r ->> 'estado' = 'bloqueado' and (r ->> 'porcentaje')::int = 100 and r ? 'usados_empresa' and not (r ? 'usados_total') and not (r ? 'tope_total'), 'la empresa ve el estado, no las cifras del proyecto: ' || r::text; end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '98000000-0000-0000-0000-000000000004', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_estado(); assert (r ->> 'usados_empresa')::int = 0, 'otra empresa no ve los de la A (aislamiento): ' || r::text; end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000a1', '98000000-0000-0000-0000-000000000005', 'aal2');
do $$ declare r jsonb; begin r := api.auth_correo_estado(); assert (r ->> 'usados_total')::int = 10 and (r ->> 'tope_total')::int = 10, 'la plataforma ve los números: ' || r::text; end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '98000000-0000-0000-0000-000000000003', 'aal1'); select pg_temp.espera($$select api.auth_correo_estado()$$, 'sin permiso');
select pg_temp.como('00000000-0000-0000-0000-0000000000c2', '98000000-0000-0000-0000-000000000006', 'aal1'); select pg_temp.espera($$select api.auth_correo_estado()$$, 'sin permiso');
-- 8) sistema (tick): solo conteos
select pg_temp.root(); do $$ declare r jsonb; begin r := public.fel_sys_auth_correos_estado(); assert (r ->> 'usados')::int = 10 and (r ->> 'tope')::int = 10 and r ->> 'estado' = 'bloqueado' and (r ->> 'porcentaje')::int = 100, 'estado de sistema: ' || r::text; assert not (r::text ~ '@'), 'solo conteos'; end $$;
-- 9) pasadas 24 h se libera sola (ventana móvil); reservar borra lo de más de 8 días
select pg_temp.root(); update public.auth_correos_enviados set creado_en = now() - interval '25 hours'; select pg_temp.atras('00000000-0000-0000-0000-0000000000c2', 60 * 24 * 9, 2);
select pg_temp.como('00000000-0000-0000-0000-0000000000c1', '98000000-0000-0000-0000-000000000001', 'aal1');
do $$ declare r jsonb; begin r := api.auth_correo_reservar(); assert (r ->> 'ok')::boolean and (r ->> 'usados_total')::int = 1, 'tras 24 h el cupo se libera: ' || r::text; end $$;
select pg_temp.root(); do $$ begin assert not exists (select 1 from public.auth_correos_enviados where creado_en < now() - interval '8 days'), 'lo de más de 8 días se borra'; end $$;
select 'PRUEBAS DE LÍMITES DEL CORREO DE AUTENTICACIÓN (M-Z4) OK';
rollback;
