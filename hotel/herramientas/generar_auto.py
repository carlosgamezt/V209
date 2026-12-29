#!/usr/bin/env python3
"""Genera supabase/auto/hotel_h00_h05.sql (y hotel_h06_importacion.sql) a partir de las migraciones PROBADAS de NEXA Hotel (hotel/migraciones/H00…H05).
Igual que los archivos incrementales de CORE: una transacción, tiempos de espera acotados, guarda de CORE instalado,
la verificación de seguridad de CORE debe seguir en ok, el esquema public de NEXA no cambia, y Hotel queda con RLS en
todas sus tablas y sin permisos para anon. Si cualquier comprobación falla, todo se deshace y no queda nada.
Uso: python3 hotel/herramientas/generar_auto.py            (escribe el archivo)
     python3 hotel/herramientas/generar_auto.py --verificar (comprueba que el archivo publicado es el generado)"""
import pathlib, sys
R = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(R / "core/herramientas"))
sys.dont_write_bytecode = True
import generar_auto as core  # reutiliza la huella de public y la verificación de CORE (misma consulta que «Consultar Supabase»)
MIG = ["H00_esquema_base", "H01_estructura_fisica", "H02_reservas", "H03_estadias", "H04_caja", "H05_tarifas_reportes"]
SALIDA = R / "supabase/auto/hotel_h00_h05.sql"
def cuerpo(n):
    return "\n".join(l for l in (R / "hotel/migraciones" / (n + ".sql")).read_text().split("\n") if l.strip().lower() not in ("begin;", "commit;")).strip()
def generar():
    s = f"""-- NEXA HOTEL · H00–H05 (esquema «hot»: habitaciones, estructura física, reservas, estadías, caja, tarifas y reportes). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Módulo LOCAL de NEXA CORE: no toca public (Planes de Acción) ni FEL; solo crea el esquema hot. Nadie ve datos hasta que el administrador maestro registre el manifiesto y active Hotel para una empresa.
-- Una transacción; lock_timeout 5 s; si cualquier comprobación falla (CORE ausente, verificación de CORE, cambio en public, tabla sin RLS, permiso de anon), todo se deshace.
-- Reversión: hotel/migraciones/H05_reversion.sql … H01_reversion.sql (respaldan antes de retirar). La Data API necesita además exponer el esquema «hot» (paso manual en el Dashboard).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('core.parametros') is null or to_regprocedure('core_rls.puede(uuid,text,text)') is null or to_regprocedure('core_rls.empresas_con(text,text)') is null then raise exception 'Detenido: NEXA CORE no está instalado'; end if;
end $g$;
"""
    for n in MIG:
        s += f"-- ====== {n} ======\n{cuerpo(n)}\n"
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r' and not c.relrowsecurity and c.relname not like 'respaldo\\_%';
  if n > 0 then raise exception 'DESHECHO: % tablas de hot sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname <> 'huespedes_nombres';
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if has_schema_privilege('anon', 'hot', 'usage') then raise exception 'DESHECHO: anon puede usar el esquema hot'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h00_h05',
  'tablas_hot', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r'),
  'funciones_hot', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot'),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h00_h05;
"""
    return s
SALIDA_H06 = R / "supabase/auto/hotel_h06_importacion.sql"
def generar_h06():
    s = f"""-- NEXA HOTEL · H06 (alta de un hotel completo por el creador desde la plantilla de Excel: hot.importar_hotel). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Agrega solo una función (SECURITY DEFINER justificada en H06: exige plataforma maestro con aal2, módulo Hotel vigente, solo inserta estructura y queda auditada). No toca tablas, políticas, public ni FEL.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H06_reversion.sql (los hoteles importados se conservan).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.politicas') is null or to_regclass('hot.tarifas') is null or to_regprocedure('core.exigir_plataforma(boolean)') is null then raise exception 'Detenido: falta Hotel H00–H05 o NEXA CORE'; end if;
