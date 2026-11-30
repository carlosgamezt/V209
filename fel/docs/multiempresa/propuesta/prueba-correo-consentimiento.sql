-- M-X2 · prueba funcional local del CONSENTIMIENTO declarado en TEST: estados (permitido/vencido/baja/requerido) con reloj inyectado, vigencia de 30 días, baja y reactivación, permisos, aislamiento, topes por día con contadores atómicos,
-- auditoría sin direcciones completas, privilegios y RLS. Superusuario con `set role`; todo se deshace.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); end $$;
create or replace function pg_temp.como(p_uid text) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', '99000000-0000-0000-0000-' || right(p_uid, 12), 'aal', 'aal1')::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'prop@x.test'), ('00000000-0000-0000-0000-0000000000e2', 'adm@x.test'), ('00000000-0000-0000-0000-0000000000e3', 'emi@x.test'), ('00000000-0000-0000-0000-0000000000e4', 'lec@x.test'), ('00000000-0000-0000-0000-0000000000e5', 'propb@x.test');
insert into public.perfiles (user_id, nombre) select id, 'Persona ' || right(id::text, 2) from auth.users where email like '%@x.test';
insert into public.empresas (id, nombre_comercial, razon_social, nit, regimen_id, estado)
select e.id, e.n, e.n || ' S.A.', e.nit, r.id, 'habilitada' from (values ('10000000-0000-0000-0000-0000000000a1'::uuid, 'Empresa A', '9100001-1'), ('10000000-0000-0000-0000-0000000000b1'::uuid, 'Empresa B', '9100002-2')) e(id, n, nit), public.regimenes_fiscales r where r.codigo = 'general';
insert into public.miembros (empresa_id, user_id, rol) values ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1', 'propietario'), ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e2', 'administrador'),
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e3', 'emisor'), ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e4', 'lector'), ('10000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e5', 'propietario');
insert into auth.sessions (id, user_id, aal) select ('99000000-0000-0000-0000-' || right(id::text, 12))::uuid, id, 'aal1' from auth.users where email like '%@x.test';

do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; b uuid := '10000000-0000-0000-0000-0000000000b1'; p uuid := '00000000-0000-0000-0000-0000000000e1'; adm uuid := '00000000-0000-0000-0000-0000000000e2'; emi uuid := '00000000-0000-0000-0000-0000000000e3'; lec uuid := '00000000-0000-0000-0000-0000000000e4'; pb uuid := '00000000-0000-0000-0000-0000000000e5';
  t0 timestamptz := '2026-12-01 12:00:00+00'; r jsonb; v_id uuid; n int;
