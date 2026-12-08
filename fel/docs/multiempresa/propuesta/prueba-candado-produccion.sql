-- Prueba de M-Z23 (datos aislados, transacción que se deshace): una operación de PRODUCCIÓN solo se crea y solo pasa a «enviando» con la empresa habilitada por la plataforma y el tipo
-- habilitado de verdad (certificacion_test no basta); TEST no cambia; apagar la empresa detiene el envío pendiente.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
create temp table t_x (k text primary key, id uuid); grant all on t_x to public;
set local session_replication_role = replica;   -- solo para sembrar documentos; las comprobaciones corren con todos los disparadores
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; e2 uuid; cli uuid; d uuid; i int; begin
  select id into e2 from public.establecimientos where empresa_id = a and codigo_sat = '2';
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8400017-K', 'Cliente Produccion') returning id into cli;
  for i in 1..3 loop
    insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista)
      values (a, 9230 + i, cli, e2, 10, 10, 11.2, 'revisado', 'ninguno', current_date) returning id into d;
    insert into t_x values ('d' || i, d);
  end loop;
  update public.documentos set tipo_dte = 'FPEQ' where id = (select id from t_x where k = 'd3');   -- en pruebas: certifica en TEST, no de verdad
  update public.empresas set emision_real_habilitada = false, emision_autorizada_por = null, emision_autorizada_en = null where id = a;
end $$;
set local session_replication_role = origin;
create or replace function pg_temp.op(p_doc text, p_amb text, p_estado text) returns text language sql as $$
  select format($f$insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, proveedor, ambiente)
    values (gen_random_uuid(), '10000000-0000-0000-0000-00000000000a', %L, gen_random_uuid(), repeat('b', 16), repeat('a', 16), current_date, 2, '11.2', %L, 1000, 1000, '00000000-0000-0000-0000-0000000000c1', 0, 'digifact', %L)$f$,
    (select id from t_x where k = p_doc), p_estado, p_amb) $$;
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; o uuid; begin
  -- TEST no cambia: se prepara aunque la empresa no tenga emisión real
  execute pg_temp.op('d1', 'test', 'preparada');
  -- PRODUCCIÓN con la empresa sin habilitar: no se crea
  perform pg_temp.espera(pg_temp.op('d2', 'produccion', 'preparada'), 'FEL_PRODUCCION: la empresa no tiene la emisión real habilitada');
  -- la plataforma la habilita (directo, como lo haría fel_admin_emision; sin disparadores de empresa para no depender del régimen de la semilla)
  set local session_replication_role = replica; update public.empresas set emision_real_habilitada = true, emision_autorizada_por = '00000000-0000-0000-0000-0000000000c1', emision_autorizada_en = now() where id = a; set local session_replication_role = origin;
  execute pg_temp.op('d2', 'produccion', 'preparada');   -- FACT: habilitada de verdad
  perform pg_temp.espera(pg_temp.op('d3', 'produccion', 'preparada'), 'FEL_PRODUCCION: el tipo de documento «FPEQ» no está habilitado');
  -- apagar la empresa detiene el paso a «enviando» de lo ya preparado
  select id into o from public.digifact_operaciones where empresa_id = a and documento_id = (select id from t_x where k = 'd2');
  set local session_replication_role = replica; update public.empresas set emision_real_habilitada = false where id = a; set local session_replication_role = origin;
  perform pg_temp.espera(format('update public.digifact_operaciones set estado = %L, actualizada_ms = 2000 where id = %L', 'enviando', o), 'FEL_PRODUCCION');
  set local session_replication_role = replica; update public.empresas set emision_real_habilitada = true where id = a; set local session_replication_role = origin;
  update public.digifact_operaciones set estado = 'enviando', actualizada_ms = 2000 where id = o;   -- habilitada otra vez: pasa
  assert (select estado from public.digifact_operaciones where id = o) = 'enviando', 'con la empresa habilitada la operación de producción se envía';
end $$;
rollback;
select 'PRUEBAS DE M-Z23 OK' as resultado;