end $g$;
-- ====== H06_importacion ======
{cuerpo('H06_importacion')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname not in ('huespedes_nombres', 'importar_hotel');
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if not has_function_privilege('authenticated', 'hot.importar_hotel(uuid,jsonb,boolean)', 'execute') then raise exception 'DESHECHO: authenticated no puede ejecutar hot.importar_hotel'; end if;
end $hv$;
-- ====== prueba con una persona REAL que no es creadora (se deshace siempre): la importación la rechaza ======
""" + core.COMO + """do $s$
declare u1 uuid; s1 uuid := gen_random_uuid(); e1 uuid;
begin
  select p.auth_id into u1 from public.pa_profiles p join core.perfiles c on c.user_id = p.auth_id and c.activo where not exists (select 1 from core.plataforma_admins a where a.user_id = p.auth_id and a.activo) order by p.auth_id limit 1;
  select empresa_id into e1 from core.empresa_modulos where modulo = 'hotel' limit 1;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', s1, u1, 'aal2');
    perform pg_temp.g_como(u1, s1);
    begin perform hot.importar_hotel(e1, '{}'::jsonb, false); execute 'reset role'; raise exception 'CORE_HUMO_MAL: una persona normal usó la importación';
    exception when others then execute 'reset role'; if sqlerrm like 'CORE_HUMO_MAL%' then raise; end if; if sqlerrm not like 'CORE_PLATAFORMA_REQUERIDA%' then raise exception 'CORE_HUMO_MAL: %', sqlerrm; end if; end;
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then raise exception 'DESHECHO: la prueba con sesión real falló: %', sqlerrm; end if;
  end;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'hotel_h06_importacion', 'funcion', to_regprocedure('hot.importar_hotel(uuid,jsonb,boolean)') is not null,
  'anon_ejecuta', has_function_privilege('anon', 'hot.importar_hotel(uuid,jsonb,boolean)', 'execute'),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h06_importacion;
"""
    return s
SALIDA_H07 = R / "supabase/auto/hotel_h07_creador_hoteles.sql"
def generar_h07():
    s = f"""-- NEXA HOTEL · H07 (solo el creador da de alta hoteles y módulos físicos). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Cambia solo las políticas de alta (insert) de hot.hoteles y hot.modulos y agrega hot.es_creador() (SECURITY DEFINER justificado: lee core.plataforma_admins y devuelve un booleano de la propia sesión). No toca datos, public ni FEL.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H07_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.hoteles') is null or to_regclass('hot.modulos') is null or to_regprocedure('core_rls.sesion_viva()') is null then raise exception 'Detenido: falta Hotel H01 o NEXA CORE'; end if;
end $g$;
-- ====== H07_creador_hoteles ======
{cuerpo('H07_creador_hoteles')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname not in ('huespedes_nombres', 'importar_hotel', 'es_creador');
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if (select count(*) from pg_policies where schemaname = 'hot' and policyname in ('hoteles_ins', 'modulos_ins') and with_check like '%es_creador()%') <> 2 then raise exception 'DESHECHO: las políticas de alta no quedaron solo para el creador'; end if;
end $hv$;
-- ====== prueba con una persona REAL que no es creadora (se deshace siempre): no es creadora y no puede dar de alta un hotel ======
""" + core.COMO + """do $s$
declare u1 uuid; s1 uuid := gen_random_uuid(); e1 uuid;
begin
  select c.user_id into u1 from core.perfiles c where c.activo and not exists (select 1 from core.plataforma_admins a where a.user_id = c.user_id and a.activo) order by c.user_id limit 1;
  select empresa_id into e1 from core.empresa_modulos where modulo = 'hotel' limit 1;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', s1, u1, 'aal1');
    perform pg_temp.g_como(u1, s1);
    if hot.es_creador() then execute 'reset role'; raise exception 'CORE_HUMO_MAL: una persona normal figura como creadora'; end if;
    if e1 is not null then
      begin insert into hot.hoteles (empresa_id, nombre) values (e1, 'H07 prueba'); execute 'reset role'; raise exception 'CORE_HUMO_MAL: una persona normal dio de alta un hotel';
      exception when others then execute 'reset role'; if sqlerrm like 'CORE_HUMO_MAL%' then raise; end if; if sqlstate <> '42501' then raise exception 'CORE_HUMO_MAL: %', sqlerrm; end if; end;
    end if;
    execute 'reset role';
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then raise exception 'DESHECHO: la prueba con sesión real falló: %', sqlerrm; end if;
  end;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'hotel_h07_creador_hoteles', 'funcion', to_regprocedure('hot.es_creador()') is not null,
  'anon_ejecuta', has_function_privilege('anon', 'hot.es_creador()', 'execute'),
  'politicas_creador', (select count(*) from pg_policies where schemaname = 'hot' and policyname in ('hoteles_ins', 'modulos_ins') and with_check like '%es_creador()%'),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h07_creador_hoteles;
"""
    return s
SALIDA_H09 = R / "supabase/auto/hotel_h09_fel_pruebas.sql"
def generar_h09():
    s = f"""-- NEXA HOTEL · H09 (factura FEL de PRUEBAS con Digifact TEST: almacén del motor de FEL y hot.fel_contexto). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Crea solo tablas hot.fel_* (RLS, authenticated solo lee; escribe la función hotel-fel) y una función SECURITY INVOKER. No toca datos existentes, public ni FEL. Solo ambiente test.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H09_reversion.sql (conserva el historial fiscal).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regprocedure('hot.cuenta(bigint)') is null or to_regprocedure('core_rls.puede(uuid,text,text)') is null then raise exception 'Detenido: falta Hotel H00–H05 o NEXA CORE'; end if;
end $g$;
-- ====== H09_fel_pruebas ======
{cuerpo('H09_fel_pruebas')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r' and not c.relrowsecurity and c.relname not like 'respaldo\\_%';
  if n > 0 then raise exception 'DESHECHO: % tablas de hot sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname not in ('huespedes_nombres', 'importar_hotel', 'es_creador');
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if has_table_privilege('authenticated', 'hot.fel_documentos', 'insert') or has_table_privilege('authenticated', 'hot.fel_operaciones', 'update') or has_table_privilege('authenticated', 'hot.fel_artefactos', 'select') then raise exception 'DESHECHO: authenticated puede escribir o leer archivos fiscales directamente'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h09_fel_pruebas',
  'tablas_fel', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relkind = 'r' and c.relname like 'fel\\_%'),
  'funcion', to_regprocedure('hot.fel_contexto(bigint)') is not null,
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h09_fel_pruebas;
"""
    return s
SALIDA_H08 = R / "supabase/auto/hotel_h08_cobro_checkin.sql"
def generar_h08():
    s = f"""-- NEXA HOTEL · H08 (cobro en el check-in: Efectivo, Tarjeta, Transferencia, Depósito bancario y pago mixto; boleta, fecha del pago y verificación). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Agrega columnas a hot.movimientos (los recibos existentes no cambian), amplía los métodos y agrega hot.registrar_cobro y hot.checkin_con_cobro (SECURITY INVOKER). No crea ni cambia políticas RLS; no toca public ni FEL.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H08_reversion.sql (respalda y conserva los datos).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'politicas_hot', (select md5(string_agg(tablename || ':' || policyname || ':' || cmd || ':' || coalesce(qual, '') || ':' || coalesce(with_check, ''), '|' order by tablename, policyname)) from pg_policies where schemaname = 'hot');
insert into _g select 'movimientos', (select count(*)::text || ':' || coalesce(sum(monto), 0)::text from hot.movimientos);
do $g$ begin
  if to_regclass('hot.movimientos') is null or to_regprocedure('hot.cuenta(bigint)') is null or to_regprocedure('hot.hacer_checkin(bigint,bigint)') is null then raise exception 'Detenido: falta Hotel H03/H04'; end if;
end $g$;
-- ====== H08_cobro_checkin ======
{cuerpo('H08_cobro_checkin')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'politicas_hot') is distinct from (select md5(string_agg(tablename || ':' || policyname || ':' || cmd || ':' || coalesce(qual, '') || ':' || coalesce(with_check, ''), '|' order by tablename, policyname)) from pg_policies where schemaname = 'hot') then raise exception 'DESHECHO: cambiaron políticas RLS de hot'; end if;
  if (select valor from _g where clave = 'movimientos') is distinct from (select count(*)::text || ':' || coalesce(sum(monto), 0)::text from hot.movimientos) then raise exception 'DESHECHO: cambiaron los recibos existentes'; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and (has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.prosecdef and p.proname not in ('huespedes_nombres', 'importar_hotel', 'es_creador');
  if n > 0 then raise exception 'DESHECHO: % funciones SECURITY DEFINER no previstas en hot', n; end if;
  if not has_function_privilege('authenticated', 'hot.checkin_con_cobro(bigint,bigint,jsonb,jsonb)', 'execute') or not has_function_privilege('authenticated', 'hot.registrar_cobro(bigint,jsonb,jsonb)', 'execute') then raise exception 'DESHECHO: authenticated no puede ejecutar las funciones de cobro'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h08_cobro_checkin', 'funciones', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and p.proname in ('registrar_cobro', 'checkin_con_cobro')),
  'columnas', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'movimientos' and column_name in ('boleta', 'fecha_pago', 'verificado', 'verificado_por', 'verificado_en', 'cobro_grupo')),
  'recibos', (select count(*) from hot.movimientos),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h08_cobro_checkin;
"""
    return s
SALIDA_H10 = R / "supabase/auto/hotel_h10_modulos_administrador.sql"
def generar_h10():
    s = f"""-- NEXA HOTEL · H10 (el propietario y el administrador del hotel dan de alta módulos de sus hoteles; hoteles siguen solo para el creador). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Cambia solo la política de alta (insert) de hot.modulos. No toca datos, public ni FEL. Decisión de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H10_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.modulos') is null or to_regprocedure('hot.es_creador()') is null then raise exception 'Detenido: falta Hotel H07'; end if;
end $g$;
-- ====== H10_modulos_administrador ======
{cuerpo('H10_modulos_administrador')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if (select count(*) from pg_policies where schemaname = 'hot' and policyname = 'hoteles_ins' and with_check like '%es_creador()%') <> 1 then raise exception 'DESHECHO: el alta de hoteles dejó de ser solo del creador'; end if;
  if (select count(*) from pg_policies where schemaname = 'hot' and policyname = 'modulos_ins' and with_check like '%habitaciones.gestionar%' and with_check not like '%es_creador()%') <> 1 then raise exception 'DESHECHO: la política de alta de módulos no quedó como se esperaba'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h10_modulos_administrador',
  'hoteles_solo_creador', (select count(*) from pg_policies where schemaname = 'hot' and policyname = 'hoteles_ins' and with_check like '%es_creador()%'),
  'modulos_administrador', (select count(*) from pg_policies where schemaname = 'hot' and policyname = 'modulos_ins' and with_check not like '%es_creador()%'),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h10_modulos_administrador;
"""
    return s
SALIDA_H11 = R / "supabase/auto/hotel_h11_habitaciones_del_rio.sql"
def generar_h11():
    s = f"""-- NEXA HOTEL · H11 (carga inicial de 12 habitaciones en «HOTEL 2» de la empresa «Hotel Del Río PR»: 8 Individual Q125 y 4 Doble Q250). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Solo datos de esa empresa (con respaldo previo en hot.respaldo_h11, se aplica una sola vez). No toca public, FEL ni otras empresas. Pedido de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H11_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.habitaciones') is null or to_regclass('hot.modulos') is null then raise exception 'Detenido: falta Hotel H01'; end if;
end $g$;
-- ====== H11_habitaciones_del_rio ======
{cuerpo('H11_habitaciones_del_rio')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare h bigint; begin
  select (fila->>'hotel_id')::bigint into h from hot.respaldo_h11 where tabla = 'marca' limit 1;
  if h is not null and (select count(*) from hot.habitaciones where hotel_id = h and activo) < 12 then raise exception 'DESHECHO: HOTEL 2 no quedó con sus 12 habitaciones'; end if;
  if (select count(*) from pg_trigger where tgname = 'habitaciones_proteger' and tgenabled = 'O') <> 1 then raise exception 'DESHECHO: el disparador de protección de habitaciones no quedó activo'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h11_habitaciones_del_rio',
  'habitaciones_hotel_2', (select jsonb_object_agg(t, n) from (select coalesce(x.tipo, '?') t, count(*) n from hot.habitaciones x where x.activo and x.hotel_id = (select (fila->>'hotel_id')::bigint from hot.respaldo_h11 where tabla = 'marca' limit 1) group by 1) z),
  'respaldo_filas', (select count(*) from hot.respaldo_h11),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h11_habitaciones_del_rio;
"""
    return s

def generar_h14():
    s = f"""-- NEXA HOTEL · H14 (el hotel de «Hotel Del Río» que cargó H11 sube un nivel: habitaciones de los niveles 1–3 a 2–4; códigos, tipos y reservas igual). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Solo datos de esa empresa (con respaldo previo en hot.respaldo_h14, se aplica una sola vez). No toca public, FEL ni otras empresas. Pedido de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H14_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.habitaciones') is null or to_regclass('hot.modulos') is null then raise exception 'Detenido: falta Hotel H01'; end if;
end $g$;
-- ====== H14_niveles_del_rio ======
{cuerpo('H14_niveles_del_rio')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare m bigint; begin
  select (fila->>'modulo_id')::bigint into m from hot.respaldo_h14 where tabla = 'marca' limit 1;
  if m is not null and (select min(nivel) from hot.habitaciones where modulo_id = m and activo) is distinct from 2 then raise exception 'DESHECHO: las habitaciones no quedaron desde el nivel 2'; end if;
  if (select count(*) from pg_trigger where tgname = 'habitaciones_proteger' and tgenabled = 'O') <> 1 then raise exception 'DESHECHO: el disparador de protección de habitaciones no quedó activo'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h14_niveles_del_rio',
  'niveles', (select jsonb_object_agg(nivel, n) from (select x.nivel, count(*) n from hot.habitaciones x where x.activo and x.modulo_id = (select (fila->>'modulo_id')::bigint from hot.respaldo_h14 where tabla = 'marca' limit 1) group by 1) z),
  'respaldo_filas', (select count(*) from hot.respaldo_h14),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h14_niveles_del_rio;
"""
    return s

def generar_h15():
    s = f"""-- NEXA HOTEL · H15 (precio con 1 persona por tipo de habitación: columna opcional + permiso de editarla). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; no cambia datos ni políticas. No toca public ni FEL. Pedido de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H15_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.habitaciones') is null or to_regclass('hot.modulos') is null then raise exception 'Detenido: falta Hotel H01'; end if;
end $g$;
-- ====== H15_precio_una_persona ======
{cuerpo('H15_precio_una_persona')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'tipos_habitacion' and column_name = 'precio_una_persona') then raise exception 'DESHECHO: falta la columna precio_una_persona'; end if;
  if not has_column_privilege('authenticated', 'hot.tipos_habitacion', 'precio_una_persona', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar precio_una_persona'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h15_precio_una_persona',
  'columna', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'tipos_habitacion' and column_name = 'precio_una_persona'),
  'con_precio', (select count(*) from hot.tipos_habitacion where precio_una_persona is not null),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h15_precio_una_persona;
"""
    return s
def generar_h19():
    s = f"""-- NEXA HOTEL · H19 (interruptor por hotel para pedir el DPI o pasaporte en el check-in, apagado por omisión: columna + permiso de editarla). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; no cambia datos ni políticas. No toca public ni FEL. Decisión de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H19_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.politicas') is null then raise exception 'Detenido: falta Hotel H05'; end if;
end $g$;
-- ====== H19_dpi_checkin ======
{cuerpo('H19_dpi_checkin')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'pedir_dpi_checkin') then raise exception 'DESHECHO: falta la columna pedir_dpi_checkin'; end if;
  if not has_column_privilege('authenticated', 'hot.politicas', 'pedir_dpi_checkin', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar pedir_dpi_checkin'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h19_dpi_checkin',
  'columna', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'pedir_dpi_checkin'),
  'hoteles_con_dpi', (select count(*) from hot.politicas where pedir_dpi_checkin),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h19_dpi_checkin;
"""
    return s
def generar_h16():
    s = f"""-- NEXA HOTEL · H16 (reservación de grupo: columnas opcionales grupo/ocupante/ocupante_doc, secuencia y función del código G-0001, permiso de editar el ocupante). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; no cambia datos ni políticas. No toca public ni FEL. Pedido de Carlos 2026-12-03 (prototipo aprobado).
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H16_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.habitaciones') is null or to_regclass('hot.modulos') is null then raise exception 'Detenido: falta Hotel H01'; end if;
end $g$;
-- ====== H16_reserva_grupo ======
{cuerpo('H16_reserva_grupo')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name in ('grupo', 'ocupante', 'ocupante_doc')) <> 3 then raise exception 'DESHECHO: faltan columnas de grupo'; end if;
  if not has_column_privilege('authenticated', 'hot.reservas', 'ocupante', 'UPDATE') or not has_column_privilege('authenticated', 'hot.reservas', 'ocupante_doc', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar el ocupante'; end if;
  if has_column_privilege('authenticated', 'hot.reservas', 'grupo', 'UPDATE') or has_column_privilege('authenticated', 'hot.reservas', 'huesped_id', 'UPDATE') then raise exception 'DESHECHO: permiso de más en reservas'; end if;
  if to_regprocedure('hot.nuevo_grupo()') is null or (select prosecdef from pg_proc where oid = to_regprocedure('hot.nuevo_grupo()')) then raise exception 'DESHECHO: hot.nuevo_grupo debe existir y ser SECURITY INVOKER'; end if;
  if has_function_privilege('anon', 'hot.nuevo_grupo()', 'EXECUTE') then raise exception 'DESHECHO: anon no debe ejecutar hot.nuevo_grupo'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h16_reserva_grupo',
  'columnas', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name in ('grupo', 'ocupante', 'ocupante_doc')),
  'funcion', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'hot' and p.proname = 'nuevo_grupo'),
  'reservas_en_grupo', (select count(*) from hot.reservas where grupo is not null),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h16_reserva_grupo;
"""
    return s
def generar_h18():
    s = f"""-- NEXA HOTEL · H18 (nombre registrado del NIT del huésped: columna opcional + permiso de editarla). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; no cambia datos ni políticas. No toca public ni FEL. Decisión de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H18_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.habitaciones') is null or to_regclass('hot.modulos') is null then raise exception 'Detenido: falta Hotel H01'; end if;
end $g$;
-- ====== H18_nit_nombre ======
{cuerpo('H18_nit_nombre')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'huespedes' and column_name = 'nit_nombre') then raise exception 'DESHECHO: falta la columna nit_nombre'; end if;
  if not has_column_privilege('authenticated', 'hot.huespedes', 'nit_nombre', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar nit_nombre'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h18_nit_nombre',
  'columna', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'huespedes' and column_name = 'nit_nombre'),
  'con_nombre', (select count(*) from hot.huespedes where nit_nombre is not null),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h18_nit_nombre;
"""
    return s
def generar_h16():
    s = f"""-- NEXA HOTEL · H16 (reservación de grupo: columnas opcionales grupo/ocupante/ocupante_doc, secuencia y función del código G-0001, permiso de editar el ocupante). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; no cambia datos ni políticas. No toca public ni FEL. Pedido de Carlos 2026-12-03 (prototipo aprobado).
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H16_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.habitaciones') is null or to_regclass('hot.modulos') is null then raise exception 'Detenido: falta Hotel H01'; end if;
end $g$;
-- ====== H16_reserva_grupo ======
{cuerpo('H16_reserva_grupo')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name in ('grupo', 'ocupante', 'ocupante_doc')) <> 3 then raise exception 'DESHECHO: faltan columnas de grupo'; end if;
  if not has_column_privilege('authenticated', 'hot.reservas', 'ocupante', 'UPDATE') or not has_column_privilege('authenticated', 'hot.reservas', 'ocupante_doc', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar el ocupante'; end if;
  if has_column_privilege('authenticated', 'hot.reservas', 'grupo', 'UPDATE') or has_column_privilege('authenticated', 'hot.reservas', 'huesped_id', 'UPDATE') then raise exception 'DESHECHO: permiso de más en reservas'; end if;
  if to_regprocedure('hot.nuevo_grupo()') is null or (select prosecdef from pg_proc where oid = to_regprocedure('hot.nuevo_grupo()')) then raise exception 'DESHECHO: hot.nuevo_grupo debe existir y ser SECURITY INVOKER'; end if;
  if has_function_privilege('anon', 'hot.nuevo_grupo()', 'EXECUTE') then raise exception 'DESHECHO: anon no debe ejecutar hot.nuevo_grupo'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h16_reserva_grupo',
  'columnas', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name in ('grupo', 'ocupante', 'ocupante_doc')),
  'funcion', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'hot' and p.proname = 'nuevo_grupo'),
  'reservas_en_grupo', (select count(*) from hot.reservas where grupo is not null),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h16_reserva_grupo;
"""
    return s
SALIDA_H12 = R / "supabase/auto/hotel_h12_hoteles_administrador.sql"
def generar_h12():
    s = f"""-- NEXA HOTEL · H12 (propietario/administrador dan de alta y renombran hoteles; quitar un hotel exige PIN fijo del creador o PIN de un solo uso que él genera). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Cambia la política de alta de hot.hoteles, agrega un disparador que impide desactivar hoteles sin PIN y las funciones/tablas del PIN (solo huellas). No toca datos, public ni FEL. Decisión de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H12_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.hoteles') is null or to_regprocedure('hot.es_creador()') is null then raise exception 'Detenido: falta Hotel H07'; end if;
end $g$;
-- ====== H12_hoteles_administrador ======
{cuerpo('H12_hoteles_administrador')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if (select count(*) from pg_policies where schemaname = 'hot' and policyname = 'hoteles_ins' and with_check like '%habitaciones.gestionar%' and with_check not like '%es_creador()%') <> 1 then raise exception 'DESHECHO: la política de alta de hoteles no quedó como se esperaba'; end if;
  if (select count(*) from pg_trigger where tgname = 'hoteles_proteger') <> 1 then raise exception 'DESHECHO: falta el disparador que protege quitar hoteles'; end if;
  if has_table_privilege('authenticated', 'hot.pines_quitar', 'select') or has_table_privilege('authenticated', 'hot.pin_creador', 'select') or has_table_privilege('anon', 'hot.pin_creador', 'select') then raise exception 'DESHECHO: las tablas de PIN quedaron legibles'; end if;
  if has_function_privilege('anon', 'hot.hotel_quitar(bigint,text)', 'execute') or has_function_privilege('authenticated', 'hot.pin_creador_ok(text)', 'execute') then raise exception 'DESHECHO: permisos de funciones del PIN demasiado amplios'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h12_hoteles_administrador',
  'hoteles_administrador', (select count(*) from pg_policies where schemaname = 'hot' and policyname = 'hoteles_ins' and with_check not like '%es_creador()%'),
  'funciones_pin', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'hot' and p.proname in ('hotel_quitar', 'pin_quitar_generar', 'pin_creador_fijar', 'pin_creador_estado', 'pin_creador_ok')),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h12_hoteles_administrador;
"""
    return s
SALIDA_H13 = R / "supabase/auto/hotel_h13_pin_creador_presencial.sql"
SALIDA_H14 = R / "supabase/auto/hotel_h14_niveles_del_rio.sql"
SALIDA_H15 = R / "supabase/auto/hotel_h15_precio_una_persona.sql"
SALIDA_H16 = R / "supabase/auto/hotel_h16_reserva_grupo.sql"
SALIDA_H18 = R / "supabase/auto/hotel_h18_nit_nombre.sql"
SALIDA_H19 = R / "supabase/auto/hotel_h19_dpi_checkin.sql"
def generar_h13():
    s = f"""-- NEXA HOTEL · H13 (el PIN fijo del creador también desbloquea «quitar hotel» escrito en la sesión del cliente). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Redefine hot.hotel_quitar y agrega hot.pin_creador_presencial (sin permiso para authenticated). No toca datos, tablas, políticas, public ni FEL. Decisión de Carlos 2026-12-03.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H13_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regprocedure('hot.pin_creador_ok(text)') is null or to_regclass('hot.pin_creador') is null then raise exception 'Detenido: falta Hotel H12'; end if;
end $g$;
-- ====== H13_pin_creador_presencial ======
{cuerpo('H13_pin_creador_presencial')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if has_function_privilege('authenticated', 'hot.pin_creador_presencial(text)', 'execute') or has_function_privilege('anon', 'hot.hotel_quitar(bigint,text)', 'execute') then raise exception 'DESHECHO: permisos de funciones del PIN demasiado amplios'; end if;
  if not has_function_privilege('authenticated', 'hot.hotel_quitar(bigint,text)', 'execute') then raise exception 'DESHECHO: authenticated no puede quitar hoteles con PIN'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h13_pin_creador_presencial',
  'pin_presencial', to_regprocedure('hot.pin_creador_presencial(text)') is not null,
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h13_pin_creador_presencial;
"""
    return s
SALIDA_H17 = R / "supabase/auto/hotel_h17_fel_contexto_hotel.sql"
def generar_h17():
    s = f"""-- NEXA HOTEL · H17 (contexto de facturación por hotel para buscar el nombre por NIT/DPI sin reserva; mismos permisos que hot.fel_contexto). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; solo agrega una función SECURITY INVOKER. No cambia datos ni políticas. No toca public ni FEL.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H17_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('hot.hoteles') is null or to_regprocedure('hot.fel_contexto(bigint)') is null then raise exception 'Detenido: falta Hotel H09'; end if;
end $g$;
-- ====== H17_fel_contexto_hotel ======
{cuerpo('H17_fel_contexto_hotel')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if to_regprocedure('hot.fel_contexto_hotel(bigint)') is null or (select prosecdef from pg_proc where oid = to_regprocedure('hot.fel_contexto_hotel(bigint)')) then raise exception 'DESHECHO: hot.fel_contexto_hotel debe existir y ser SECURITY INVOKER'; end if;
  if has_function_privilege('anon', 'hot.fel_contexto_hotel(bigint)', 'EXECUTE') or not has_function_privilege('authenticated', 'hot.fel_contexto_hotel(bigint)', 'EXECUTE') then raise exception 'DESHECHO: permisos de hot.fel_contexto_hotel'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h17_fel_contexto_hotel',
  'funcion', to_regprocedure('hot.fel_contexto_hotel(bigint)') is not null,
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h17_fel_contexto_hotel;
"""
    return s
SALIDA_H20 = R / "supabase/auto/hotel_h20_factura_por_pago.sql"
def generar_h20():
    s = f"""-- NEXA HOTEL · H20 (una factura por cada pago: varias facturas por reserva con parte y concepto; nit/nit_nombre/correo del huésped para quien cobra en caja). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; no cambia políticas RLS ni datos (las facturas existentes quedan como parte 1). No toca public ni FEL. Decisión de Carlos 2026-12-05.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H20_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'facturas', (select count(*)::text from hot.fel_documentos);
do $g$ begin
  if to_regclass('hot.fel_documentos') is null or to_regprocedure('hot.huespedes_nombres(bigint[])') is null then raise exception 'Detenido: falta Hotel H09'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'huespedes' and column_name = 'nit_nombre') then raise exception 'Detenido: falta Hotel H18'; end if;
end $g$;
-- ====== H20_factura_por_pago ======
{cuerpo('H20_factura_por_pago')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ begin
  if (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'fel_documentos' and column_name in ('parte', 'concepto')) <> 2 then raise exception 'DESHECHO: faltan parte o concepto'; end if;
  if to_regclass('hot.fel_documentos_reserva_parte_uq') is null then raise exception 'DESHECHO: falta el índice único por reserva y parte'; end if;
  if (select count(*)::text from hot.fel_documentos) is distinct from (select valor from _g where clave = 'facturas') or exists (select 1 from hot.fel_documentos where parte <> 1) then raise exception 'DESHECHO: cambiaron las facturas existentes'; end if;
  if has_table_privilege('authenticated', 'hot.fel_documentos', 'insert') or has_table_privilege('authenticated', 'hot.fel_documentos', 'update') then raise exception 'DESHECHO: authenticated no debe escribir documentos fiscales'; end if;
  if not (select prosecdef from pg_proc where oid = to_regprocedure('hot.huespedes_nombres(bigint[])')) or has_function_privilege('anon', 'hot.huespedes_nombres(bigint[])', 'EXECUTE') or not has_function_privilege('authenticated', 'hot.huespedes_nombres(bigint[])', 'EXECUTE') then raise exception 'DESHECHO: permisos de hot.huespedes_nombres'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h20_factura_por_pago',
  'columnas', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'fel_documentos' and column_name in ('parte', 'concepto')),
  'facturas', (select count(*) from hot.fel_documentos),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h20_factura_por_pago;
"""
    return s
SALIDA_H21 = R / "supabase/auto/hotel_h21_auditoria_operacion.sql"
def generar_h21():
    s = f"""-- NEXA HOTEL · H21 (auditoría de operación: canal de la reserva ampliado, hora estimada de llegada y cierre del día con resumen fijo). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; no cambia datos ni políticas existentes (solo crea las de la tabla nueva hot.cierres_dia). No toca public ni FEL. Pedido de Carlos 2026-12-08.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H21_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'reservas', (select count(*)::text from hot.reservas);
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regclass('hot.cajas') is null then raise exception 'Detenido: falta Hotel H04'; end if;
end $g$;
-- ====== H21_auditoria_operacion ======
{cuerpo('H21_auditoria_operacion')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'reservas') is distinct from (select count(*)::text from hot.reservas) then raise exception 'DESHECHO: cambió el número de reservas'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name = 'hora_llegada') then raise exception 'DESHECHO: falta hora_llegada'; end if;
  if not has_column_privilege('authenticated', 'hot.reservas', 'hora_llegada', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar hora_llegada'; end if;
  if not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relname = 'cierres_dia' and c.relrowsecurity) then raise exception 'DESHECHO: hot.cierres_dia sin RLS'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  if has_table_privilege('authenticated', 'hot.cierres_dia', 'UPDATE') or has_table_privilege('authenticated', 'hot.cierres_dia', 'DELETE') then raise exception 'DESHECHO: un cierre del día no debe poder cambiarse ni borrarse'; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h21_auditoria_operacion',
  'hora_llegada', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name = 'hora_llegada'),
  'cierres', (select count(*) from hot.cierres_dia),
  'reservas', (select count(*) from hot.reservas),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h21_auditoria_operacion;
"""
    return s
SALIDA_H22 = R / "supabase/auto/hotel_h22_demo_visitas.sql"
def generar_h22():
    s = f"""-- NEXA HOTEL · H22 (registro de uso del enlace de demostración de Hotel: pantallas vistas, acciones usadas y tiempo; solo lo ve el creador). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; tabla nueva con RLS y sin permisos para anon/authenticated; no cambia tablas, datos ni políticas existentes. No toca public ni FEL. Pedido de Carlos 2026-12-09.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H22_reversion.sql (conserva los datos).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'reservas', (select count(*)::text from hot.reservas);
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regclass('core.plataforma_admins') is null then raise exception 'Detenido: falta Hotel o CORE'; end if;
end $g$;
-- ====== H22_demo_visitas ======
{cuerpo('H22_demo_visitas')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'reservas') is distinct from (select count(*)::text from hot.reservas) then raise exception 'DESHECHO: cambió el número de reservas'; end if;
  if not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relname = 'demo_visitas' and c.relrowsecurity) then raise exception 'DESHECHO: hot.demo_visitas sin RLS'; end if;
  if has_table_privilege('anon', 'hot.demo_visitas', 'SELECT') or has_table_privilege('authenticated', 'hot.demo_visitas', 'SELECT') or has_table_privilege('authenticated', 'hot.demo_visitas', 'INSERT') then raise exception 'DESHECHO: hot.demo_visitas no debe ser accesible desde la Data API'; end if;
  if has_function_privilege('anon', 'hot.demo_registrar(uuid,text,text,integer,jsonb)', 'execute') or has_function_privilege('authenticated', 'hot.demo_registrar(uuid,text,text,integer,jsonb)', 'execute') then raise exception 'DESHECHO: demo_registrar no debe ser ejecutable desde la Data API'; end if;
  if has_function_privilege('anon', 'api.hotel_demo_visitas(integer)', 'execute') then raise exception 'DESHECHO: anon puede leer las visitas de la demo'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h22_demo_visitas',
  'visitas', (select count(*) from hot.demo_visitas),
  'reservas', (select count(*) from hot.reservas),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h22_demo_visitas;
"""
    return s
SALIDA_H23 = R / "supabase/auto/hotel_h23_factura_whatsapp.sql"
def generar_h23():
    s = f"""-- NEXA HOTEL · H23 (factura por WhatsApp desde la reservación: preferencia por reserva y registro de envíos). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; columna nueva con permiso de edición y tabla nueva con RLS (solo lectura para quien ya ve las facturas); no cambia datos ni políticas existentes. No toca public ni FEL. Pedido de Carlos 2026-12-14.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H23_reversion.sql (conserva los datos).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'reservas', (select count(*)::text from hot.reservas);
insert into _g select 'facturas', (select count(*)::text from hot.fel_documentos);
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regclass('hot.fel_documentos') is null then raise exception 'Detenido: falta Hotel H09'; end if;
end $g$;
-- ====== H23_factura_whatsapp ======
{cuerpo('H23_factura_whatsapp')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'reservas') is distinct from (select count(*)::text from hot.reservas) then raise exception 'DESHECHO: cambió el número de reservas'; end if;
  if (select valor from _g where clave = 'facturas') is distinct from (select count(*)::text from hot.fel_documentos) then raise exception 'DESHECHO: cambió el número de facturas'; end if;
  if not has_column_privilege('authenticated', 'hot.reservas', 'fac_whatsapp', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar fac_whatsapp'; end if;
  if not has_column_privilege('authenticated', 'hot.politicas', 'limpieza', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar limpieza'; end if;
  if not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'hot' and c.relname = 'fel_envios' and c.relrowsecurity) then raise exception 'DESHECHO: hot.fel_envios sin RLS'; end if;
  if has_table_privilege('authenticated', 'hot.fel_envios', 'INSERT') or has_table_privilege('authenticated', 'hot.fel_envios', 'UPDATE') or has_table_privilege('authenticated', 'hot.fel_envios', 'DELETE') then raise exception 'DESHECHO: hot.fel_envios solo lo escribe el servidor'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h23_factura_whatsapp',
  'fac_whatsapp', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'reservas' and column_name = 'fac_whatsapp'),
  'limpieza', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'limpieza'),
  'envios', (select count(*) from hot.fel_envios),
  'reservas', (select count(*) from hot.reservas),
  'facturas', (select count(*) from hot.fel_documentos),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h23_factura_whatsapp;