begin
  assert 'fiscal.certificar' = any (public.fel_permisos_efectivos(a, p)) and not 'fiscal.certificar' = any (public.fel_permisos_efectivos(a, emi)), 'quien certifica puede consentir; el emisor sin fiscal.certificar no';
  -- 1) sin nada: consentimiento requerido; se declara; vigente 30 días; vence; se renueva
  assert public.fel_sys_correo_test_estado(a, 'Yulisa5053@Gmail.com', t0) ->> 'estado' = 'consentimiento_requerido', 'sin registro';
  r := public.fel_op_correo_consentir(p, a, ' Yulisa5053@Gmail.com ', t0, 30, 'v1'); assert (r ->> 'ok')::boolean and r ->> 'estado' = 'vigente' and (r ->> 'vence_en')::timestamptz = t0 + interval '30 days', 'consentimiento vigente 30 días: ' || r::text;
  r := public.fel_sys_correo_test_estado(a, 'yulisa5053@gmail.com', t0 + interval '29 days 23 hours'); assert r ->> 'estado' = 'permitido' and r ->> 'origen' = 'consentimiento', 'dentro de la vigencia';
  r := public.fel_sys_correo_test_estado(a, 'yulisa5053@gmail.com', t0 + interval '30 days 1 second'); assert r ->> 'estado' = 'vencido', 'vencido al pasar 30 días';
  r := public.fel_op_correo_consentir(p, a, 'yulisa5053@gmail.com', t0 + interval '31 days', 30, 'v1'); assert (r ->> 'ok')::boolean and (select count(*) from public.correo_destinatarios_prueba where empresa_id = a and destinatario = 'yulisa5053@gmail.com') = 1, 'renovar actualiza la misma fila';
  assert public.fel_sys_correo_test_estado(a, 'yulisa5053@gmail.com', t0 + interval '32 days') ->> 'estado' = 'permitido', 'renovado';
  -- 2) la lista del administrador sigue valiendo (sin vencimiento) y no se convierte en uno que vence; el consentimiento es de una dirección exacta
  perform public.fel_op_correo_destinatario_agregar(p, a, 'lista.admin@ejemplo.test'); perform public.fel_op_correo_destinatario_agregar(p, a, '@dominio-ok.test');
  assert public.fel_sys_correo_test_estado(a, 'lista.admin@ejemplo.test', t0 + interval '400 days') ->> 'estado' = 'permitido' and public.fel_sys_correo_test_estado(a, 'otra@dominio-ok.test', t0) ->> 'estado' = 'permitido', 'altas del administrador y @dominio: sin vencimiento';
  r := public.fel_op_correo_consentir(p, a, 'lista.admin@ejemplo.test', t0, 30, 'v1'); assert r ->> 'estado' = 'lista' and (select vence_en is null from public.correo_destinatarios_prueba where empresa_id = a and destinatario = 'lista.admin@ejemplo.test' and activo), 'una alta del administrador no se vuelve vencible';
  begin update public.correo_destinatarios_prueba set consentimiento_en = t0, consentimiento_por = p, vence_en = t0 + interval '1 day' where empresa_id = a and destinatario = '@dominio-ok.test'; assert false; exception when check_violation then null; end;
  -- 3) permisos y validación
  begin perform public.fel_op_correo_consentir(emi, a, 'x@ejemplo.test', t0, 30, 'v1'); assert false, 'emisor'; exception when others then assert sqlerrm like '%NO_AUTORIZADO%', sqlerrm; end;
  begin perform public.fel_op_correo_consentir(lec, a, 'x@ejemplo.test', t0, 30, 'v1'); assert false, 'lector'; exception when others then assert sqlerrm like '%NO_AUTORIZADO%', sqlerrm; end;
  begin perform public.fel_op_correo_consentir(pb, a, 'x@ejemplo.test', t0, 30, 'v1'); assert false, 'otra empresa'; exception when others then assert sqlerrm like '%NO_AUTORIZADO%', sqlerrm; end;
  foreach v_id in array array[]::uuid[] loop null; end loop;
  for n in 1..8 loop begin perform public.fel_op_correo_consentir(p, a, (array['a@x.com,b@x.com', E'a@x.com\r\nBcc: z@x.com', 'sin-arroba', '@dominio.com', '<a@x.com>', 'ñ@x.com', '', repeat('a', 45) || '@x.com'])[n], t0, 30, 'v1'); assert false, 'inválido ' || n; exception when others then assert sqlerrm like '%correo válido%', n || ': ' || sqlerrm; end; end loop;
  begin perform public.fel_op_correo_consentir(p, a, 'x@ejemplo.test', t0, 0, 'v1'); assert false; exception when others then assert sqlerrm like '%vigencia%', sqlerrm; end;
  begin perform public.fel_op_correo_consentir(p, a, 'x@ejemplo.test', t0, 30, 'versión rara!'); assert false; exception when others then assert sqlerrm like '%no válidos%', sqlerrm; end;
  -- 4) aislamiento: el consentimiento de A no autoriza en B; B no puede dar de baja el de A
  assert public.fel_sys_correo_test_estado(b, 'yulisa5053@gmail.com', t0 + interval '32 days') ->> 'estado' = 'consentimiento_requerido', 'el consentimiento de A no vale en B';
  select id into v_id from public.correo_destinatarios_prueba where empresa_id = a and destinatario = 'yulisa5053@gmail.com' and activo;
  begin perform public.fel_op_correo_destinatario_baja(pb, b, v_id, 'intento ajeno'); assert false; exception when others then assert sqlerrm like '%no encontrado%', sqlerrm; end;
  begin perform public.fel_op_correo_destinatario_baja(pb, a, v_id, null); assert false; exception when others then assert sqlerrm like '%NO_AUTORIZADO%', sqlerrm; end;
  -- 5) baja con motivo: bloquea aunque haya consentimiento (también frente a un dominio autorizado); reactivar exige confirmación explícita
  perform public.fel_op_correo_consentir(p, a, 'baja.cliente@dominio-ok.test', t0, 30, 'v1'); select id into v_id from public.correo_destinatarios_prueba where empresa_id = a and destinatario = 'baja.cliente@dominio-ok.test' and activo;
  r := public.fel_op_correo_destinatario_baja(p, a, v_id, 'El titular pidió no recibir más'); assert (r ->> 'ok')::boolean;
  assert (select baja_motivo from public.correo_destinatarios_prueba where id = v_id) = 'El titular pidió no recibir más' and (select baja_por from public.correo_destinatarios_prueba where id = v_id) = p, 'motivo y quién';
  assert public.fel_sys_correo_test_estado(a, 'baja.cliente@dominio-ok.test', t0) ->> 'estado' = 'baja', 'la baja manda sobre el consentimiento y sobre @dominio';
  r := public.fel_op_correo_consentir(p, a, 'baja.cliente@dominio-ok.test', t0, 30, 'v1'); assert not (r ->> 'ok')::boolean and r ->> 'motivo' = 'baja', 'sin confirmación explícita no se reactiva';
  r := public.fel_op_correo_consentir(p, a, 'baja.cliente@dominio-ok.test', t0 + interval '1 day', 30, 'v1', true); assert (r ->> 'ok')::boolean and (r ->> 'reactivado')::boolean and public.fel_sys_correo_test_estado(a, 'baja.cliente@dominio-ok.test', t0 + interval '1 day') ->> 'estado' = 'permitido', 'reactivada por una nueva confirmación';
  begin perform public.fel_op_correo_destinatario_baja(p, a, v_id, repeat('x', 201)); assert false; exception when others then assert sqlerrm like '%no encontrado%' or sqlerrm like '%200%', sqlerrm; end;
  begin perform public.fel_op_correo_destinatario_baja(p, a, (select id from public.correo_destinatarios_prueba where empresa_id = a and destinatario = 'baja.cliente@dominio-ok.test' and activo), E'motivo\nroto'); assert false; exception when others then assert sqlerrm like '%200 caracteres%', sqlerrm; end;
  -- 6) el tope de 50 de la lista cuenta solo las altas del administrador
  select count(*) into n from public.correo_destinatarios_prueba where empresa_id = a and activo and consentimiento_en is null;
  for v in n + 1 .. 50 loop perform public.fel_op_correo_destinatario_agregar(p, a, 'admin' || v || '@tope.test'); end loop;
  begin perform public.fel_op_correo_destinatario_agregar(p, a, 'admin51@tope.test'); assert false; exception when others then assert sqlerrm like '%hasta 50%', sqlerrm; end;
  r := public.fel_op_correo_consentir(p, a, 'cabe.pese.al.tope@ejemplo.test', t0, 30, 'v1'); assert (r ->> 'ok')::boolean, 'los consentimientos no agotan la lista del administrador';
  r := public.fel_op_correo_destinatarios_listar(p, a); assert (r -> 'destinatarios' -> 0) ? 'vence_en' and (r -> 'destinatarios' -> 0) ? 'consentimiento_en', 'la lista muestra el consentimiento';
