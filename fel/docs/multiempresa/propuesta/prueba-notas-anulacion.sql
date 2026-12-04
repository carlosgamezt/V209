-- Prueba de M-Z18 (datos aislados, transacción que se deshace): no se anula un documento con nota vigente; una nota no se envía si su origen ya no está vigente.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
create temp table t_n (k text primary key, id uuid); grant select on t_n to public;
set local session_replication_role = replica;   -- solo para sembrar; las comprobaciones corren con todos los disparadores
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; e2 uuid; cli uuid; o1 uuid; o2 uuid; n1 uuid; n2 uuid; ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint; begin
  select id into e2 from public.establecimientos where empresa_id = a and codigo_sat = '2';
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8400018-8', 'Cliente Notas') returning id into cli;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista, tipo_dte, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en)
    values (a, 9181, cli, e2, 100, 100, 112, 'revisado', 'certificado', current_date, 'FACT', 'AAAA0001', '1', 'AAAA0001-0000-0000-0000-000000000001', now()) returning id into o1;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista, tipo_dte, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en)
    values (a, 9182, cli, e2, 100, 100, 112, 'revisado', 'certificado', current_date, 'FACT', 'AAAA0002', '2', 'AAAA0002-0000-0000-0000-000000000002', now()) returning id into o2;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista, tipo_dte, documento_origen_id, referencia_origen, motivo_ajuste, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en)
    values (a, 9183, cli, e2, 10, 10, 11.2, 'revisado', 'certificado', current_date, 'NCRE', o1, '{}'::jsonb, 'Devolución', 'AAAA0003', '3', 'AAAA0003-0000-0000-0000-000000000003', now()) returning id into n1;
  insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista, tipo_dte, documento_origen_id, referencia_origen, motivo_ajuste)
    values (a, 9184, cli, e2, 10, 10, 11.2, 'revisado', 'ninguno', current_date, 'NCRE', o2, '{}'::jsonb, 'Devolución') returning id into n2;
  insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, proveedor, ambiente)
    values (gen_random_uuid(), a, n2, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-12-01', 2, '11.2', 'preparada', ms, ms, '00000000-0000-0000-0000-0000000000c1', 0, 'digifact', 'test');
  insert into t_n values ('o1', o1), ('o2', o2), ('n1', n1), ('n2', n2);
end $$;
set local session_replication_role = origin;
do $$ declare o1 uuid := (select id from t_n where k = 'o1'); o2 uuid := (select id from t_n where k = 'o2'); n1 uuid := (select id from t_n where k = 'n1'); n2 uuid := (select id from t_n where k = 'n2'); begin
  perform set_config('fel.op_fiscal', 'on', true);   -- como lo hace fel__fiscal_cambiar: la ruta de estados existente
  -- (1) con la nota certificada, el origen no pasa a anulación (ni solicitada ni directa)
  perform pg_temp.espera(format('update public.documentos set estado_fiscal = %L, anulacion_solicitada_en = now() where id = %L', 'anulacion_solicitada', o1), 'FEL_REGLA: Este documento tiene una nota de crédito vigente');
  perform pg_temp.espera(format('update public.documentos set estado_fiscal = %L, anulacion_solicitada_en = now(), anulado_en = now() where id = %L', 'anulado', o1), 'nota de crédito vigente');
  -- un documento SIN notas se anula como siempre
  update public.documentos set estado_fiscal = 'anulacion_solicitada', anulacion_solicitada_en = now() where id = o2;
  assert (select estado_fiscal from public.documentos where id = o2) = 'anulacion_solicitada', 'sin nota vigente la anulación sigue su camino';
  -- (2) la nota de o2 (preparada) ya no se envía: su origen está en anulación
  perform pg_temp.espera(format('update public.digifact_operaciones set estado = %L where documento_id = %L', 'enviando', n2), 'FEL_REGLA: El documento de origen ya no está vigente');
  update public.documentos set estado_fiscal = 'certificado', anulacion_solicitada_en = null where id = o2;   -- (la anulación se rechazó: vuelve a certificado)
  update public.digifact_operaciones set estado = 'enviando' where documento_id = n2;
  assert (select estado from public.digifact_operaciones where documento_id = n2) = 'enviando', 'con el origen vigente la nota se envía';
  -- y ahora, con esa nota EN VUELO, o2 tampoco se anula
  perform pg_temp.espera(format('update public.documentos set estado_fiscal = %L, anulacion_solicitada_en = now() where id = %L', 'anulacion_solicitada', o2), 'nota de crédito vigente');
  -- (3) si la nota de o1 se anula, o1 ya se puede anular
  update public.documentos set estado_fiscal = 'anulacion_solicitada', anulacion_solicitada_en = now() where id = n1;
  update public.documentos set estado_fiscal = 'anulado', anulado_en = now() where id = n1;
  update public.documentos set estado_fiscal = 'anulacion_solicitada', anulacion_solicitada_en = now() where id = o1;
  assert (select estado_fiscal from public.documentos where id = o1) = 'anulacion_solicitada', 'con la nota anulada el origen se puede anular';
  -- (4) superficie: los disparadores no se ejecutan como funciones
  assert not has_function_privilege('authenticated', 'public.fel__anulacion_sin_nota_guardia()', 'execute') and not has_function_privilege('anon', 'public.fel__nota_origen_vigente_guardia()', 'execute'), 'sin EXECUTE para los roles de la aplicación';
end $$;
select 'PRUEBAS DE M-Z18 OK' as resultado;
rollback;
