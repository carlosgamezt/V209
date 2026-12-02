-- Prueba de M-Z13 con DATOS aislados (PostgreSQL efímero de la prueba; una transacción que se deshace): el ayudante public.fel__canal_digifact devuelve EXACTAMENTE lo que la persona puede ver en `documentos`
-- (permiso borradores.ver + alcance de establecimiento + empresa de la sesión), certificado por Digifact; nada de otra empresa, de otro establecimiento fuera de su alcance, sin permiso, sin sesión viva ni con otro rol.
-- Personas de la fixture: c1 (empresa A), c2 (A, sin establecimiento asignado), c3 (A → est. 2), c5 (A → est. 67), c6 (A → ambos), d1 (empresa B). Documentos: dA2 y dA67 (A), dX (A, operación NO certificada), dB (B).
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.como(p_uid text, p_sesion text, p_aal text default 'aal1') returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
create temp table t_u (u uuid primary key, s uuid not null); grant select on t_u to public;
insert into t_u select u, ('98000000-0000-0000-0000-' || lpad(to_hex(row_number() over ()), 12, '0'))::uuid from (values ('00000000-0000-0000-0000-0000000000c1'::uuid), ('00000000-0000-0000-0000-0000000000c2'), ('00000000-0000-0000-0000-0000000000c3'), ('00000000-0000-0000-0000-0000000000c5'), ('00000000-0000-0000-0000-0000000000c6'), ('00000000-0000-0000-0000-0000000000d1')) v(u);
insert into auth.sessions (id, user_id, aal) select s, u, 'aal1' from t_u;
create or replace function pg_temp.sesion(p_uid text) returns void language sql as $$ select pg_temp.como(p_uid, (select s::text from t_u where u = p_uid::uuid)) $$;
create temp table t_d (clave text primary key, id uuid not null); grant select on t_d to public;
-- ===== datos propios (solo esta transacción) =====
set local session_replication_role = replica;
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; b uuid := '10000000-0000-0000-0000-00000000000b'; e2 uuid; e67 uuid; eb uuid; cli uuid; clib uuid; i int := 0; r record;
begin
  select id into e2 from public.establecimientos where empresa_id = a and codigo_sat = '2'; select id into e67 from public.establecimientos where empresa_id = a and codigo_sat = '67'; select id into eb from public.establecimientos where empresa_id = b order by codigo_sat limit 1;
  assert e2 is not null and e67 is not null and eb is not null, 'la fixture trae los establecimientos 2 y 67 de A y uno de B';
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8200001-1', 'Cliente Canal A') returning id into cli;
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (b, 'NIT', '8200002-2', 'Cliente Canal B') returning id into clib;
  for r in select * from (values ('dA2', a, e2, 2, cli, 'certificada'), ('dA67', a, e67, 67, cli, 'certificada'), ('dX', a, e2, 2, cli, 'rechazada'), ('dB', b, eb, 1, clib, 'certificada')) v(k, emp, est, cod, cl, op) loop
    i := i + 1;
    insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en, fecha_emision_prevista)
      values (r.emp, 900 + i, r.cl, r.est, 10, 10, 11.2, 'revisado', case when r.op = 'certificada' then 'certificado' else 'rechazado' end, case when r.op = 'certificada' then 'CANAL' || i end, case when r.op = 'certificada' then i::text end, case when r.op = 'certificada' then 'A0000000-0000-4000-8000-00000000000' || i end, case when r.op = 'certificada' then now() end, date '2026-11-20')
      returning id into cli; insert into t_d values (r.k, cli); cli := (select id from public.clientes where empresa_id = a and numero_identificacion = '8200001-1');
    insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, resultado)
      values (gen_random_uuid(), r.emp, (select id from t_d where clave = r.k), gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-11-20', r.cod, '11.2', r.op, 1000 + i, 2000 + i, '00000000-0000-0000-0000-0000000000c1', 0, case when r.op = 'certificada' then jsonb_build_object('autorizacion', 'A0000000-0000-4000-8000-00000000000' || i, 'serie', 'CANAL' || i, 'numero', i::text) end);
  end loop;
end $$;
set local session_replication_role = origin;
update public.plataforma_parametros set valor = 0 where clave = 'establecimiento_por_usuario';
create or replace function pg_temp.pedidos() returns uuid[] language sql as $$ select array(select id from t_d order by clave) $$;
create or replace function pg_temp.canal() returns text language sql as $$ select coalesce(string_agg((select clave from t_d where id = c.documento_id), ',' order by (select clave from t_d where id = c.documento_id)), '') from public.fel__canal_digifact(pg_temp.pedidos()) c $$;
-- lo que la persona VE en `documentos` (RLS) de entre los documentos de prueba que están certificados por Digifact (dA2, dA67, dB)
create or replace function pg_temp.visto() returns text language sql as $$ select coalesce(string_agg(t.clave, ',' order by t.clave), '') from t_d t where t.clave in ('dA2', 'dA67', 'dB') and exists (select 1 from public.documentos d where d.id = t.id) $$;
-- ===== 1) alcance apagado: cada persona recibe solo lo de SU empresa; igual a lo que ve por RLS =====
select pg_temp.sesion('00000000-0000-0000-0000-0000000000c1');
do $$ begin assert pg_temp.canal() = 'dA2,dA67', 'c1 (A): sus dos certificados, nunca dB ni el no certificado: ' || pg_temp.canal(); assert pg_temp.canal() = pg_temp.visto(), 'c1: ayudante = RLS'; end $$;
select pg_temp.sesion('00000000-0000-0000-0000-0000000000d1');
do $$ begin assert pg_temp.canal() = 'dB', 'd1 (B): solo dB: ' || pg_temp.canal(); assert pg_temp.canal() = pg_temp.visto(), 'd1: ayudante = RLS'; assert not exists (select 1 from public.fel__canal_digifact(array[(select id from t_d where clave = 'dA2')])), 'd1 NO obtiene dA2 aunque conozca su id'; end $$;
-- ===== 2) alcance encendido: por establecimiento asignado =====
select pg_temp.root(); update public.plataforma_parametros set valor = 1 where clave = 'establecimiento_por_usuario';
select pg_temp.sesion('00000000-0000-0000-0000-0000000000c3');
do $$ begin assert pg_temp.canal() = 'dA2', 'c3 (est. 2): solo dA2 aunque pida dA67 por su id: ' || pg_temp.canal(); assert pg_temp.canal() = pg_temp.visto(), 'c3: ayudante = RLS';
  assert not exists (select 1 from public.fel__canal_digifact(array[(select id from t_d where clave = 'dA67')])), 'acceso DIRECTO al ayudante con el id de un documento de otro establecimiento: denegado'; end $$;
