-- M-X · prueba funcional local: destinatarios de prueba por empresa (alta/baja lógica, tope de 50, @dominio), permisos, aislamiento, RLS, auditoría, contexto/ambiente, configuración por empresa (ninguno/digifact/resend/ambos),
-- estado de entrega por webhook (idempotente, sin retroceso) y privilegios de las funciones. Superusuario con `set role`; todo se deshace.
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
-- ===== permisos por rol =====
do $$ begin
  assert (select count(*) from public.rol_permisos where permiso in ('correos.destinatarios_prueba', 'correos.configurar')) = 4, 'solo propietario y administrador reciben los dos permisos nuevos';
  assert not exists (select 1 from public.rol_permisos where permiso in ('correos.destinatarios_prueba', 'correos.configurar') and rol in ('emisor', 'lector')), 'emisor y lector no administran';
end $$;
-- ===== alta, normalización, listado =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; p uuid := '00000000-0000-0000-0000-0000000000e1'; r jsonb; l jsonb;
begin
  r := public.fel_op_correo_destinatario_agregar(p, a, '  Yulisa5053@Gmail.com '); assert r ? 'id', 'alta devuelve id';
  perform public.fel_op_correo_destinatario_agregar(p, a, '@Empresa-Prueba.com');
  l := public.fel_op_correo_destinatarios_listar(p, a);
  assert jsonb_array_length(l -> 'destinatarios') = 2 and l ->> 'maximo' = '50', 'lista de 2';
  assert exists (select 1 from jsonb_array_elements(l -> 'destinatarios') x where x ->> 'destinatario' = 'yulisa5053@gmail.com'), 'se guarda en minúsculas y sin espacios';
  assert public.fel_sys_correo_dest_permite(a, 'YULISA5053@gmail.com') and public.fel_sys_correo_dest_permite(a, 'cualquiera@empresa-prueba.com') and not public.fel_sys_correo_dest_permite(a, 'otro@gmail.com'), 'exacto, @dominio y no autorizado';
  assert not public.fel_sys_correo_dest_permite(a, 'x@sub.empresa-prueba.com') and not public.fel_sys_correo_dest_permite(a, '@empresa-prueba.com') and not public.fel_sys_correo_dest_permite(a, 'empresa-prueba.com'), '@dominio no cubre subdominios ni entradas sin usuario';
  assert not public.fel_sys_correo_dest_permite('10000000-0000-0000-0000-0000000000b1', 'yulisa5053@gmail.com'), 'la lista de A no autoriza en B';
  assert (select count(*) from public.auditoria where accion = 'correo.destinatario_prueba_agregado' and empresa_id = a) = 2, 'auditoría de cada alta';
  assert not exists (select 1 from public.auditoria where accion like 'correo.destinatario_prueba%' and datos::text like '%yulisa5053%'), 'la auditoría enmascara el correo';
  assert exists (select 1 from jsonb_array_elements(l -> 'destinatarios') x where x ->> 'agregado_por_nombre' = 'Persona e1'), 'quién lo agregó';