end $$;
-- ===== topes de TEST por día (contadores atómicos) =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; b uuid := '10000000-0000-0000-0000-0000000000b1'; t0 timestamptz := '2026-12-01 20:00:00+00'; d0 timestamptz := '2026-12-01 06:00:00+00'; d1 timestamptz := '2026-12-02 06:00:00+00'; r jsonb; ids uuid[] := '{}'; i int;
begin
  for i in 1..3 loop r := public.fel_sys_correo_test_reservar(a, 'Dest@Ejemplo.test', t0, d0, 3, 20); assert (r ->> 'ok')::boolean, 'reserva ' || i; ids := ids || (r ->> 'id')::uuid; end loop;
  r := public.fel_sys_correo_test_reservar(a, 'dest@ejemplo.test', t0, d0, 3, 20); assert not (r ->> 'ok')::boolean and r ->> 'motivo' = 'tope_destinatario_dia' and (r ->> 'usado')::int = 3, 'el 4.º del día al mismo destinatario: tope';
  assert (public.fel_sys_correo_test_cerrar(a, ids[1], 'liberado', t0) ->> 'ok')::boolean, 'liberar'; assert (public.fel_sys_correo_test_reservar(a, 'dest@ejemplo.test', t0, d0, 3, 20) ->> 'ok')::boolean, 'liberado = no cuenta';
  assert not (public.fel_sys_correo_test_cerrar(a, ids[1], 'aceptado', t0) ->> 'ok')::boolean, 'lo ya cerrado no se reabre'; assert not (public.fel_sys_correo_test_cerrar(b, ids[2], 'aceptado', t0) ->> 'ok')::boolean, 'otra empresa no cierra lo mío';
  assert (public.fel_sys_correo_test_reservar(a, 'dest@ejemplo.test', t0, d1, 3, 20) ->> 'ok')::boolean, 'al día siguiente (día de Guatemala) vuelve a cero';
  for i in 1..16 loop r := public.fel_sys_correo_test_reservar(a, 'otro' || i || '@ejemplo.test', t0, d0, 3, 20); assert (r ->> 'ok')::boolean, 'empresa ' || i; end loop;   -- 3 + 1 (tras liberar) = 4 ya existen más 16 = 20
  r := public.fel_sys_correo_test_reservar(a, 'mas@ejemplo.test', t0, d0, 3, 20); assert not (r ->> 'ok')::boolean and r ->> 'motivo' = 'tope_empresa_dia', 'tope de 20 por empresa: ' || r::text;
  assert (public.fel_sys_correo_test_reservar(b, 'dest@ejemplo.test', t0, d0, 3, 20) ->> 'ok')::boolean, 'los contadores son por empresa';
  assert (select count(*) from public.correo_test_solicitudes where huella !~ '^[0-9a-f]{64}$' or mascara like '%dest@%' or mascara !~ '^[a-z]\*\*\*@') = 0, 'solo huella y máscara';
  begin perform public.fel_sys_correo_test_reservar(a, '', t0, d0, 3, 20); assert false; exception when others then assert sqlerrm like '%no válidos%'; end;