"""
    return s
SALIDA_H25 = R / "supabase/auto/hotel_h25_aviso_simultaneo.sql"
def generar_h25():
    s = f"""-- NEXA HOTEL · H25 (interruptor «Aviso de reservas simultáneas» por hotel). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; una columna nueva en hot.politicas con permiso de edición (misma RLS); no cambia datos ni políticas. No toca public ni FEL. Pedido de Carlos 2026-12-15.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H25_reversion.sql (conserva la columna).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'politicas', (select count(*)::text from hot.politicas);
do $g$ begin
  if to_regclass('hot.politicas') is null then raise exception 'Detenido: falta Hotel H05'; end if;
end $g$;
-- ====== H25_aviso_simultaneo ======
{cuerpo('H25_aviso_simultaneo')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'politicas') is distinct from (select count(*)::text from hot.politicas) then raise exception 'DESHECHO: cambió el número de políticas'; end if;
  if not has_column_privilege('authenticated', 'hot.politicas', 'aviso_simultaneo', 'UPDATE') then raise exception 'DESHECHO: falta el permiso de editar aviso_simultaneo'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h25_aviso_simultaneo',
  'aviso_simultaneo', (select count(*) from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'aviso_simultaneo'),
  'politicas', (select count(*) from hot.politicas),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h25_aviso_simultaneo;
