-- Prueba del catálogo de PRUEBA (fixture-catalogo-prueba.sql / retiro-catalogo-prueba.sql). Misma técnica que prueba-api-lecturas.sql (rol authenticated + claims, imitando a PostgREST). Requiere la fixture-sesion (empresas A y B, personas c3 de A y d1 de B).
\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create or replace function pg_temp.como(p_uid text, p_sesion text, p_aal text default 'aal1', p_emp text default null) returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', (json_build_object('sub', p_uid, 'role', 'authenticated', 'session_id', p_sesion, 'aal', p_aal) :: jsonb || case when p_emp is null then '{}'::jsonb else jsonb_build_object('app_metadata', jsonb_build_object('empresa_id', p_emp)) end)::text, true);
  perform set_config('role', 'authenticated', true); end $$;
create or replace function pg_temp.espera(p_sql text, p_patron text) returns void language plpgsql as $$
declare v_msg text := null;
begin begin execute p_sql; exception when others then v_msg := sqlerrm; end;
  if v_msg is null then raise exception 'ESPERABA ERROR /%/ pero no ocurrió, en: %', p_patron, p_sql; end if;
  if v_msg !~ p_patron then raise exception 'ERROR DISTINTO al esperado /%/: «%» en: %', p_patron, v_msg, p_sql; end if; end $$;
insert into auth.sessions (id, user_id, aal) values
  ('93000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c3', 'aal1'), ('93000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d1', 'aal1'),
  ('93000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1', 'aal1'), ('93000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000c2', 'aal1'), ('93000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'aal1');
-- 1) aplicar el catálogo: 20 conceptos en la empresa A, ninguno en otra empresa; EAN-13 válidos y únicos; idempotente
select pg_temp.root();
\i docs/multiempresa/propuesta/fixture-catalogo-prueba.sql
do $$ begin
  assert (select count(*) from public.conceptos where empresa_id = '10000000-0000-0000-0000-00000000000a' and descripcion like '[PRUEBA] %') = 20, '20 conceptos de prueba en la empresa A';
  assert (select count(*) from public.conceptos where empresa_id <> '10000000-0000-0000-0000-00000000000a' and (descripcion like '[PRUEBA] %' or codigo ~ '^200[0-9]{10}$')) = 0, 'ninguno en otra empresa';
  assert (select count(distinct codigo) from public.conceptos where empresa_id = '10000000-0000-0000-0000-00000000000a' and descripcion like '[PRUEBA] %') = 20, 'códigos de barras únicos';
  assert (select count(*) from public.conceptos where descripcion like '[PRUEBA] %' and codigo ~ '^200[0-9]{9}[0-9]$'
            and (10 - (select sum((substr(codigo, n, 1))::int * case when n % 2 = 1 then 1 else 3 end) from generate_series(1, 12) n) % 10) % 10 = (substr(codigo, 13, 1))::int) = 20, 'EAN-13 con dígito verificador correcto';
  assert (select count(distinct split_part(substr(descripcion, 11), ' · ', 1)) from public.conceptos where descripcion like '[PRUEBA] %') = 20, 'códigos internos únicos';
  assert (select count(*) from public.conceptos where descripcion like '[PRUEBA] %' and tipo = 'servicio') = 3 and (select count(*) from public.conceptos where descripcion like '[PRUEBA] %' and tipo = 'bien') = 17, '17 bienes y 3 servicios';
  assert (select count(distinct substring(descripcion from '\(([^)]+)\)$')) from public.conceptos where descripcion like '[PRUEBA] %') = 6, 'seis categorías';
  assert not exists (select 1 from public.conceptos where descripcion like '[PRUEBA] %' and (precio_unitario <= 0 or btrim(unidad_medida) = '' or not activo)), 'precio en quetzales > 0, unidad y activo';
