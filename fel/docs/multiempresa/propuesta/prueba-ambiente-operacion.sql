-- Prueba de M-Z14 con datos aislados (transacción que se deshace): columnas, restricciones, inmutabilidad, relleno solo con evidencia y lectura del ambiente REGISTRADO por el ayudante.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
do $$ begin
  assert (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'digifact_operaciones' and column_name in ('proveedor', 'ambiente')) = 2, 'las dos columnas existen';
  assert exists (select 1 from pg_trigger where tgname = 'digifact_op_registro_inmutable_t' and not tgisinternal), 'disparador de inmutabilidad';
end $$;
set local session_replication_role = replica;
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; e2 uuid; cli uuid; d1 uuid; d2 uuid; d3 uuid; o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid(); o3 uuid := gen_random_uuid(); n int; begin
  select id into e2 from public.establecimientos where empresa_id = a and codigo_sat = '2';
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8300001-1', 'Cliente Ambiente') returning id into cli;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en, fecha_emision_prevista) values (a, 951, cli, e2, 10, 10, 11.2, 'revisado', 'certificado', 'AMB1', '1', 'B0000000-0000-4000-8000-000000000001', now(), date '2026-11-20') returning id into d1;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en, fecha_emision_prevista) values (a, 952, cli, e2, 10, 10, 11.2, 'revisado', 'certificado', 'AMB2', '2', 'B0000000-0000-4000-8000-000000000002', now(), date '2026-11-20') returning id into d2;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en, fecha_emision_prevista) values (a, 953, cli, e2, 10, 10, 11.2, 'revisado', 'certificado', 'AMB3', '3', 'B0000000-0000-4000-8000-000000000003', now(), date '2026-11-20') returning id into d3;
  insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, resultado) values
    (o1, a, d1, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-11-20', 2, '11.2', 'certificada', 1, 2, '00000000-0000-0000-0000-0000000000c1', 0, '{"autorizacion":"B0000000-0000-4000-8000-000000000001","serie":"AMB1","numero":"1"}'),
    (o2, a, d2, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-11-20', 2, '11.2', 'certificada', 3, 4, '00000000-0000-0000-0000-0000000000c1', 0, '{"autorizacion":"B0000000-0000-4000-8000-000000000002","serie":"AMB2","numero":"2"}'),
    (o3, a, d3, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-11-20', 2, '11.2', 'certificada', 5, 6, '00000000-0000-0000-0000-0000000000c1', 0, '{"autorizacion":"B0000000-0000-4000-8000-000000000003","serie":"AMB3","numero":"3"}');
  -- evidencia SOLO para o1: su evento de auditoría de la integración TEST (o2 y o3 no lo tienen)
  insert into public.auditoria (empresa_id, accion, entidad, entidad_id, origen, datos) values (a, 'digifact_test.certificada', 'digifact', d1::text, 'fel-api', jsonb_build_object('operacion', o1::text));
  create temp table t_o as select o1, o2, o3, d1, d2, d3; grant select on t_o to public;
end $$;
set local session_replication_role = origin;
-- relleno con evidencia (el mismo UPDATE de la migración, repetido sobre estos datos): solo o1 queda registrada; o2 y o3 siguen «sin registrar»
alter table public.digifact_operaciones disable trigger digifact_op_guarda;   -- como en la migración (y para ejercer las restricciones y el disparador de M-Z14 sin que la guarda de operaciones certificadas se anticipe); se deshace con la transacción
update public.digifact_operaciones o set proveedor = 'digifact', ambiente = 'test' where o.ambiente is null and exists (select 1 from public.auditoria a where a.empresa_id = o.empresa_id and a.accion in ('digifact_test.envio_iniciado', 'digifact_test.certificada') and a.datos ->> 'operacion' = o.id::text);
do $$ declare t record; begin select * into t from t_o;
  assert (select ambiente from public.digifact_operaciones where id = t.o1) = 'test' and (select proveedor from public.digifact_operaciones where id = t.o1) = 'digifact', 'con evidencia: registrada';
  assert (select ambiente is null and proveedor is null from public.digifact_operaciones where id = t.o2), 'sin evidencia: queda sin registrar (no se supone)'; end $$;
-- restricciones e inmutabilidad
select pg_temp.espera('update public.digifact_operaciones set ambiente = ''produccion'', proveedor = ''digifact'' where id = (select o1 from t_o)', 'no se modifican');
select pg_temp.espera('update public.digifact_operaciones set ambiente = ''xx'', proveedor = ''digifact'' where id = (select o2 from t_o)', 'digifact_op_ambiente_valido');
select pg_temp.espera('update public.digifact_operaciones set ambiente = ''test'' where id = (select o2 from t_o)', 'digifact_op_registro_par');
select pg_temp.espera('update public.digifact_operaciones set ambiente = ''test'', proveedor = ''otro'' where id = (select o2 from t_o)', 'digifact_op_proveedor_valido');
update public.digifact_operaciones set ambiente = 'produccion', proveedor = 'digifact' where id = (select o3 from t_o);   -- una operación sin registrar SÍ puede registrarse (una vez)
select pg_temp.espera('update public.digifact_operaciones set ambiente = ''test'' where id = (select o3 from t_o)', 'no se modifican|digifact_op_registro_par');
alter table public.digifact_operaciones enable trigger digifact_op_guarda;
select pg_temp.espera('update public.digifact_operaciones set actualizada_ms = 99 where id = (select o1 from t_o)', 'ya no cambia');   -- la guarda de operaciones certificadas sigue activa e intacta
-- el ayudante muestra el ambiente REGISTRADO y «sin registrar» donde no hay registro (persona c1 de la empresa A, con permiso y sin alcance)
insert into auth.sessions (id, user_id, aal) values ('98100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'aal1');
update public.plataforma_parametros set valor = 0 where clave = 'establecimiento_por_usuario';
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000c1', 'role', 'authenticated', 'session_id', '98100000-0000-0000-0000-000000000001', 'aal', 'aal1')::text, true);
set local role authenticated;
do $$ declare t record; begin select * into t from t_o;
  assert (select ambiente from public.fel__canal_digifact(array[t.d1, t.d2, t.d3]) c where c.documento_id = t.d1) = 'test', 'registrada con evidencia: test';
  assert (select ambiente from public.fel__canal_digifact(array[t.d1, t.d2, t.d3]) c where c.documento_id = t.d2) = 'sin registrar', 'sin registro: «sin registrar», nunca test por suposición';
  assert (select ambiente from public.fel__canal_digifact(array[t.d1, t.d2, t.d3]) c where c.documento_id = t.d3) = 'produccion', 'el ambiente registrado manda (aquí produccion, solo en esta prueba)';
end $$;
reset role;
rollback;
select 'PRUEBAS DE M-Z14 OK' as resultado;