"""
    return s
SALIDA_H24 = R / "supabase/auto/hotel_h24_auditoria_casos.sql"
def generar_h24():
    s = f"""-- NEXA HOTEL · H24 (auditoría por casos: fecha del hotel en su zona, llegada tardía sin cobrar noches perdidas, consumos con la fecha del hotel, no se cancela a quien está en casa). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; reemplaza 3 funciones (SECURITY INVOKER) y agrega hot.hoy; no cambia datos, tablas ni políticas. No toca public ni FEL. Pedido de Carlos 2026-12-15.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H24_reversion.sql (conserva los datos).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'reservas', (select count(*)::text from hot.reservas);
insert into _g select 'hospedaje', (select coalesce(sum(total_hospedaje), 0)::text from hot.reservas);
do $g$ begin
  if to_regclass('hot.reservas') is null or to_regclass('hot.politicas') is null or to_regclass('hot.consumos') is null or not exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'movimientos' and column_name = 'boleta') then raise exception 'Detenido: falta Hotel H05 o H08'; end if;
end $g$;
-- ====== H24_auditoria_casos ======
{cuerpo('H24_auditoria_casos')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'reservas') is distinct from (select count(*)::text from hot.reservas) then raise exception 'DESHECHO: cambió el número de reservas'; end if;
  if (select valor from _g where clave = 'hospedaje') is distinct from (select coalesce(sum(total_hospedaje), 0)::text from hot.reservas) then raise exception 'DESHECHO: cambió el total de hospedaje'; end if;
  if to_regprocedure('hot.hoy(bigint)') is null or not has_function_privilege('authenticated', 'hot.hoy(bigint)', 'execute') then raise exception 'DESHECHO: falta hot.hoy'; end if;
  if (select prosecdef from pg_proc where oid = 'hot.hoy(bigint)'::regprocedure) or (select prosecdef from pg_proc where oid = 'hot.hacer_checkin(bigint,bigint)'::regprocedure) then raise exception 'DESHECHO: hot.hoy y hot.hacer_checkin deben ser SECURITY INVOKER'; end if;
  if hot.hoy(-1) is distinct from (now() at time zone 'America/Guatemala')::date then raise exception 'DESHECHO: hot.hoy no da la fecha de Guatemala por omisión'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and has_function_privilege('anon', p.oid, 'execute');
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h24_auditoria_casos',
  'hoy_hotel', (select hot.hoy(-1)),
  'reservas', (select count(*) from hot.reservas),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h24_auditoria_casos;