end $$;
-- validación estricta y duplicados
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'a@x.com, b@x.com')$$, 'correo válido');
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', E'a@x.com\r\nBcc: z@x.com')$$, 'correo válido');
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'a@bañera.com')$$, 'correo válido');
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', '@dominio')$$, 'correo válido');
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', '<a@x.com>')$$, 'correo válido');
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'YULISA5053@gmail.com')$$, 'ya está');
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', null)$$, 'correo válido');
-- ===== permisos y aislamiento (empresa del actor) =====
select pg_temp.espera($$select public.fel_op_correo_destinatarios_listar('00000000-0000-0000-0000-0000000000e3', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');   -- emisor
select pg_temp.espera($$select public.fel_op_correo_destinatarios_listar('00000000-0000-0000-0000-0000000000e4', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');   -- lector
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e3', '10000000-0000-0000-0000-0000000000a1', 'x@x.com')$$, 'NO_AUTORIZADO');
select pg_temp.espera($$select public.fel_op_correo_destinatarios_listar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000b1')$$, 'NO_AUTORIZADO');   -- propietario de A en la empresa B
select pg_temp.espera($$select public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000b1', 'x@x.com')$$, 'NO_AUTORIZADO');
select pg_temp.espera($$select public.fel_op_correo_destinatarios_listar('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');   -- propietario de B en A
do $$ declare b uuid := '10000000-0000-0000-0000-0000000000b1'; pb uuid := '00000000-0000-0000-0000-0000000000e5'; id_a uuid; l jsonb;
begin
  perform public.fel_op_correo_destinatario_agregar(pb, b, 'solo.b@ejemplo.test');
  l := public.fel_op_correo_destinatarios_listar(pb, b); assert jsonb_array_length(l -> 'destinatarios') = 1, 'B ve solo lo suyo';
  select id into id_a from public.correo_destinatarios_prueba where empresa_id = '10000000-0000-0000-0000-0000000000a1' limit 1;
  begin perform public.fel_op_correo_destinatario_quitar(pb, b, id_a); assert false, 'B no puede quitar un destinatario de A'; exception when others then assert sqlerrm like '%no encontrado%', 'B quitando de A: ' || sqlerrm; end;
  assert (select activo from public.correo_destinatarios_prueba where id = id_a), 'el de A sigue activo';
end $$;
-- ===== baja lógica en caliente =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; p uuid := '00000000-0000-0000-0000-0000000000e1'; i uuid;
begin
  select id into i from public.correo_destinatarios_prueba where empresa_id = a and destinatario = 'yulisa5053@gmail.com';
  perform public.fel_op_correo_destinatario_quitar(p, a, i);
  assert not public.fel_sys_correo_dest_permite(a, 'yulisa5053@gmail.com'), 'tras la baja ya no autoriza (sin caché en la base)';
  assert (select count(*) from public.correo_destinatarios_prueba where id = i and not activo and baja_por = p and baja_en is not null) = 1, 'baja lógica con quién y cuándo';
  assert (select count(*) from public.auditoria where accion = 'correo.destinatario_prueba_quitado' and empresa_id = a) = 1, 'auditoría de la baja';
  perform public.fel_op_correo_destinatario_agregar(p, a, 'yulisa5053@gmail.com');   -- se puede volver a agregar
  assert public.fel_sys_correo_dest_permite(a, 'yulisa5053@gmail.com'), 'de nuevo autorizado';
  begin perform public.fel_op_correo_destinatario_quitar(p, a, i); assert false, 'quitar dos veces'; exception when others then assert sqlerrm like '%no encontrado%', sqlerrm; end;
end $$;
select pg_temp.espera($$delete from public.correo_destinatarios_prueba$$, 'no se borran');
select pg_temp.espera($$update public.correo_destinatarios_prueba set destinatario = 'otro@x.com'$$, 'solo cambia la baja');
select pg_temp.espera($$update public.correo_destinatarios_prueba set activo = true where not activo$$, 'solo cambia la baja');
-- ===== importar varios y historial visible =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; p uuid := '00000000-0000-0000-0000-0000000000e1'; r jsonb; antes int;
begin
  select count(*) into antes from public.correo_destinatarios_prueba where empresa_id = a and activo;
  r := public.fel_op_correo_destinatarios_importar(p, a, array['Ana@Importa.test', ' bob@importa.test ', 'ana@importa.test', 'malo', '@dom-importa.test', E'x@y.com\r\nBcc: z@y.com', '', null, 'yulisa5053@gmail.com']);
  assert (r ->> 'agregados')::int = 3 and (r ->> 'rechazados')::int = 6, 'importar: 3 agregados y 6 rechazados (duplicado dentro de la lista, inválidos, vacíos y uno ya existente): ' || r::text;
  assert (select count(*) from public.correo_destinatarios_prueba where empresa_id = a and activo) = antes + 3, 'solo se guardaron los válidos';
  assert jsonb_array_length(r -> 'resultados') = 9 and (r -> 'resultados' -> 0 ->> 'ok')::boolean and not (r -> 'resultados' -> 2 ->> 'ok')::boolean and (r -> 'resultados' -> 2 ->> 'motivo') like '%ya está%', 'resultado por elemento con su motivo';
  assert not (r::text ~ '[\r\n]'), 'el resultado no devuelve saltos de línea del valor pegado';
  assert public.fel_sys_correo_dest_permite(a, 'ANA@importa.test') and public.fel_sys_correo_dest_permite(a, 'cualquiera@dom-importa.test') and not public.fel_sys_correo_dest_permite(a, 'z@y.com'), 'los importados autorizan; el de cabecera inyectada no';
  assert (select count(*) from public.auditoria where accion = 'correo.destinatario_prueba_agregado' and empresa_id = a and datos ->> 'tipo' is not null) >= 5, 'cada alta importada deja su auditoría individual';
  assert (select count(*) from public.auditoria where accion = 'correo.destinatarios_importados' and empresa_id = a and (datos ->> 'agregados')::int = 3 and (datos ->> 'rechazados')::int = 6 and (datos ->> 'recibidos')::int = 9) = 1, 'auditoría-resumen de la importación';
  assert not exists (select 1 from public.auditoria where accion like 'correo.destinatario%' and datos::text ~* '(ana|bob)@importa'), 'la auditoría no guarda los correos completos importados';
end $$;
select pg_temp.espera($$select public.fel_op_correo_destinatarios_importar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', array[]::text[])$$, 'al menos un correo');
select pg_temp.espera($$select public.fel_op_correo_destinatarios_importar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', null)$$, 'al menos un correo');
select pg_temp.espera($$select public.fel_op_correo_destinatarios_importar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', (select array_agg('m' || g || '@lote.test') from generate_series(1, 101) g))$$, 'hasta 100');
select pg_temp.espera($$select public.fel_op_correo_destinatarios_importar('00000000-0000-0000-0000-0000000000e3', '10000000-0000-0000-0000-0000000000a1', array['x@x.com'])$$, 'NO_AUTORIZADO');   -- emisor
select pg_temp.espera($$select public.fel_op_correo_destinatarios_importar('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000a1', array['x@x.com'])$$, 'NO_AUTORIZADO');   -- propietario de B en A
select pg_temp.espera($$select public.fel_op_correo_destinatarios_historial('00000000-0000-0000-0000-0000000000e4', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');   -- lector
select pg_temp.espera($$select public.fel_op_correo_destinatarios_historial('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; p uuid := '00000000-0000-0000-0000-0000000000e1'; h jsonb; i uuid; antes int;
begin
  h := public.fel_op_correo_destinatarios_historial(p, a);
  assert jsonb_array_length(h -> 'movimientos') = (select count(*) from public.correo_destinatarios_prueba where empresa_id = a), 'el historial incluye activos y quitados de A';
  assert exists (select 1 from jsonb_array_elements(h -> 'movimientos') x where x ->> 'destinatario' = 'yulisa5053@gmail.com' and (x ->> 'activo')::boolean = false and x ->> 'baja_por_nombre' = 'Persona e1' and x ->> 'agregado_por_nombre' = 'Persona e1' and x ->> 'baja_en' is not null), 'se ve quién agregó y quién quitó';
  assert not exists (select 1 from jsonb_array_elements(h -> 'movimientos') x where x ->> 'destinatario' like '%solo.b%'), 'el historial de A no trae nada de B';
  select id into i from public.correo_destinatarios_prueba where empresa_id = a and destinatario = 'bob@importa.test'; perform public.fel_op_correo_destinatario_quitar(p, a, i);
  h := public.fel_op_correo_destinatarios_historial(p, a); assert exists (select 1 from jsonb_array_elements(h -> 'movimientos') x where x ->> 'destinatario' = 'bob@importa.test' and not (x ->> 'activo')::boolean), 'la baja reciente aparece';
  assert (select bool_and((x.c)::timestamptz >= coalesce((x.siguiente)::timestamptz, '-infinity')) from (select m ->> 'cuando' as c, lead(m ->> 'cuando') over (order by o) as siguiente from jsonb_array_elements(h -> 'movimientos') with ordinality t(m, o)) x), 'ordenado del más reciente al más antiguo';
end $$;
-- ===== tope de 50 por empresa =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; p uuid := '00000000-0000-0000-0000-0000000000e1'; n int; begin
  select count(*) into n from public.correo_destinatarios_prueba where empresa_id = a and activo;
  for i in n + 1 .. 50 loop perform public.fel_op_correo_destinatario_agregar(p, a, 'u' || i || '@tope.test'); end loop;
  assert (select count(*) from public.correo_destinatarios_prueba where empresa_id = a and activo) = 50, 'llegó a 50';
  begin perform public.fel_op_correo_destinatario_agregar(p, a, 'u51@tope.test'); assert false, 'el 51 debe fallar'; exception when others then assert sqlerrm like '%hasta 50%', sqlerrm; end;
  assert (select count(*) from public.correo_destinatarios_prueba where empresa_id = '10000000-0000-0000-0000-0000000000b1' and activo) = 1, 'el tope es por empresa: B no se ve afectada';
  perform public.fel_op_correo_destinatario_agregar('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000b1', 'otro.b@ejemplo.test');
end $$;
-- ===== RLS de lectura por tabla (authenticated): solo con permiso y solo su empresa; nadie escribe =====
select pg_temp.como('00000000-0000-0000-0000-0000000000e2');   -- administrador de A
do $$ begin assert (select count(*) from public.correo_destinatarios_prueba) = 52, 'administrador de A ve las filas (activas y de baja) de A, ninguna de B: ' || (select count(*) from public.correo_destinatarios_prueba)::text; end $$;
select pg_temp.espera($$insert into public.correo_destinatarios_prueba (empresa_id, destinatario, agregado_por) values ('10000000-0000-0000-0000-0000000000a1', 'x@x.com', '00000000-0000-0000-0000-0000000000e2')$$, 'permission denied');
select pg_temp.espera($$update public.correo_destinatarios_prueba set activo = false$$, 'permission denied');
select pg_temp.espera($$select public.fel_op_correo_destinatarios_listar('00000000-0000-0000-0000-0000000000e2', '10000000-0000-0000-0000-0000000000a1')$$, 'permission denied');   -- las fel_op_ no las ejecuta authenticated
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000e3');   -- emisor
do $$ begin assert (select count(*) from public.correo_destinatarios_prueba) = 0 and (select count(*) from public.correo_config_empresa) = 0, 'sin permiso: ninguna fila'; end $$;
select pg_temp.root(); select set_config('role', 'anon', true);
select pg_temp.espera($$select count(*) from public.correo_destinatarios_prueba$$, 'permission denied');
select pg_temp.root();
-- ===== contexto / ambiente (falla cerrado) y configuración por empresa =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; p uuid := '00000000-0000-0000-0000-0000000000e1'; adm uuid := '00000000-0000-0000-0000-0000000000e2'; c jsonb; begin
  c := public.fel_sys_correo_contexto(a); assert c ->> 'ambiente' = 'TEST' and c ->> 'proveedor' = 'ninguno' and (c ->> 'fijado')::boolean = false and (c ->> 'automatico')::boolean = false, 'por defecto: TEST, ninguno, sin fijar, automático apagado: ' || c::text;
  assert public.fel_sys_correo_contexto('10000000-0000-0000-0000-0000000000ff') ->> 'ambiente' = 'TEST', 'empresa desconocida = TEST';
  c := public.fel_op_correo_config_guardar(adm, a, 'digifact', 'Facturas@Empresa-A.com', false); assert c ->> 'proveedor' = 'digifact' and c ->> 'reply_to' = 'facturas@empresa-a.com' and (c ->> 'fijado')::boolean, 'config digifact: ' || c::text;
  c := public.fel_op_correo_config_guardar(p, a, 'resend', null, true); assert c ->> 'proveedor' = 'resend' and c -> 'reply_to' = 'null'::jsonb and (c ->> 'automatico')::boolean, 'cambia a resend, sin reply-to';
  assert public.fel_sys_correo_contexto('10000000-0000-0000-0000-0000000000b1') ->> 'proveedor' = 'ninguno', 'la configuración de A no cambia B';
  begin perform public.fel_op_correo_config_guardar(p, a, 'ambos', null, false); assert false, 'ambos exige confirmación'; exception when others then assert sqlerrm like '%confirmación expresa%', sqlerrm; end;
  c := public.fel_op_correo_config_guardar(p, a, 'ambos', null, false, true); assert c ->> 'proveedor' = 'ambos', 'ambos con confirmación';
  assert (select ambos_confirmado_por from public.correo_config_empresa where empresa_id = a) = p, 'la confirmación de «ambos» queda registrada (quién)';
  c := public.fel_op_correo_config_guardar(p, a, 'ninguno', null, false); assert (select ambos_confirmado_por from public.correo_config_empresa where empresa_id = a) is null, 'al salir de «ambos» se limpia la confirmación';
  assert (select count(*) from public.auditoria where accion = 'correo.config_guardada' and empresa_id = a) = 4, 'auditoría de cada cambio';
  assert (public.fel_op_correo_config_leer(adm, a) ->> 'proveedor') = 'ninguno', 'lectura de la configuración con permiso';
end $$;
select pg_temp.espera($$select public.fel_op_correo_config_guardar('00000000-0000-0000-0000-0000000000e3', '10000000-0000-0000-0000-0000000000a1', 'digifact', null, false)$$, 'NO_AUTORIZADO');
select pg_temp.espera($$select public.fel_op_correo_config_guardar('00000000-0000-0000-0000-0000000000e5', '10000000-0000-0000-0000-0000000000a1', 'digifact', null, false)$$, 'NO_AUTORIZADO');
select pg_temp.espera($$select public.fel_op_correo_config_leer('00000000-0000-0000-0000-0000000000e4', '10000000-0000-0000-0000-0000000000a1')$$, 'NO_AUTORIZADO');
select pg_temp.espera($$select public.fel_op_correo_config_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'otro', null, false)$$, 'no válido');
select pg_temp.espera($$select public.fel_op_correo_config_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'resend', 'a@x.com, b@x.com', false)$$, 'dirección de respuesta');
select pg_temp.espera($$select public.fel_op_correo_config_guardar('00000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000a1', 'resend', E'a@x.com\nBcc: z@x.com', false)$$, 'dirección de respuesta');
-- producción: solo con un canal de producción habilitado (la base hoy lo impide: el contexto no puede salir de TEST por accidente)
select pg_temp.espera($$insert into public.empresa_canales (empresa_id, proveedor_id, ambiente, habilitado) values ('10000000-0000-0000-0000-0000000000a1', 'digifact', 'produccion', true)$$, 'check|violates|foreign key');
-- ===== estado de entrega (webhook) =====
do $$ declare a uuid := '10000000-0000-0000-0000-0000000000a1'; d uuid; o uuid; e1 uuid; e2 uuid; r jsonb; begin
  set local session_replication_role = replica;
  insert into public.documentos (empresa_id, numero_borrador, estado_preparacion, estado_fiscal, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en) values (a, 1, 'revisado', 'certificado', 'S', '1', 'X', now()) returning id into d;
  insert into public.operaciones_fiscales (empresa_id, documento_id, tipo, clave_idempotencia, hash_contenido, estado, resuelta_en, resolucion, proveedor) values (a, d, 'certificacion', 'clave-x-prueba-0001', repeat('a', 64), 'confirmada_exitosa', now(), 'proveedor', 'mock') returning id into o;
  set local session_replication_role = origin;
  insert into public.envios_correo (empresa_id, documento_id, operacion_id, destinatario, origen, proveedor, clave_idempotencia, estado, resuelto_en, proveedor_mensaje_id) values (a, d, o, 'x@ejemplo.test', 'manual', 'resend', 'clave-env-0001', 'aceptado', now(), 'msg_real_1') returning id into e1;
  insert into public.envios_correo (empresa_id, documento_id, operacion_id, destinatario, origen, proveedor, clave_idempotencia, estado, resuelto_en, proveedor_mensaje_id) values (a, d, o, 'y@ejemplo.test', 'reenvio', 'simulado', 'clave-env-0002', 'aceptado', now(), 'msg_sim_1') returning id into e2;
  r := public.fel_sys_correo_entrega('msg_real_1', 'entregado'); assert (r ->> 'aplicado')::boolean and r ->> 'estado' = 'entregado', 'aceptado → entregado: ' || r::text;
  assert (select entrega_en from public.envios_correo where id = e1) is not null, 'queda cuándo';
  r := public.fel_sys_correo_entrega('msg_real_1', 'entregado'); assert not (r ->> 'aplicado')::boolean and r ->> 'motivo' = 'repetido', 'idempotente';
  r := public.fel_sys_correo_entrega('msg_real_1', 'rebotado'); assert not (r ->> 'aplicado')::boolean and r ->> 'motivo' = 'estado_final', 'un estado final no retrocede por un evento tardío';
  r := public.fel_sys_correo_entrega('msg_desconocido', 'entregado'); assert not (r ->> 'aplicado')::boolean and r ->> 'motivo' = 'desconocido', 'identificador desconocido: nada';
  r := public.fel_sys_correo_entrega('msg_sim_1', 'entregado'); assert r ->> 'motivo' = 'desconocido', 'el proveedor simulado nunca se confirma por webhook';
  update public.envios_correo set estado = 'aceptado', proveedor_mensaje_id = 'msg_real_2' where id = e2 and false;
  begin perform public.fel_sys_correo_entrega('msg_real_1', 'abierto'); assert false; exception when others then assert sqlerrm like '%no válido%', sqlerrm; end;
  assert (select count(*) from public.auditoria where accion = 'correo.entregado' and origen = 'fel-webhook-correo') = 1, 'auditoría del webhook, una sola vez';
  assert (select ocurrido_en is not null from public.auditoria where accion = 'correo.entregado'), 'auditoría fechada';
end $$;
-- ===== privilegios =====
do $$ declare f text; begin
  foreach f in array array['fel_sys_correo_contexto(uuid)', 'fel_sys_correo_dest_permite(uuid,text)', 'fel_sys_correo_entrega(text,text,timestamptz)'] loop
    assert not (has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('public', 'public.' || f, 'execute')), f || ': ni anon, ni authenticated, ni PUBLIC';
    assert (select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where oid = ('public.' || f)::regprocedure), f || ': DEFINER con search_path vacío';
    if exists (select 1 from pg_roles where rolname = 'nexa_sys') then assert has_function_privilege('nexa_sys', 'public.' || f, 'execute'), f || ': nexa_sys sí'; end if;
    if exists (select 1 from pg_roles where rolname = 'nexa_app') then assert not has_function_privilege('nexa_app', 'public.' || f, 'execute'), f || ': nexa_app NO'; end if;
  end loop;
  foreach f in array array['fel_op_correo_destinatarios_listar(uuid,uuid)', 'fel_op_correo_destinatario_agregar(uuid,uuid,text)', 'fel_op_correo_destinatario_quitar(uuid,uuid,uuid)', 'fel_op_correo_destinatarios_importar(uuid,uuid,text[])', 'fel_op_correo_destinatarios_historial(uuid,uuid)', 'fel_op_correo_config_leer(uuid,uuid)', 'fel_op_correo_config_guardar(uuid,uuid,text,text,boolean,boolean)'] loop
    assert not (has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute') or has_function_privilege('public', 'public.' || f, 'execute')), f || ': ni anon, ni authenticated, ni PUBLIC';
    assert (select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where oid = ('public.' || f)::regprocedure), f || ': DEFINER con search_path vacío';
  end loop;
  -- la cadena completa generó los envoltorios de sesión y las funciones api.* (M-I, M-K y M-N los producen por catálogo)
  if to_regprocedure('public.fel__sesion_empresa(text)') is not null then
    assert to_regprocedure('public.fel_ses_correo_destinatarios_listar(text)') is not null and to_regprocedure('public.fel_ses_correo_destinatario_agregar(text,text)') is not null and to_regprocedure('public.fel_ses_correo_config_guardar(text,text,text,boolean,boolean)') is not null, 'M-I generó fel_ses_correo_*';
    assert to_regprocedure('public.fel_ses_sys_correo_contexto(text)') is not null and to_regprocedure('public.fel_ses_sys_correo_dest_permite(text,text)') is not null, 'envoltorios de sistema por sesión';
  end if;
  if to_regnamespace('api') is not null then
    assert to_regprocedure('api.correo_destinatarios_listar()') is not null and to_regprocedure('api.correo_destinatario_agregar(text)') is not null and to_regprocedure('api.correo_destinatario_quitar(uuid)') is not null and to_regprocedure('api.correo_config_guardar(text,text,boolean,boolean)') is not null, 'M-N generó api.correo_*';
    assert has_function_privilege('authenticated', 'api.correo_destinatario_agregar(text)', 'execute') and not has_function_privilege('anon', 'api.correo_destinatario_agregar(text)', 'execute'), 'api.*: authenticated sí, anon no';
    assert pg_get_functiondef('api.correo_destinatario_agregar(text)'::regprocedure) ~ 'fel__exigir_(aal2|nivel)', 'agregar exige aal2 (MFA real)';
    assert pg_get_functiondef('api.correo_config_guardar(text,text,boolean,boolean)'::regprocedure) ~ 'fel__exigir_(aal2|nivel)', 'configurar exige aal2';
  end if;
end $$;
select 'PRUEBAS DE CORREO DESTINATARIOS OK';
rollback;
