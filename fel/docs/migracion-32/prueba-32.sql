-- Prueba de la PROPUESTA 32 (anulaciones de Digifact TEST) con la cadena completa presente (se corre sobre una copia de la base con la fixture de empresas y personas; superusuario con `set role`; todo se deshace).
-- Qué comprueba: (A) estructura y privilegios POR ROL (nexa_sys ejecuta las dos funciones y no toca la tabla; nexa_app solo lee la tabla y no ejecuta nada; anon, authenticated, service_role y PUBLIC, nada);
-- (B) el recorrido COMO nexa_sys (iniciar → doble inicio = la misma → cerrar anulada; iniciar → rechazada vuelve a certificado; otra empresa y autorización ajena rechazadas);
-- (C) nexa_app: puede LEER (y ve las filas) pero cualquier escritura o llamada se rechaza por privilegios. Cada rechazo se comprueba por su mensaje, no por «cualquier error».
\set ON_ERROR_STOP on
begin;
-- M-Z15: proveedor y ambiente son obligatorios por operación. Esta prueba siembra operaciones de Digifact a mano; dentro de ESTA transacción (se deshace al final) se declaran como del proveedor y ambiente de TEST. No cambia la base real.
do $$ begin if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'digifact_operaciones' and column_name = 'ambiente') then alter table public.digifact_operaciones alter column proveedor set default 'digifact', alter column ambiente set default 'test'; end if; end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); end $$;

-- ===== A) estructura y privilegios por rol =====
do $$ declare f text; o oid; r text;
begin
  assert to_regclass('public.digifact_anulaciones') is not null, 'existe la tabla';
  for f in select unnest(array['fel_sys_digifact_anulacion_iniciar', 'fel_sys_digifact_anulacion_cerrar']) loop
    select p.oid into o from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f; assert o is not null, f || ' existe';
    assert (select prosecdef and exists (select 1 from unnest(proconfig) c where c = 'search_path=""') from pg_proc where oid = o), f || ': SECURITY DEFINER con search_path vacío';
    assert has_function_privilege('nexa_sys', o, 'execute'), f || ': nexa_sys la ejecuta (la empresa llega verificada por nexa-sys)';
    assert not has_function_privilege('nexa_app', o, 'execute'), f || ': nexa_app NO la ejecuta (solo nexa-sys escribe anulaciones)';
    foreach r in array array['anon', 'authenticated', 'service_role'] loop assert not has_function_privilege(r, o, 'execute'), f || ': ' || r || ' no la ejecuta'; end loop;
    assert not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = o and a.grantee = 0), f || ': nada para PUBLIC';
  end loop;
  assert has_table_privilege('nexa_app', 'public.digifact_anulaciones', 'select'), 'nexa_app LEE la tabla';
  assert not (has_table_privilege('nexa_app', 'public.digifact_anulaciones', 'insert') or has_table_privilege('nexa_app', 'public.digifact_anulaciones', 'update') or has_table_privilege('nexa_app', 'public.digifact_anulaciones', 'delete')
              or has_table_privilege('nexa_app', 'public.digifact_anulaciones', 'truncate') or has_table_privilege('nexa_app', 'public.digifact_anulaciones', 'references') or has_table_privilege('nexa_app', 'public.digifact_anulaciones', 'trigger')), 'nexa_app NO escribe ni altera la tabla';
  assert not (has_table_privilege('nexa_sys', 'public.digifact_anulaciones', 'select') or has_table_privilege('nexa_sys', 'public.digifact_anulaciones', 'insert') or has_table_privilege('nexa_sys', 'public.digifact_anulaciones', 'update')), 'nexa_sys NO toca la tabla (solo por las funciones DEFINER)';
  foreach r in array array['anon', 'authenticated', 'service_role'] loop assert not has_table_privilege(r, 'public.digifact_anulaciones', 'select'), r || ': sin acceso a la tabla'; end loop;
  assert (select relrowsecurity from pg_class where oid = 'public.digifact_anulaciones'::regclass), 'RLS activada';
  assert (select array_agg(policyname::text order by policyname) from pg_policies where tablename = 'digifact_anulaciones') = array['nexa_app_leer'], 'una sola política: lectura de nexa_app';
  assert (select cmd from pg_policies where tablename = 'digifact_anulaciones' and policyname = 'nexa_app_leer') = 'SELECT', 'la política es solo de lectura';
end $$;