"""
    return s
SALIDA_H26 = R / "supabase/auto/hotel_h26_factura_programada.sql"
def generar_h26():
    s = f"""-- NEXA HOTEL · H26 (factura programada: certificación sola a la hora de salida y WhatsApp al certificar, interruptor por hotel). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; columnas nuevas en hot.politicas, tabla hot.fel_programadas (RLS), funciones solo del servidor y tarea pg_cron que solo llama a la función si hay algo listo. No cambia datos ni políticas existentes. No toca public ni FEL. Pedido de Carlos 2026-12-15.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H26_reversion.sql (conserva los datos, apaga la tarea).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'reservas', (select count(*)::text from hot.reservas);
insert into _g select 'politicas', (select count(*)::text from hot.politicas);
do $g$ begin
  if to_regclass('hot.politicas') is null or to_regclass('hot.fel_envios') is null or to_regprocedure('hot.fel_contexto(bigint)') is null then raise exception 'Detenido: falta Hotel H05, H09 o H23'; end if;
end $g$;
-- ====== H26_factura_programada ======
{cuerpo('H26_factura_programada')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'reservas') is distinct from (select count(*)::text from hot.reservas) then raise exception 'DESHECHO: cambió el número de reservas'; end if;
  if (select valor from _g where clave = 'politicas') is distinct from (select count(*)::text from hot.politicas) then raise exception 'DESHECHO: cambió el número de políticas'; end if;
  if not (select relrowsecurity from pg_class where oid = 'hot.fel_programadas'::regclass) then raise exception 'DESHECHO: hot.fel_programadas sin RLS'; end if;
  if has_function_privilege('authenticated', 'hot.fel_programadas_listas()', 'execute') or has_function_privilege('authenticated', 'hot.fel_programada_contexto(bigint)', 'execute') then raise exception 'DESHECHO: funciones del servidor ejecutables por personas'; end if;
  if has_table_privilege('authenticated', 'hot.fel_programadas', 'DELETE') or has_column_privilege('authenticated', 'hot.fel_programadas', 'resultado', 'UPDATE') then raise exception 'DESHECHO: permisos de más en hot.fel_programadas'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and has_function_privilege('anon', p.oid, 'execute');
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h26_factura_programada',
  'programadas', (select count(*) from hot.fel_programadas),
  'hoteles_con_opcion', (select count(*) from hot.politicas where fac_programada),
  'tarea_cada_minuto', case when to_regclass('cron.job') is null then null else (xpath('/row/n/text()', query_to_xml($q$select count(*) as n from cron.job where jobname = 'hotel-fel-programada'$q$, false, true, '')))[1]::text end,
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h26_factura_programada;
"""
    return s
SALIDA_H27 = R / "supabase/auto/hotel_h27_factura_por_defecto.sql"
def generar_h27():
    s = f"""-- NEXA HOTEL · H27 (factura de PRUEBAS y WhatsApp en toda empresa con Hotel, también al crearla). GENERADO por hotel/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- Aditivo e idempotente; una tabla interna (RLS, sin acceso para personas) y la función que prepara la empresa. No cambia reservas, políticas ni facturas. No toca public ni FEL. Pedido de Carlos 2026-12-29.
