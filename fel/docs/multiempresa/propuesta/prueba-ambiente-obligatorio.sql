-- Prueba de M-Z15 (datos aislados, transacción que se deshace): una operación sin proveedor y ambiente no se puede crear; con ellos sí; el rol de la aplicación no puede actualizar esas dos columnas pero sí las que el motor necesita.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
do $$ begin
  assert (select is_nullable = 'NO' from information_schema.columns where table_schema = 'public' and table_name = 'digifact_operaciones' and column_name = 'proveedor'), 'proveedor NOT NULL';
  assert (select is_nullable = 'NO' from information_schema.columns where table_schema = 'public' and table_name = 'digifact_operaciones' and column_name = 'ambiente'), 'ambiente NOT NULL';
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    assert has_column_privilege('nexa_app', 'public.digifact_operaciones', 'estado', 'update'), 'nexa_app actualiza estado';
    assert has_column_privilege('nexa_app', 'public.digifact_operaciones', 'resultado', 'update'), 'nexa_app actualiza resultado';
    assert not has_column_privilege('nexa_app', 'public.digifact_operaciones', 'ambiente', 'update'), 'nexa_app NO actualiza ambiente';
    assert not has_column_privilege('nexa_app', 'public.digifact_operaciones', 'proveedor', 'update'), 'nexa_app NO actualiza proveedor';
    assert not has_column_privilege('nexa_app', 'public.digifact_operaciones', 'hash', 'update'), 'nexa_app NO actualiza columnas de identidad';
    assert has_table_privilege('nexa_app', 'public.digifact_operaciones', 'insert'), 'nexa_app inserta';
  end if;
end $$;
set local session_replication_role = replica;   -- solo para sembrar el documento de prueba; el resto de la prueba corre con todos los disparadores
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; e2 uuid; cli uuid; d uuid; begin
  select id into e2 from public.establecimientos where empresa_id = a and codigo_sat = '2';
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8400001-1', 'Cliente Obligatorio') returning id into cli;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista) values (a, 961, cli, e2, 10, 10, 11.2, 'revisado', 'ninguno', date '2026-11-20') returning id into d;
  create temp table t_d as select d as id; grant select on t_d to public;
end $$;
set local session_replication_role = origin;
select pg_temp.espera($q$insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento) select gen_random_uuid(), '10000000-0000-0000-0000-00000000000a', id, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-11-20', 2, '11.2', 'preparada', 1, 1, '00000000-0000-0000-0000-0000000000c1', 0 from t_d$q$, 'null value|not-null');
select pg_temp.espera($q$insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, proveedor, ambiente) select gen_random_uuid(), '10000000-0000-0000-0000-00000000000a', id, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-11-20', 2, '11.2', 'preparada', 1, 1, '00000000-0000-0000-0000-0000000000c1', 0, 'digifact', 'sandbox' from t_d$q$, 'digifact_op_ambiente_valido');
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    set local role nexa_app;
    insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, proveedor, ambiente) select gen_random_uuid(), '10000000-0000-0000-0000-00000000000a', id, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-11-20', 2, '11.2', 'preparada', 1, 1, '00000000-0000-0000-0000-0000000000c1', 0, 'digifact', 'test' from t_d;   -- el motor crea la operación con su proveedor y ambiente
    begin update public.digifact_operaciones set ambiente = 'produccion' where documento_id = (select id from t_d); raise exception 'ESPERABA permission denied'; exception when insufficient_privilege then null; end;
    begin update public.digifact_operaciones set proveedor = 'digifact' where documento_id = (select id from t_d); raise exception 'ESPERABA permission denied'; exception when insufficient_privilege then null; end;
    update public.digifact_operaciones set estado = 'enviando', actualizada_ms = 2 where documento_id = (select id from t_d);   -- lo que el motor sí actualiza
    reset role;
    assert (select ambiente from public.digifact_operaciones where documento_id = (select id from t_d)) = 'test' and (select estado from public.digifact_operaciones where documento_id = (select id from t_d)) = 'enviando', 'registrada con test y avanzó de estado';
  end if;
end $$;
rollback;
select 'PRUEBAS DE M-Z15 OK' as resultado;
