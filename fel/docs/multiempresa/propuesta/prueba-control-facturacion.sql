-- Prueba de M-Z19 (datos aislados, transacción que se deshace): la cantidad asignada por CORE solo LLEVA EL CONTROL (no bloquea) salvo «bloquear_al_llegar» = 1;
-- cuentan certificados de cualquier tipo y anulaciones del mes; el exceso se informa; las anulaciones nunca se bloquean; RECI queda certificable en TEST.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
set local session_replication_role = replica;   -- solo para sembrar documentos, operaciones y anulaciones; las comprobaciones corren con todos los disparadores
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; e2 uuid; cli uuid; d uuid; i int; ahora_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint; mes_ms bigint := public.fel__inicio_mes_gt_ms(); begin
  delete from public.empresa_limites where empresa_id = a;
  select id into e2 from public.establecimientos where empresa_id = a and codigo_sat = '2';
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8400016-1', 'Cliente Control') returning id into cli;
  create temp table t_docs (n int primary key, id uuid, op uuid); grant select on t_docs to public;
  for i in 1..6 loop
    insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista) values (a, 9190 + i, cli, e2, 10, 10, 11.2, 'revisado', 'ninguno', current_date) returning id into d;
    insert into t_docs values (i, d, gen_random_uuid());
  end loop;
  -- 1 y 2: certificadas ESTE mes · 3: certificada el mes ANTERIOR · 4: rechazada · 5 y 6: preparadas
  insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, proveedor, ambiente)
  select t.op, a, t.id, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-12-01', 2, '11.2', x.estado, x.ms, x.ms, '00000000-0000-0000-0000-0000000000c1', 0, 'digifact', 'test'
  from t_docs t join (values (1, 'certificada', ahora_ms), (2, 'certificada', ahora_ms), (3, 'certificada', mes_ms - 1000), (4, 'rechazada', ahora_ms), (5, 'preparada', ahora_ms), (6, 'preparada', ahora_ms)) x(n, estado, ms) on x.n = t.n;
  if to_regclass('public.digifact_anulaciones') is not null then   -- anulación de la 1 este mes (cuenta) y una rechazada de la 2 (no cuenta)
    execute $q$insert into public.digifact_anulaciones (id, empresa_id, documento_id, operacion_cert_id, autorizacion, nit_receptor, fecha_emision, motivo, estado, creada_ms, actualizada_ms, actor_id)
      select gen_random_uuid(), $1, t.id, t.op, 'AAAAAAAA-1111-2222-3333-444444444444', '84000161', '2026-12-01T10:00:00', 'prueba de control', x.estado, $2, $2, '00000000-0000-0000-0000-0000000000c1'
      from t_docs t join (values (1, 'anulada'), (2, 'rechazada')) x(n, estado) on x.n = t.n$q$ using a, ahora_ms;
  end if;