-- ===== datos: dos documentos certificados de la empresa A (y uno de B) con su operación certificada de Digifact (triggers desactivados solo para sembrar estados) =====
set local session_replication_role = replica;
create temp table t32 (d1 uuid, op1 uuid, d2 uuid, op2 uuid, db uuid, opb uuid);
grant select on t32 to nexa_sys, nexa_app;   -- los identificadores de la prueba los lee también el rol de la prueba
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; b uuid := '10000000-0000-0000-0000-00000000000b'; cli uuid; clib uuid; t t32; autor1 text := 'AAAAAAAA-0000-4000-8000-000000000001'; autor2 text := 'AAAAAAAA-0000-4000-8000-000000000002'; autorb text := 'BBBBBBBB-0000-4000-8000-000000000003';
begin
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (a, 'NIT', '8320001-1', 'Cliente P32 A') returning id into cli;
  insert into public.clientes (empresa_id, tipo_identificacion, numero_identificacion, nombre) values (b, 'NIT', '8320002-2', 'Cliente P32 B') returning id into clib;
  insert into t32 values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid());
  select * into t from t32;
  insert into public.documentos (id, empresa_id, numero_borrador, cliente_id, subtotal, base_imponible, total, estado_preparacion, estado_fiscal, serie, numero_fiscal, autorizacion_sat, certificacion_verificada_en, fecha_emision_prevista)
    values (t.d1, a, 9001, cli, 100, 100, 112, 'revisado', 'certificado', 'T32', '1', autor1, now(), date '2026-11-02'), (t.d2, a, 9002, cli, 100, 100, 112, 'revisado', 'certificado', 'T32', '2', autor2, now(), date '2026-11-02'),
           (t.db, b, 9001, clib, 100, 100, 112, 'revisado', 'certificado', 'T32', '3', autorb, now(), date '2026-11-02');
  insert into public.digifact_operaciones (id, empresa_id, documento_id, referencia, hash, huella_emisor, fecha_emision, establecimiento, total, estado, creada_ms, actualizada_ms, actor_id, intento_del_documento, resultado) values
    (t.op1, a, t.d1, gen_random_uuid(), 'hash-p32-0001', '0123456789abcdef', '2026-11-02T10:00:00', 1, '112', 'certificada', 1000, 1000, '00000000-0000-0000-0000-0000000000c3', 1, jsonb_build_object('autorizacion', autor1)),
    (t.op2, a, t.d2, gen_random_uuid(), 'hash-p32-0002', '0123456789abcdef', '2026-11-02T10:00:00', 1, '112', 'certificada', 1000, 1000, '00000000-0000-0000-0000-0000000000c3', 1, jsonb_build_object('autorizacion', autor2)),
    (t.opb, b, t.db, gen_random_uuid(), 'hash-p32-0003', '0123456789abcdef', '2026-11-02T10:00:00', 1, '112', 'certificada', 1000, 1000, '00000000-0000-0000-0000-0000000000c3', 1, jsonb_build_object('autorizacion', autorb));
end $$;
set local session_replication_role = origin;

-- ===== B) recorrido COMO nexa_sys (la empresa llega verificada por nexa-sys: es el primer parámetro) =====
set local role nexa_sys;
do $$ declare a uuid := '10000000-0000-0000-0000-00000000000a'; b uuid := '10000000-0000-0000-0000-00000000000b'; t t32; x jsonb; id1 uuid := gen_random_uuid(); id1b uuid := gen_random_uuid(); id2 uuid := gen_random_uuid(); ok boolean; est text;
  actor uuid := '00000000-0000-0000-0000-0000000000c3'; nit text := '83200011'; fecha text := '2026-11-02T10:00:00';