end $$;
-- ===== auditoría, privilegios y RLS =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; f text; begin
  assert (select count(*) from public.auditoria where accion = 'correo.consentimiento_registrado' and empresa_id = a) >= 3, 'auditoría de cada consentimiento';
  assert not exists (select 1 from public.auditoria where accion in ('correo.consentimiento_registrado', 'correo.destinatario_prueba_baja') and (datos::text like '%yulisa5053@%' or datos::text like '%baja.cliente@%')), 'sin direcciones completas en la auditoría';
  assert exists (select 1 from public.auditoria where accion = 'correo.consentimiento_registrado' and datos ->> 'texto_version' = 'v1' and datos ->> 'huella' ~ '^[0-9a-f]{64}$' and (datos ->> 'vigencia_dias')::int = 30), 'huella, versión del texto y vigencia';
  assert exists (select 1 from public.auditoria where accion = 'correo.destinatario_prueba_baja' and (datos ->> 'con_motivo')::boolean), 'auditoría de la baja con motivo';
  foreach f in array array['fel_sys_correo_test_estado(uuid,text,timestamptz)', 'fel_sys_correo_test_reservar(uuid,text,timestamptz,timestamptz,integer,integer)', 'fel_sys_correo_test_cerrar(uuid,uuid,text,timestamptz)', 'fel_op_correo_consentir(uuid,uuid,text,timestamptz,integer,text,boolean)', 'fel_op_correo_destinatario_baja(uuid,uuid,uuid,text)'] loop
    assert not (has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('public', 'public.' || f, 'execute')), f || ': ni anon, ni authenticated, ni PUBLIC';
    assert (select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where oid = ('public.' || f)::regprocedure), f || ': DEFINER con search_path vacío';
    if f like 'fel_sys%' and exists (select 1 from pg_roles where rolname = 'nexa_sys') then assert has_function_privilege('nexa_sys', 'public.' || f, 'execute'), f || ': nexa_sys sí'; end if;
    if exists (select 1 from pg_roles where rolname = 'nexa_app') then assert not has_function_privilege('nexa_app', 'public.' || f, 'execute'), f || ': nexa_app NO'; end if;
  end loop;
  if to_regprocedure('public.fel__sesion_empresa(text)') is not null then assert to_regprocedure('public.fel_ses_correo_consentir(text,text,timestamptz,integer,text,boolean)') is not null and to_regprocedure('public.fel_ses_correo_destinatario_baja(text,uuid,text)') is not null and to_regprocedure('public.fel_ses_sys_correo_test_reservar(text,text,timestamptz,timestamptz,integer,integer)') is not null, 'M-I y M-K generaron los envoltorios'; end if;
  if to_regnamespace('api') is not null then assert to_regprocedure('api.correo_consentir(text,timestamptz,integer,text,boolean)') is not null and pg_get_functiondef('api.correo_consentir(text,timestamptz,integer,text,boolean)'::regprocedure) ~ 'fel__exigir_(aal2|nivel)', 'api.correo_consentir exige aal2'; end if;
end $$;
select pg_temp.root(); select set_config('role', 'authenticated', true);
select pg_temp.espera($$select count(*) from public.correo_test_solicitudes$$, 'permission denied');
select pg_temp.espera($$select public.fel_sys_correo_test_estado('10000000-0000-0000-0000-0000000000a1', 'x@x.com', now())$$, 'permission denied');
select pg_temp.root();
select 'PRUEBAS DE CORREO CONSENTIMIENTO OK';
rollback;