-- Una transacción; si cualquier comprobación falla, todo se deshace. Reversión: hotel/migraciones/H27_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
insert into _g select 'reservas', (select count(*)::text from hot.reservas);
insert into _g select 'documentos', (select count(*)::text from hot.fel_documentos);
do $g$ begin
  if to_regclass('hot.config') is null or to_regclass('hot.fel_documentos') is null then raise exception 'Detenido: falta Hotel H00 o H09'; end if;
end $g$;
-- ====== H27_factura_por_defecto ======
{cuerpo('H27_factura_por_defecto')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $hv$ declare n int; begin
  if (select valor from _g where clave = 'reservas') is distinct from (select count(*)::text from hot.reservas) then raise exception 'DESHECHO: cambió el número de reservas'; end if;
  if (select valor from _g where clave = 'documentos') is distinct from (select count(*)::text from hot.fel_documentos) then raise exception 'DESHECHO: cambió el número de facturas'; end if;
  if not (select relrowsecurity from pg_class where oid = 'hot.fel_habilitadas'::regclass) or has_table_privilege('authenticated', 'hot.fel_habilitadas', 'SELECT') then raise exception 'DESHECHO: hot.fel_habilitadas accesible para personas'; end if;
  if has_function_privilege('authenticated', 'hot.provisionar_empresa(uuid)', 'execute') then raise exception 'DESHECHO: provisionar_empresa ejecutable por personas'; end if;
  if exists (select 1 from core.empresa_modulos m where m.modulo = 'hotel' and m.estado = 'activo' and not exists (select 1 from hot.fel_habilitadas h where h.empresa_id = m.empresa_id)) then raise exception 'DESHECHO: quedó una empresa con Hotel sin factura'; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'hot' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de hot (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'hot' and has_function_privilege('anon', p.oid, 'execute');
  if n > 0 then raise exception 'DESHECHO: % funciones de hot ejecutables por anon', n; end if;
end $hv$;
commit;
select jsonb_build_object('paso', 'hotel_h27_factura_por_defecto',
  'empresas_con_factura_pruebas', (select count(*) from hot.fel_habilitadas),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as hotel_h27_factura_por_defecto;
"""
    return s
if __name__ == "__main__":
    mal = 0
    for salida, sql in ((SALIDA, generar()), (SALIDA_H06, generar_h06()), (SALIDA_H07, generar_h07()), (SALIDA_H09, generar_h09()), (SALIDA_H08, generar_h08()), (SALIDA_H10, generar_h10()), (SALIDA_H11, generar_h11()), (SALIDA_H12, generar_h12()), (SALIDA_H13, generar_h13()), (SALIDA_H14, generar_h14()), (SALIDA_H15, generar_h15()), (SALIDA_H16, generar_h16()), (SALIDA_H17, generar_h17()), (SALIDA_H18, generar_h18()), (SALIDA_H19, generar_h19()), (SALIDA_H20, generar_h20()), (SALIDA_H21, generar_h21()), (SALIDA_H22, generar_h22()), (SALIDA_H23, generar_h23()), (SALIDA_H24, generar_h24()), (SALIDA_H25, generar_h25()), (SALIDA_H26, generar_h26()), (SALIDA_H27, generar_h27())):
        if len(sys.argv) > 1 and sys.argv[1] == "--verificar":
            if not (salida.exists() and salida.read_text() == sql): print("NO coincide:", salida.name); mal = 1
        else: salida.write_text(sql); print("generado", salida.relative_to(R), len(sql))
    if len(sys.argv) > 1 and sys.argv[1] == "--verificar": print("coinciden con lo generado" if not mal else "NO coincide: vuelve a generar"); sys.exit(mal)