select pg_temp.sesion('00000000-0000-0000-0000-0000000000c5');
do $$ begin assert pg_temp.canal() = 'dA67', 'c5 (est. 67): solo dA67: ' || pg_temp.canal(); assert pg_temp.canal() = pg_temp.visto(), 'c5: ayudante = RLS'; end $$;
select pg_temp.sesion('00000000-0000-0000-0000-0000000000c6');
do $$ begin assert pg_temp.canal() = 'dA2,dA67', 'c6 (ambos): los dos: ' || pg_temp.canal(); assert pg_temp.canal() = pg_temp.visto(), 'c6: ayudante = RLS'; end $$;
select pg_temp.sesion('00000000-0000-0000-0000-0000000000c2');
do $$ begin assert pg_temp.canal() = pg_temp.visto(), 'c2 (sin establecimiento asignado): ayudante = RLS (' || pg_temp.canal() || ')'; end $$;
select pg_temp.sesion('00000000-0000-0000-0000-0000000000c1');
do $$ begin assert pg_temp.canal() = pg_temp.visto(), 'c1 con alcance encendido: ayudante = RLS'; assert pg_temp.canal() not like '%dB%', 'c1 nunca ve dB'; end $$;
-- ===== 3) sin permiso: vacío, no error =====
select pg_temp.root(); update public.miembros set permisos_revocados = array['borradores.ver'] where user_id = '00000000-0000-0000-0000-0000000000c3';
select pg_temp.sesion('00000000-0000-0000-0000-0000000000c3');
do $$ begin assert pg_temp.canal() = '', 'sin borradores.ver el ayudante devuelve vacío: ' || pg_temp.canal(); assert pg_temp.visto() = '', 'y la RLS tampoco deja ver'; end $$;
select pg_temp.root(); update public.miembros set permisos_revocados = '{}' where user_id = '00000000-0000-0000-0000-0000000000c3';
-- ===== 4) sesión inválida, otro rol, tabla directa, entradas anómalas =====
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '99999999-9999-9999-9999-999999999999');
select pg_temp.espera('select * from public.fel__canal_digifact(array[gen_random_uuid()])', 'sesión no válida');   -- con una sesión que no existe el ayudante NO responde: error de autorización, jamás datos
select pg_temp.sesion('00000000-0000-0000-0000-0000000000c3');
select pg_temp.espera('select count(*) from public.digifact_operaciones', 'permission denied');   -- la tabla sigue sin acceso directo para authenticated
do $$ begin assert (select count(*) from public.fel__canal_digifact(null)) = 0 and (select count(*) from public.fel__canal_digifact('{}'::uuid[])) = 0, 'lista nula o vacía: sin filas';
  assert (select count(*) from public.fel__canal_digifact(array(select gen_random_uuid() from generate_series(1, 500)))) = 0, '500 ids inventados: sin filas'; end $$;
select pg_temp.root(); set local role anon;
select pg_temp.espera('select * from public.fel__canal_digifact(array[gen_random_uuid()])', 'permission denied');   -- anon no puede ejecutar el ayudante
select pg_temp.root();
rollback;
select 'PRUEBAS DE M-Z13 CON DATOS OK' as resultado;
