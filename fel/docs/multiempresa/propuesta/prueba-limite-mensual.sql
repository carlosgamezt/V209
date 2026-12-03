-- Prueba de M-Z16 (datos aislados, transacción que se deshace): el límite mensual que llega de CORE detiene el paso preparada → enviando (no se llama a Digifact);
-- solo cuentan las certificadas del mes en hora de Guatemala (y las que están en vuelo); las rechazadas y las del mes anterior no; sin límite no se bloquea nada.
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
set local session_replication_role = replica;   -- solo para sembrar documentos y operaciones históricas; las comprobaciones corren con todos los disparadores
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; e2 uuid; cli uuid; d uuid; i int; ahora_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint; mes_ms bigint := public.fel__inicio_mes_gt_ms(); begin
  select id into e2 from public.establecimientos where empresa_id = a and codigo_sat = '2';
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8400016-1', 'Cliente Limite') returning id into cli;
  create temp table t_docs (n int primary key, id uuid); grant select on t_docs to public;
  for i in 1..5 loop
    insert into public.documentos (empresa_id, numero_borrador, cliente_id, establecimiento_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, fecha_emision_prevista) values (a, 9160 + i, cli, e2, 10, 10, 11.2, 'revisado', 'ninguno', current_date) returning id into d;
    insert into t_docs values (i, d);
  end loop;
  -- 1: certificada ESTE mes · 2: rechazada este mes · 3: certificada el mes ANTERIOR · 4 y 5: preparadas (las que se intentan enviar)
  insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, proveedor, ambiente)
  select gen_random_uuid(), a, t.id, gen_random_uuid(), repeat('b', 16), repeat('a', 16), '2026-12-01', 2, '11.2', x.estado, x.ms, x.ms, '00000000-0000-0000-0000-0000000000c1', 0, 'digifact', 'test'
  from t_docs t join (values (1, 'certificada', ahora_ms), (2, 'rechazada', ahora_ms), (3, 'certificada', mes_ms - 1000), (4, 'preparada', ahora_ms), (5, 'preparada', ahora_ms)) x(n, estado, ms) on x.n = t.n;