end $$;
-- idempotente: repetir NO duplica; un concepto REAL con otro código en la empresa A no se toca; uno «ajeno» con el mismo código (sin la marca) no se pisa
\i docs/multiempresa/propuesta/fixture-catalogo-prueba.sql
do $$ begin assert (select count(*) from public.conceptos where empresa_id = '10000000-0000-0000-0000-00000000000a' and descripcion like '[PRUEBA] %') = 20, 'repetir no duplica'; end $$;
update public.conceptos set descripcion = 'Real del cliente', precio_unitario = 1 where empresa_id = '10000000-0000-0000-0000-00000000000a' and codigo = '2000007770010';
\i docs/multiempresa/propuesta/fixture-catalogo-prueba.sql
do $$ begin assert (select descripcion from public.conceptos where empresa_id = '10000000-0000-0000-0000-00000000000a' and codigo = '2000007770010') = 'Real del cliente', 'un concepto real con ese código NO se pisa'; end $$;
update public.conceptos set descripcion = '[PRUEBA] FER-001 · Martillo de uña 16 oz (Ferretería)', precio_unitario = 65.00 where empresa_id = '10000000-0000-0000-0000-00000000000a' and codigo = '2000007770010';
-- 2) la persona de A: el buscador (api.conceptos_pagina) los encuentra por texto, por código interno y por código de barras exacto (la consulta del lector), y el conjunto del lector devuelve UN concepto
select pg_temp.como('00000000-0000-0000-0000-0000000000c3', '93000000-0000-0000-0000-0000000000c3');
do $$ declare r jsonb; begin
  r := api.conceptos_pagina('{"q":"[PRUEBA]","tam":50}'::jsonb); assert (r ->> 'total')::int = 20, 'A ve los 20 por el marcador';
  r := api.conceptos_pagina('{"q":"martillo"}'::jsonb); assert (r ->> 'total')::int = 1 and (r -> 'items' -> 0 ->> 'codigo') = '2000007770010', 'por nombre';
  r := api.conceptos_pagina('{"q":"FER-001"}'::jsonb); assert (r ->> 'total')::int = 1, 'por código interno';
  r := api.conceptos_pagina('{"q":"Ferretería"}'::jsonb); assert (r ->> 'total')::int = 4, 'por categoría (4)';
  r := api.conceptos_pagina('{"q":"2000007770010","tam":50,"tipo":"todos","inactivos":0}'::jsonb); assert (r ->> 'total')::int = 1 and (r -> 'items' -> 0 ->> 'codigo') = '2000007770010' and (r -> 'items' -> 0 ->> 'precio_unitario') = '65.00', 'código de barras exacto: UN concepto (consulta del lector)';
  assert (select count(*) from jsonb_array_elements(r -> 'items') x where x ->> 'codigo' = '2000007770010') = 1, 'el lector resuelve exactamente uno';
  r := api.conceptos_pagina('{"q":"9999999999999"}'::jsonb); assert (r ->> 'total')::int = 0, 'un código inexistente no encuentra nada';
  assert (select count(*) from jsonb_array_elements(api.estado_catalogos() -> 'conceptos') x where x ->> 'descripcion' like '[PRUEBA] %') = 20, 'el selector del catálogo (estado_catalogos) los ofrece';
  r := api.conceptos_pagina('{"tipo":"servicio","q":"[PRUEBA]"}'::jsonb); assert (r ->> 'total')::int = 3, '3 servicios';
end $$;
-- 3) la persona de B no ve ninguno (RLS), ni por código de barras
select pg_temp.root(); select pg_temp.como('00000000-0000-0000-0000-0000000000d1', '93000000-0000-0000-0000-0000000000d1');
do $$ declare r jsonb; begin
  r := api.conceptos_pagina('{"q":"[PRUEBA]"}'::jsonb); assert (r ->> 'total')::int = 0, 'B no ve el catálogo de A';
  r := api.conceptos_pagina('{"q":"2000007770010"}'::jsonb); assert (r ->> 'total')::int = 0, 'B no resuelve los códigos de A';
  assert (select count(*) from jsonb_array_elements(api.estado_catalogos() -> 'conceptos') x where x ->> 'descripcion' like '[PRUEBA] %') = 0, 'ni en su catálogo';
end $$;
-- 4) retiro: borra SOLO los 20 de prueba (los usados por documentos se desactivan); un concepto real de la empresa A permanece; B intacta
select pg_temp.root();
insert into public.conceptos (empresa_id, codigo, descripcion, tipo, unidad_medida, precio_unitario) values ('10000000-0000-0000-0000-00000000000a', 'REAL-A', 'Concepto real de A', 'bien', 'UND', 3), ('10000000-0000-0000-0000-00000000000b', 'REAL-B', 'Concepto real de B', 'bien', 'UND', 3);
\i docs/multiempresa/propuesta/retiro-catalogo-prueba.sql
do $$ begin
  assert (select count(*) from public.conceptos where descripcion like '[PRUEBA] %') = 0, 'retirados los 20';
  assert (select count(*) from public.conceptos where codigo in ('REAL-A', 'REAL-B')) = 2, 'los conceptos reales no se tocan';
end $$;
select 'PRUEBAS DEL CATÁLOGO DE PRUEBA OK';
rollback;
