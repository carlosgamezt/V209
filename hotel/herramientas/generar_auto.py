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
if __name__ == "__main__":
    mal = 0
    for salida, sql in ((SALIDA, generar()), (SALIDA_H06, generar_h06())):
        if len(sys.argv) > 1 and sys.argv[1] == "--verificar":
            if not (salida.exists() and salida.read_text() == sql): print("NO coincide:", salida.name); mal = 1
        else: salida.write_text(sql); print("generado", salida.relative_to(R), len(sql))
    if len(sys.argv) > 1 and sys.argv[1] == "--verificar": print("coinciden con lo generado" if not mal else "NO coincide: vuelve a generar"); sys.exit(mal)
