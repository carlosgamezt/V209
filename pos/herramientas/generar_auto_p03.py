#!/usr/bin/env python3
"""Genera supabase/auto/pos_p03_p04.sql a partir de las migraciones PROBADAS de NEXA POS P03 (caja, devoluciones, clave del encargado, reporte, conteo)
y P04 (factura FEL de PRUEBAS en el cobro). Igual que pos_p00_p02: una transacción, tiempos de espera acotados, guarda de POS P00–P02 y CORE instalados,
la verificación de seguridad de CORE debe seguir en ok, el esquema public de NEXA no cambia, pos queda con RLS en todas sus tablas, sin permisos para anon,
y la ÚNICA función SECURITY DEFINER permitida es pos.autoriza_clave (comprueba la clave del encargado sin revelarla).
Uso: python3 pos/herramientas/generar_auto_p03.py            (escribe el archivo)
     python3 pos/herramientas/generar_auto_p03.py --verificar (comprueba que el archivo publicado es el generado)"""
import pathlib, sys
R = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(R / "core/herramientas"))
sys.dont_write_bytecode = True
import generar_auto as core
SALIDA = R / "supabase/auto/pos_p03_p04.sql"
def cuerpo(n):
    return "\n".join(l for l in (R / "pos/migraciones" / (n + ".sql")).read_text().split("\n") if l.strip().lower() not in ("begin;", "commit;")).strip()
def generar():
    s = f"""-- NEXA POS · P03–P04 (auditoría de POS aprobada por Carlos el 21-dic-2026): turnos y cierre de caja, devoluciones, clave del encargado, precio por mayor y descuento con tope,
-- reporte de ventas, conteo físico y factura FEL de PRUEBAS en el cobro. GENERADO por pos/herramientas/generar_auto_p03.py desde las migraciones probadas. NO EDITAR A MANO.
-- Solo toca el esquema «pos» (no public, hot, res, pis, her ni FEL). Una transacción; lock_timeout 5 s; si cualquier comprobación falla, todo se deshace.
-- Reversión: pos/migraciones/P_reversion.sql (renombra el esquema a pos_respaldo_AAAAMMDDHHMI, no borra nada).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('core.parametros') is null or to_regprocedure('core_rls.puede(uuid,text,text)') is null or to_regprocedure('core.permisos_de(uuid,uuid,text)') is null then raise exception 'Detenido: NEXA CORE no está instalado'; end if;
  if to_regclass('pos.ventas') is null or to_regprocedure('pos.vender(bigint,jsonb,jsonb,bigint,integer,text)') is null then raise exception 'Detenido: NEXA POS P00–P02 no está instalado'; end if;
end $g$;
-- ====== P03_caja_control ======
{cuerpo('P03_caja_control')}
-- ====== P04_fel_pruebas ======
{cuerpo('P04_fel_pruebas')}
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $rv$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pos' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de pos sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'pos' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de pos (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pos' and (p.prosecdef and p.proname <> 'autoriza_clave' or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de pos DEFINER (fuera de autoriza_clave) o ejecutables por anon', n; end if;
  if has_schema_privilege('anon', 'pos', 'usage') then raise exception 'DESHECHO: anon puede usar el esquema pos'; end if;
  if has_column_privilege('authenticated', 'pos.claves', 'hash', 'select') or has_column_privilege('authenticated', 'pos.claves', 'sal', 'select') then raise exception 'DESHECHO: la clave del encargado sería legible'; end if;
  if has_table_privilege('authenticated', 'pos.clave_intentos', 'select') or has_table_privilege('authenticated', 'pos.clave_intentos', 'insert') then raise exception 'DESHECHO: los intentos de clave serían accesibles'; end if;
  if (select proconfig from pg_proc where oid = 'pos.autoriza_clave(uuid,text)'::regprocedure) is distinct from array['search_path=""'] then raise exception 'DESHECHO: autoriza_clave sin search_path fijo'; end if;
end $rv$;
commit;
select jsonb_build_object('paso', 'pos_p03_p04',
  'tablas_pos', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pos' and c.relkind = 'r'),
  'funciones_pos', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pos'),
  'turnos', (select count(*) from pos.turnos), 'fel_habilitadas', (select count(*) from pos.fel_habilitadas),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as pos_p03_p04;
"""
    return s
if __name__ == "__main__":
    s = generar()
    if "--verificar" in sys.argv:
        ok = SALIDA.exists() and SALIDA.read_text() == s
        print("pos_p03_p04.sql", "OK" if ok else "DIFIERE"); sys.exit(0 if ok else 1)
    SALIDA.write_text(s); print("escrito", SALIDA.relative_to(R))