begin
  select * into t from t32;
  x := public.fel_sys_digifact_anulacion_iniciar(a, id1, t.d1, t.op1, 'AAAAAAAA-0000-4000-8000-000000000001', nit, fecha, 'Motivo de prueba 32', actor, 2000);
  assert (x ->> 'creada')::boolean and (x ->> 'id')::uuid = id1, 'iniciar crea la anulación: ' || x::text;
  x := public.fel_sys_digifact_anulacion_iniciar(a, id1b, t.d1, t.op1, 'AAAAAAAA-0000-4000-8000-000000000001', nit, fecha, 'Motivo de prueba 32', actor, 2001);
  assert not (x ->> 'creada')::boolean and (x ->> 'id')::uuid = id1, 'dos inicios del mismo documento = la MISMA anulación (doble clic): ' || x::text;
  -- lo que no debe poder: autorización que no es la de la operación certificada; documento de otra empresa; empresa distinta a la del documento
  perform pg_temp.espera(format($q$select public.fel_sys_digifact_anulacion_iniciar(%L, %L, %L, %L, 'CCCCCCCC-0000-4000-8000-000000000009', %L, %L, 'Motivo de prueba 32', %L, 2002)$q$, a, gen_random_uuid(), t.d2, t.op2, nit, fecha, actor), 'FEL_REGLA: el documento no tiene esa certificación');
  perform pg_temp.espera(format($q$select public.fel_sys_digifact_anulacion_iniciar(%L, %L, %L, %L, 'BBBBBBBB-0000-4000-8000-000000000003', %L, %L, 'Motivo de prueba 32', %L, 2002)$q$, a, gen_random_uuid(), t.db, t.opb, nit, fecha, actor), 'FEL_NO_ENCONTRADO');
  perform pg_temp.espera(format($q$select public.fel_sys_digifact_anulacion_iniciar(%L, %L, %L, %L, 'BBBBBBBB-0000-4000-8000-000000000003', %L, %L, 'Motivo de prueba 32', %L, 2002)$q$, b, gen_random_uuid(), t.d1, t.op1, nit, fecha, actor), 'FEL_NO_ENCONTRADO');
  -- cerrar: compare-and-set; una empresa ajena no la ve; un estado fuera de p_desde devuelve false sin cambiar nada
  perform pg_temp.espera(format($q$select public.fel_sys_digifact_anulacion_cerrar(%L, %L, array['anulando'], 'anulada', null, 3000, 1)$q$, b, id1), 'FEL_NO_ENCONTRADO');
  ok := public.fel_sys_digifact_anulacion_cerrar(a, id1, array['desconocida'], 'anulada', null, 3000, 1); assert ok is false, 'estado fuera de p_desde: false';
  ok := public.fel_sys_digifact_anulacion_cerrar(a, id1, array['anulando'], 'anulada', jsonb_build_object('codigo', '1'), 3000, 1); assert ok is true, 'anulando → anulada';
  ok := public.fel_sys_digifact_anulacion_cerrar(a, id1, array['anulando'], 'anulada', null, 3001, 1); assert ok is false, 'una anulación cerrada ya no cambia';
  -- segundo documento: rechazada ⇒ el documento vuelve a certificado
  x := public.fel_sys_digifact_anulacion_iniciar(a, id2, t.d2, t.op2, 'AAAAAAAA-0000-4000-8000-000000000002', nit, fecha, 'Motivo de prueba 32', actor, 2100); assert (x ->> 'creada')::boolean, 'segunda anulación';
  ok := public.fel_sys_digifact_anulacion_cerrar(a, id2, array['anulando'], 'rechazada', jsonb_build_object('mensaje', 'rechazada por el certificador'), 3100, 1); assert ok is true, 'anulando → rechazada';
end $$;
reset role;
do $$ declare t t32; begin select * into t from t32;
  assert (select estado_fiscal from public.documentos where id = t.d1) = 'anulado', 'anulada ⇒ documento ANULADO';
  assert (select estado_fiscal from public.documentos where id = t.d2) = 'certificado', 'rechazada ⇒ documento vuelve a CERTIFICADO';
  assert (select estado_fiscal from public.documentos where id = t.db) = 'certificado', 'el documento de otra empresa no se tocó';
  assert (select count(*) from public.digifact_anulaciones) = 2, 'dos anulaciones, ninguna de la empresa B';
  assert exists (select 1 from public.auditoria where accion = 'digifact_test.anulacion_anulada' and entidad_id = t.d1::text) and exists (select 1 from public.auditoria where accion = 'digifact_test.anulacion_registrada' and entidad_id = t.d1::text), 'auditoría de la anulación';
end $$;
-- nexa_sys no toca la tabla directamente (solo por las funciones)
set local role nexa_sys;
select pg_temp.espera($$select count(*) from public.digifact_anulaciones$$, 'permission denied');
select pg_temp.espera($$insert into public.digifact_anulaciones (id) values (gen_random_uuid())$$, 'permission denied');
reset role;

-- ===== C) nexa_app: LEE (ve las filas), no escribe, no ejecuta =====
set local role nexa_app;
do $$ begin assert (select count(*) from public.digifact_anulaciones) = 2, 'nexa_app lee la tabla de servicio (política de lectura)'; end $$;
select pg_temp.espera($$update public.digifact_anulaciones set intentos_conciliacion = 9$$, 'permission denied');
select pg_temp.espera($$delete from public.digifact_anulaciones$$, 'permission denied');
select pg_temp.espera($$insert into public.digifact_anulaciones (id) values (gen_random_uuid())$$, 'permission denied');
select pg_temp.espera($$select public.fel_sys_digifact_anulacion_iniciar('10000000-0000-0000-0000-00000000000a', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'AAAAAAAA-0000-4000-8000-000000000001', '8320001-1', '2026-11-02T10:00:00', 'Motivo', gen_random_uuid(), 1)$$, 'permission denied for function');
select pg_temp.espera($$select public.fel_sys_digifact_anulacion_cerrar('10000000-0000-0000-0000-00000000000a', gen_random_uuid(), array['anulando'], 'anulada', null, 1, 1)$$, 'permission denied for function');
reset role;
-- anon y authenticated: nada
set local role authenticated; select pg_temp.espera($$select count(*) from public.digifact_anulaciones$$, 'permission denied'); reset role;
set local role anon; select pg_temp.espera($$select count(*) from public.digifact_anulaciones$$, 'permission denied'); reset role;
select 'PRUEBAS DE LA MIGRACION 32 OK';
rollback;