end $$;
set local session_replication_role = origin;
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; u jsonb; c0 bigint; begin
  -- inicio de mes en hora de Guatemala: el 1 a las 00:00 GT = 06:00 UTC
  assert public.fel__inicio_mes_gt_ms('2026-12-15 12:00:00+00') = (extract(epoch from timestamptz '2026-12-01 06:00:00+00') * 1000)::bigint, 'inicio del mes en hora de Guatemala';
  assert public.fel__inicio_mes_gt_ms('2026-12-01 05:59:00+00') = (extract(epoch from timestamptz '2026-11-01 06:00:00+00') * 1000)::bigint, 'antes de las 00:00 GT del día 1 sigue siendo el mes anterior';
  -- sin límite: uso visible, nada bloquea
  u := public.fel_sys_uso_mes(a);
  assert (u ->> 'usadas')::int = 1 and u ->> 'limite' is null and (u ->> 'definido')::boolean = false, 'uso del mes: solo la certificada de este mes cuenta (ni la rechazada ni la del mes anterior): ' || u::text;
  assert (public.fel_sys_limite_verificar(a) ->> 'usadas')::int = 1, 'sin límite: la verificación previa no bloquea';
  -- valores inválidos de CORE
  perform pg_temp.espera($q$select public.fel_sys_limites_aplicar('10000000-0000-0000-0000-00000000000a', '1.5'::jsonb)$q$, 'FEL_REGLA');
  perform pg_temp.espera($q$select public.fel_sys_limites_aplicar('10000000-0000-0000-0000-00000000000a', '-1'::jsonb)$q$, 'FEL_REGLA');
  perform pg_temp.espera($q$select public.fel_sys_limites_aplicar('10000000-0000-0000-0000-00000000000a', '"10"'::jsonb)$q$, 'FEL_REGLA');
  perform pg_temp.espera($q$select public.fel_sys_limites_aplicar('10000000-0000-0000-0000-00000000000a', '5'::jsonb, 'manual')$q$, 'FEL_REGLA');
  assert (public.fel_sys_limites_aplicar(gen_random_uuid(), '5'::jsonb) ->> 'existe')::boolean = false, 'empresa inexistente: no hace nada';
  -- tope 2: la 4 pasa (1 usada < 2); la 5 ya no (2 usadas: la certificada y la 4 en vuelo)
  assert (public.fel_sys_limites_aplicar(a, '2'::jsonb) ->> 'cambio')::boolean, 'se aplica el tope de CORE';
  assert (public.fel_sys_limites_aplicar(a, '2'::jsonb) ->> 'cambio')::boolean = false, 'el mismo valor otra vez no cambia nada (idempotente)';
  assert (select count(*) from public.auditoria where empresa_id = a and accion = 'limite.aplicado' and origen = 'core') = 1, 'el cambio queda auditado con origen core (una vez)';
  update public.digifact_operaciones set estado = 'enviando', actualizada_ms = actualizada_ms + 1 where documento_id = (select id from t_docs where n = 4);
  assert (select estado from public.digifact_operaciones where documento_id = (select id from t_docs where n = 4)) = 'enviando', 'por debajo del tope: pasa a enviando';
  perform pg_temp.espera($q$update public.digifact_operaciones set estado = 'enviando', actualizada_ms = actualizada_ms + 1 where documento_id = (select id from t_docs where n = 5)$q$, 'FEL_LIMITE_MENSUAL: .*límite de 2 documentos');
  assert (select estado from public.digifact_operaciones where documento_id = (select id from t_docs where n = 5)) = 'preparada', 'en el tope: la operación sigue preparada (no se envió nada)';
  perform pg_temp.espera($q$select public.fel_sys_limite_verificar('10000000-0000-0000-0000-00000000000a')$q$, 'FEL_LIMITE_MENSUAL');
  assert (public.fel_sys_uso_mes(a) ->> 'usadas')::int = 2 and (public.fel_sys_uso_mes(a) ->> 'limite')::int = 2, 'uso del mes 2 de 2 (para el aviso de la pantalla)';
  -- la que estaba en vuelo termina rechazada: deja de contar y la 5 ya puede enviarse
  update public.digifact_operaciones set estado = 'rechazada', actualizada_ms = actualizada_ms + 1, resultado = '{"mensaje":"rechazo de prueba"}' where documento_id = (select id from t_docs where n = 4);
  update public.digifact_operaciones set estado = 'enviando', actualizada_ms = actualizada_ms + 1 where documento_id = (select id from t_docs where n = 5);
  assert (select estado from public.digifact_operaciones where documento_id = (select id from t_docs where n = 5)) = 'enviando', 'una rechazada no consume el límite';
  -- los demás cambios de estado no se bloquean aunque se esté en el tope (no se pierde un resultado de Digifact)
  perform public.fel_sys_limites_aplicar(a, '0'::jsonb);
  update public.digifact_operaciones set estado = 'certificada', actualizada_ms = actualizada_ms + 1, resultado = '{"autorizacion":"X"}' where documento_id = (select id from t_docs where n = 5);
  assert (select estado from public.digifact_operaciones where documento_id = (select id from t_docs where n = 5)) = 'certificada', 'el resultado de algo ya enviado se registra aunque el tope sea 0';
  -- null = sin límite: la fila desaparece
  u := public.fel_sys_limites_aplicar(a, 'null'::jsonb);
  assert (u ->> 'limite') is null and (u ->> 'cambio')::boolean and not exists (select 1 from public.empresa_limites where empresa_id = a), 'null de CORE = sin límite (sin fila)';
  assert (public.fel_sys_limite_verificar(a) ->> 'usadas')::int = 2, 'sin límite otra vez: no bloquea';
  -- cursor de eventos de CORE: solo avanza
  c0 := public.fel_sys_cursor_core_leer();
  assert public.fel_sys_cursor_core_guardar(c0 + 7) = c0 + 7, 'el cursor avanza';
  assert public.fel_sys_cursor_core_leer() = c0 + 7, 'el cursor queda guardado';
  assert public.fel_sys_cursor_core_guardar(0) = c0 + 7, 'el cursor nunca retrocede';
  perform pg_temp.espera($q$select public.fel_sys_cursor_core_guardar(-1)$q$, 'FEL_REGLA');
  -- superficie
  assert (select relrowsecurity from pg_class where oid = 'public.empresa_limites'::regclass), 'RLS activa en empresa_limites';
  assert not has_table_privilege('authenticated', 'public.empresa_limites', 'select') and not has_table_privilege('anon', 'public.empresa_limites', 'select'), 'la tabla no es legible por authenticated ni anon';
  assert not has_function_privilege('authenticated', 'public.fel_sys_limites_aplicar(uuid,jsonb,text)', 'execute') and not has_function_privilege('anon', 'public.fel_sys_uso_mes(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.fel_sys_cursor_core_guardar(bigint)', 'execute') and not has_table_privilege('authenticated', 'public.core_eventos_cursor', 'select'), 'las funciones del sistema no son de authenticated ni anon';
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    assert not has_function_privilege('nexa_app', 'public.fel_sys_limites_aplicar(uuid,jsonb,text)', 'execute') and not has_table_privilege('nexa_app', 'public.empresa_limites', 'update'), 'el rol de la aplicación no cambia límites';
  end if;
end $$;
rollback;
select 'PRUEBAS DE M-Z16 OK' as resultado;
