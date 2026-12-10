#!/usr/bin/env python3
"""Genera supabase/auto/pisos_pi00_base.sql a partir de la migración PROBADA de NEXA Pisos (pisos/migraciones/PI00_base.sql).
Igual que Hotel: una transacción, tiempos de espera acotados, guarda de CORE instalado, la verificación de seguridad de CORE debe seguir en ok,
el esquema public de NEXA no cambia, pis queda con RLS en todas sus tablas, sin permisos para anon y sin funciones SECURITY DEFINER.
Además registra el manifiesto del módulo en el catálogo de CORE SOLO si aún no existe (no lo activa para ninguna empresa).
Uso: python3 pisos/herramientas/generar_auto.py            (escribe el archivo)
     python3 pisos/herramientas/generar_auto.py --verificar (comprueba que el archivo publicado es el generado)"""
import json, pathlib, sys
R = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(R / "core/herramientas"))
sys.dont_write_bytecode = True
import generar_auto as core
SALIDA = R / "supabase/auto/pisos_pi00_base.sql"
def cuerpo(n):
    return "\n".join(l for l in (R / "pisos/migraciones" / (n + ".sql")).read_text().split("\n") if l.strip().lower() not in ("begin;", "commit;")).strip()
def generar():
    man = json.dumps(json.loads((R / "pisos/manifiesto.json").read_text()), ensure_ascii=False, separators=(",", ":"))
    assert "$m$" not in man
    s = f"""-- NEXA PISOS · PI00 (esquema «pis»: sucursales y bodegas, catálogo, existencias por lote, ventas, traslados, cierres y resumen). GENERADO por pisos/herramientas/generar_auto.py desde la migración probada. NO EDITAR A MANO.
-- Módulo LOCAL de NEXA CORE: no toca public (Planes de Acción), hot (Hotel), pos (NEXA POS), res (Restaurantes) ni FEL. Registra el módulo «pisos» en el catálogo de CORE si no existe; nadie ve datos hasta que el administrador maestro lo active para una empresa y asigne roles.
-- Una transacción; lock_timeout 5 s; si cualquier comprobación falla (CORE ausente, verificación de CORE, cambio en public, tabla sin RLS, permiso de anon, función DEFINER), todo se deshace.
-- Reversión: pisos/migraciones/PI00_reversion.sql (mueve los datos a pis_respaldo_pi00, no borra nada). La Data API necesita además exponer el esquema «pis» (paso manual en el Dashboard).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {core.HUELLA};
do $g$ begin
  if to_regclass('core.parametros') is null or to_regprocedure('core_rls.puede(uuid,text,text)') is null or to_regprocedure('core_rls.empresas_con(text,text)') is null or to_regprocedure('core.registrar_manifiesto(jsonb)') is null then raise exception 'Detenido: NEXA CORE no está instalado'; end if;
end $g$;
-- ====== PI00_base ======
{cuerpo('PI00_base')}
-- ====== catálogo de CORE (solo si el módulo aún no está registrado) ======
do $m$ begin
  if not exists (select 1 from core.modulos where codigo = 'pisos') then perform core.registrar_manifiesto($j${man}$j$::jsonb); end if;
end $m$;
"""
    s += core.verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
do $rv$ declare n int; begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pis' and c.relkind = 'r' and not c.relrowsecurity;
  if n > 0 then raise exception 'DESHECHO: % tablas de pis sin RLS', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace, lateral aclexplode(c.relacl) a where s.nspname = 'pis' and a.grantee in (0::oid, 'anon'::regrole::oid);
  if n > 0 then raise exception 'DESHECHO: anon o público con permisos en tablas de pis (%)', n; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pis' and (p.prosecdef or has_function_privilege('anon', p.oid, 'execute'));
  if n > 0 then raise exception 'DESHECHO: % funciones de pis DEFINER o ejecutables por anon', n; end if;
  if has_schema_privilege('anon', 'pis', 'usage') then raise exception 'DESHECHO: anon puede usar el esquema pis'; end if;
  if not exists (select 1 from core.modulos where codigo = 'pisos' and esquema = 'pis') then raise exception 'DESHECHO: el módulo pisos no quedó en el catálogo'; end if;
end $rv$;
commit;
select jsonb_build_object('paso', 'pisos_pi00_base',
  'tablas_pis', (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'pis' and c.relkind = 'r'),
  'funciones_pis', (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'pis'),
  'roles_pisos', (select count(*) from core.roles where modulo = 'pisos' and empresa_id is null),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + core.CONSULTA + """) z)) as pisos_pi00_base;
"""
    return s
if __name__ == "__main__":
    s = generar()
    if "--verificar" in sys.argv:
        ok = SALIDA.exists() and SALIDA.read_text() == s
        print("pisos_pi00_base.sql", "OK" if ok else "DIFIERE"); sys.exit(0 if ok else 1)
    SALIDA.write_text(s); print("escrito", SALIDA.relative_to(R))