end $$;
set local session_replication_role = origin;
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; u jsonb; anul int := case when to_regclass('public.digifact_anulaciones') is null then 0 else 1 end; begin
  -- sin cantidad asignada: se cuenta igual
  u := public.fel_sys_uso_mes(a);
  assert (u ->> 'certificados')::int = 2 and (u ->> 'anulaciones')::int = anul and (u ->> 'usadas')::int = 2 + anul and u ->> 'limite' is null and not (u ->> 'bloquear')::boolean and (u ->> 'exceso')::int = 0,
    'uso sin cantidad: 2 certificadas del mes + anulaciones del mes (ni rechazadas ni del mes anterior): ' || u::text;
  -- número de CORE = solo control: por encima de lo asignado NO bloquea y se informa el exceso
  assert (public.fel_sys_limites_aplicar(a, '1'::jsonb) ->> 'bloquear')::boolean = false, 'un número solo es cantidad asignada (control)';
  u := public.fel_sys_limite_verificar(a);
  assert (u ->> 'exceso')::int = 1 + anul and (u ->> 'limite')::int = 1, 'solo control: la verificación previa no bloquea e informa el exceso: ' || u::text;
  update public.digifact_operaciones set estado = 'enviando', actualizada_ms = actualizada_ms + 1 where id = (select op from t_docs where n = 5);
  assert (select estado from public.digifact_operaciones where id = (select op from t_docs where n = 5)) = 'enviando', 'solo control: pasa a enviando aunque se haya pasado de lo asignado';
  -- objeto de CORE con «Bloquear al llegar»
  u := public.fel_sys_limites_aplicar(a, '{"certificaciones_mes": 3, "bloquear_al_llegar": 1}'::jsonb);
  assert (u ->> 'cambio')::boolean and (u ->> 'bloquear')::boolean and (u ->> 'limite')::int = 3, 'se aplica cantidad + bloqueo: ' || u::text;
  assert (public.fel_sys_limites_aplicar(a, '{"certificaciones_mes": 3, "bloquear_al_llegar": 1}'::jsonb) ->> 'cambio')::boolean = false, 'idempotente';
  assert (select count(*) from public.auditoria where empresa_id = a and accion = 'limite.aplicado' and origen = 'core' and datos ->> 'bloquear' = 'true') = 1, 'el cambio de modo queda auditado';
  -- usadas = 2 certificadas + 1 enviando + anulaciones ≥ 3 → bloquea
  perform pg_temp.espera($q$update public.digifact_operaciones set estado = 'enviando', actualizada_ms = actualizada_ms + 1 where id = (select op from t_docs where n = 6)$q$, 'FEL_LIMITE_MENSUAL: .*límite de 3 documentos');
  perform pg_temp.espera($q$select public.fel_sys_limite_verificar('10000000-0000-0000-0000-00000000000a')$q$, 'FEL_LIMITE_MENSUAL');
  -- vuelve a solo control: ya no bloquea
  assert (public.fel_sys_limites_aplicar(a, '{"certificaciones_mes": 3, "bloquear_al_llegar": 0}'::jsonb) ->> 'cambio')::boolean, 'se quita el bloqueo';
  update public.digifact_operaciones set estado = 'enviando', actualizada_ms = actualizada_ms + 1 where id = (select op from t_docs where n = 6);
  assert (select estado from public.digifact_operaciones where id = (select op from t_docs where n = 6)) = 'enviando', 'sin bloqueo: pasa';
  -- objeto sin cantidad = sin fila; bloquear sin cantidad no queda
  u := public.fel_sys_limites_aplicar(a, '{"certificaciones_mes": null, "bloquear_al_llegar": 1}'::jsonb);
  assert u ->> 'limite' is null and not (u ->> 'bloquear')::boolean and not exists (select 1 from public.empresa_limites where empresa_id = a), 'sin cantidad no hay bloqueo ni fila';
  -- valores inválidos
  perform pg_temp.espera($q$select public.fel_sys_limites_aplicar('10000000-0000-0000-0000-00000000000a', '{"certificaciones_mes": 5, "bloquear_al_llegar": 2}'::jsonb)$q$, 'FEL_REGLA');
  perform pg_temp.espera($q$select public.fel_sys_limites_aplicar('10000000-0000-0000-0000-00000000000a', '{"certificaciones_mes": 5, "bloquear_al_llegar": true}'::jsonb)$q$, 'FEL_REGLA');
  perform pg_temp.espera($q$select public.fel_sys_limites_aplicar('10000000-0000-0000-0000-00000000000a', '{"certificaciones_mes": 5, "otro": 1}'::jsonb)$q$, 'FEL_REGLA');
  perform pg_temp.espera($q$select public.fel_sys_limites_aplicar('10000000-0000-0000-0000-00000000000a', '{"certificaciones_mes": "5"}'::jsonb)$q$, 'FEL_REGLA');
  -- RECI certificable en TEST (y FACT y NCRE siguen)
  assert public.fel_tipos_certificacion_test() @> array['FACT', 'NCRE', 'RECI'], 'RECI se puede certificar en TEST: ' || public.fel_tipos_certificacion_test()::text;
  assert not (select certificacion_habilitada from public.fel_tipos_dte where codigo = 'RECI'), 'RECI NO se habilita fuera de TEST';
  -- superficie
  assert not has_table_privilege('authenticated', 'public.empresa_limites', 'select') and not has_function_privilege('authenticated', 'public.fel_sys_limites_aplicar(uuid,jsonb,text)', 'execute') and not has_function_privilege('anon', 'public.fel_sys_uso_mes(uuid)', 'execute'), 'superficie cerrada';
end $$;
rollback;
select 'PRUEBAS DE M-Z19 OK' as resultado;
