#!/usr/bin/env python3
"""Genera supabase/auto/core_fase0.sql (instalación de la fase 0 de NEXA CORE) a partir de las migraciones PROBADAS C00…C11.
Una sola transacción con: guardas, tiempos de espera acotados, migraciones sin cambios (salvo quitar begin/commit y diferir el disparador de auth.users al final),
registro del módulo «operaciones» en el CATÁLOGO (sin activarlo para ninguna empresa), verificación de seguridad, prueba funcional con las personas REALES en una subtransacción que SIEMPRE se deshace,
y comprobación de que el esquema public de NEXA no cambió. Si algo falla, no queda nada instalado."""
import json, pathlib, re, sys
R = pathlib.Path(__file__).resolve().parents[2]
MIGS = "C00_roles C01_base_empresas_identidad C02_catalogos_roles_permisos C03_planes_suscripciones_modulos C04_eventos_aprovisionamiento_auditoria C05_funciones_internas C06_api C07_semillas C08_acceso_local_rls C09_pase_de_modulo C10_integracion_operaciones C11_privilegios".split()
HUELLA = (R / "supabase/consultas/core_verificar_fase0.sql").read_text()
def huella_expr():
    m = re.search(r"'huella_estructura_public', (\(select md5.*?\) q\)),\n  'estado_de_datos_de_core'", HUELLA, re.S)
    return m.group(1)
def limpiar(nombre):
    t = (R / "core/supabase/migraciones" / (nombre + ".sql")).read_text().split("\n")
    out = []
    for l in t:
        if l.strip().lower() in ("begin;", "commit;"): continue
        out.append(l)
    return out
def diferir_c05(lineas):
    quitar = ("drop trigger if exists core_perfil_nuevo on auth.users;", "create trigger core_perfil_nuevo after insert on auth.users", "-- Personas que YA existían en Auth", "insert into core.perfiles (user_id, nombre) select u.id, coalesce(u.raw_user_meta_data")
    out, hallados = [], 0
    for l in lineas:
        if l.startswith(quitar): hallados += 1; continue
        out.append(l)
    assert hallados == 4, "C05 cambió: revisar el diferido del disparador (%d)" % hallados
    return out

ENCABEZADO = """-- NEXA CORE · FASE 0 (infraestructura inicial). GENERADO por core/herramientas/generar_fase0.py desde las migraciones probadas C00…C11 (commit del candidato en el informe). NO EDITAR A MANO.
-- Qué hace: crea los esquemas core / api / core_sys / core_rls con sus tablas, funciones y privilegios mínimos, y registra el módulo «operaciones» SOLO en el catálogo.
-- Qué NO hace: no toca ninguna tabla, política, función ni dato de NEXA (public); no activa módulos ni crea empresas ni administradores; no expone nada por la Data API; no usa Edge Functions.
-- Seguridad de la ejecución: una transacción; lock_timeout 5 s (no bloquea el inicio de sesión de NEXA si no obtiene el bloqueo: falla y se reintenta); el disparador sobre auth.users se crea al FINAL y nunca puede impedir un registro (captura sus errores).
-- Si cualquier comprobación falla, todo se deshace. Reversión completa (solo desarrollo/ensayo): core/supabase/migraciones/reversion.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _core_f0 (clave text primary key, valor text) on commit drop;
insert into _core_f0 values ('nuevo', (not exists (select 1 from pg_namespace where nspname = 'core'))::text);
insert into _core_f0 select 'huella_public', {HUELLA};
do $g$ begin
  if to_regclass('public.pa_profiles') is null or to_regclass('public.pa_docs') is null then raise exception 'CORE fase 0 detenida: no existe NEXA (public.pa_profiles / public.pa_docs)'; end if;
  if to_regclass('core.parametros') is null and exists (select 1 from pg_namespace where nspname in ('core', 'api', 'core_sys', 'core_rls') and (exists (select 1 from pg_class c where c.relnamespace = pg_namespace.oid) or exists (select 1 from pg_proc p where p.pronamespace = pg_namespace.oid))) then
    raise exception 'CORE fase 0 detenida: ya existe un esquema core/api/core_sys/core_rls con objetos que no son de CORE'; end if;
end $g$;
"""

BACKFILL = """-- Perfiles de CORE de las personas que ya existían en Auth (antes de la prueba funcional; se repite tras crear el disparador para cerrar cualquier alta intermedia).
insert into core.perfiles (user_id, nombre) select u.id, coalesce(u.raw_user_meta_data ->> 'nombre', split_part(u.email, '@', 1)) from auth.users u on conflict (user_id) do nothing;
"""

TRIGGER = """-- Disparador de perfiles (al final para retener el bloqueo de auth.users el menor tiempo; ShareRowExclusive: no bloquea lecturas) y alta de perfiles de las personas que ya existían.
do $t$ begin
  if not exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and tgname = 'core_perfil_nuevo' and not tgisinternal) then
    create trigger core_perfil_nuevo after insert on auth.users for each row execute function core.perfil_nuevo();
  end if;
end $t$;
insert into core.perfiles (user_id, nombre) select u.id, coalesce(u.raw_user_meta_data ->> 'nombre', split_part(u.email, '@', 1)) from auth.users u on conflict (user_id) do nothing;
"""

HUMO = r"""-- Prueba funcional con las personas REALES en una subtransacción que SIEMPRE se deshace (sesiones y empresas de prueba desaparecen; no se envía nada fuera de la base).
create function pg_temp.f0_como(p_user uuid, p_ses uuid, p_aal text, p_rol text, p_modulo text default null) returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_ses, 'aal', p_aal, 'role', p_rol, 'modulo', p_modulo)::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  execute format('set local role %I', p_rol);
end $f$;
do $s$
declare u1 uuid; u2 uuid; u3 uuid; m2 text; m3 text; s1 uuid := gen_random_uuid(); s1b uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  e1 uuid; e2 uuid; i2 uuid; i3 uuid; r jsonb; n int := 0; fallos text[] := '{}';
begin
  select auth_id into u1 from public.pa_profiles order by auth_id limit 1;
  select auth_id into u2 from public.pa_profiles order by auth_id limit 1 offset 1;
  select auth_id into u3 from public.pa_profiles order by auth_id limit 1 offset 2;
  select lower(email) into m2 from auth.users where id = u2; select lower(email) into m3 from auth.users where id = u3;
  if u3 is null or m2 is null or m3 is null then raise exception 'CORE fase 0 detenida: faltan personas para la prueba funcional'; end if;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L), (%L, %L, %L), (%L, %L, %L), (%L, %L, %L)', s1, u1, 'aal2', s1b, u1, 'aal1', s2, u2, 'aal1', s3, u3, 'aal1');
    insert into core.plataforma_admins (user_id, nivel) values (u1, 'maestro') on conflict (user_id) do update set nivel = 'maestro', activo = true;
    -- 1. identidad real: administrador de plataforma sin aal2 es rechazado; con aal2 crea empresas
    perform pg_temp.f0_como(u1, s1b, 'aal1', 'authenticated');
    begin perform api.pla_empresa_crear('PRUEBA-F0-1', null, null, m2); fallos := array_append(fallos, 'plataforma sin aal2 pudo crear una empresa'); exception when others then if sqlerrm like 'CORE_MFA_REQUERIDA%' then n := n + 1; else fallos := array_append(fallos, ('plataforma sin aal2: error distinto: ' || sqlerrm)); end if; end;
    perform pg_temp.f0_como(u1, s1, 'aal2', 'authenticated');
    e1 := api.pla_empresa_crear('PRUEBA-F0-1', null, null, m2); e2 := api.pla_empresa_crear('PRUEBA-F0-2', null, null, m3); n := n + 1;
    execute 'reset role'; select id into i2 from core.invitaciones where empresa_id = e1 and email = m2; select id into i3 from core.invitaciones where empresa_id = e2 and email = m3;
    perform pg_temp.f0_como(u2, s2, 'aal1', 'authenticated'); perform api.invitacion_aceptar(i2);
    perform pg_temp.f0_como(u3, s3, 'aal1', 'authenticated'); perform api.invitacion_aceptar(i3); n := n + 1;
    -- 2. aislamiento multiempresa y permisos reales
    perform pg_temp.f0_como(u2, s2, 'aal1', 'authenticated');
    r := api.mi_contexto();
    if jsonb_array_length(r -> 'empresas') = 1 and (r -> 'empresas' -> 0 -> 'roles') ? 'core.propietario' and (r ->> 'plataforma')::boolean = false then n := n + 1; else fallos := array_append(fallos, 'mi_contexto no refleja una sola empresa propia'); end if;
    if (api.verificar_acceso(e1, 'core', 'miembros.gestionar') ->> 'permitido')::boolean then n := n + 1; else fallos := array_append(fallos, 'el propietario no tiene miembros.gestionar'); end if;
    if not (api.verificar_acceso(e2, 'core', 'empresa.ver') ->> 'permitido')::boolean and api.permisos(e2, 'core') = '{}'::text[] then n := n + 1; else fallos := array_append(fallos, 'una persona ve permisos en una empresa ajena'); end if;
    begin perform api.invitacion_crear(e2, 'x@ejemplo.com', '[]'::jsonb); fallos := array_append(fallos, 'una persona invitó a una empresa ajena'); exception when others then if sqlerrm like 'CORE_SIN_PERMISO%' or sqlerrm like 'CORE_SIN_ACCESO%' then n := n + 1; else fallos := array_append(fallos, ('invitar a empresa ajena: error distinto: ' || sqlerrm)); end if; end;
    begin perform api.pla_empresas_listar(); fallos := array_append(fallos, 'una persona normal usó la plataforma'); exception when others then if sqlerrm like 'CORE_PLATAFORMA_REQUERIDA%' then n := n + 1; else fallos := array_append(fallos, ('plataforma: error distinto: ' || sqlerrm)); end if; end;
    -- 3. superficie: authenticated no toca tablas ni funciones internas
    begin perform count(*) from core.empresas; fallos := array_append(fallos, 'authenticated leyó una tabla interna'); exception when insufficient_privilege then n := n + 1; end;
    begin perform core.ctx(); fallos := array_append(fallos, 'authenticated ejecutó una función interna'); exception when insufficient_privilege then n := n + 1; end;
    begin perform core_sys.aprov_tomar('core'); fallos := array_append(fallos, 'authenticated ejecutó core_sys'); exception when insufficient_privilege then n := n + 1; end;
    -- 4. anónimo y módulos
    perform pg_temp.f0_como(null, null, 'aal1', 'anon');
    begin perform api.mi_contexto(); fallos := array_append(fallos, 'anon ejecutó api'); exception when insufficient_privilege then n := n + 1; end;
    begin perform core_rls.empresas_con('core', 'empresa.ver'); fallos := array_append(fallos, 'anon ejecutó core_rls'); exception when insufficient_privilege then n := n + 1; end;
    perform pg_temp.f0_como(null, null, 'aal1', 'core_worker', 'operaciones');
    r := core_sys.verificar_acceso('operaciones', e1, u2, 'vista.dash');
    if not (r ->> 'permitido')::boolean and r ->> 'motivo' = 'modulo_no_vigente' then n := n + 1; else fallos := array_append(fallos, 'un módulo no activado para la empresa obtuvo acceso: ' || r::text); end if;
    begin perform api.mi_contexto(); fallos := array_append(fallos, 'un módulo ejecutó la API de personas'); exception when insufficient_privilege then n := n + 1; end;
    perform pg_temp.f0_como(null, null, 'aal1', 'core_worker', 'otro_modulo');
    begin perform core_sys.verificar_acceso('operaciones', e1, u2, 'vista.dash'); fallos := array_append(fallos, 'un módulo se hizo pasar por otro'); exception when others then if sqlerrm like 'CORE_MODULO_NO_AUTENTICADO%' then n := n + 1; else fallos := array_append(fallos, ('suplantación de módulo: error distinto: ' || sqlerrm)); end if; end;
    -- 5. revocación inmediata de sesión y JWT sin sesión
    execute 'reset role'; delete from auth.sessions where id = s2;
    perform pg_temp.f0_como(u2, s2, 'aal1', 'authenticated');
    begin perform api.mi_contexto(); fallos := array_append(fallos, 'una sesión revocada siguió activa'); exception when others then if sqlerrm like 'CORE_SESION_NO_VIVA%' then n := n + 1; else fallos := array_append(fallos, ('sesión revocada: error distinto: ' || sqlerrm)); end if; end;
    perform pg_temp.f0_como(u3, null, 'aal1', 'authenticated');
    begin perform api.mi_contexto(); fallos := array_append(fallos, 'un JWT sin sesión fue aceptado'); exception when others then if sqlerrm like 'CORE_SESION_NO_VIVA%' or sqlerrm like 'CORE_NO_AUTENTICADO%' then n := n + 1; else fallos := array_append(fallos, ('JWT sin sesión: error distinto: ' || sqlerrm)); end if; end;
    execute 'reset role';
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then fallos := array_append(fallos, ('error inesperado en la prueba funcional: ' || sqlerrm)); end if;
  end;
  if cardinality(fallos) > 0 then raise exception 'CORE fase 0 DESHECHA: la prueba funcional falló: %', array_to_string(fallos, '; '); end if;
  if n < 18 then raise exception 'CORE fase 0 DESHECHA: la prueba funcional solo comprobó % casos (se esperaban 18)', n; end if;
  insert into _core_f0 values ('humo_comprobaciones', n::text);
end $s$;
drop function pg_temp.f0_como(uuid, uuid, text, text, text);
"""

VERIF = """create temp table _core_v on commit drop as
{CONSULTA};
do $v$ declare r jsonb; h text; nuevo boolean;
begin
  select core_verificar_fase0::jsonb into r from _core_v;
  if (r ->> 'ok') is distinct from 'true' then raise exception 'CORE fase 0 DESHECHA: la verificación de seguridad falló: %', r -> 'comprobaciones'; end if;
  select valor into h from _core_f0 where clave = 'huella_public';
  if h is distinct from (r ->> 'huella_estructura_public') then raise exception 'CORE fase 0 DESHECHA: cambió el esquema public de NEXA (tablas, columnas, políticas, funciones, permisos o disparadores)'; end if;
  select valor::boolean into nuevo from _core_f0 where clave = 'nuevo';
  if nuevo then
    if (select count(*) from core.empresas) + (select count(*) from core.membresias) + (select count(*) from core.empresa_modulos) + (select count(*) from core.plataforma_admins) + (select count(*) from core.integraciones) + (select count(*) from core.invitaciones) <> 0 then
      raise exception 'CORE fase 0 DESHECHA: una instalación nueva no debe tener empresas, membresías, módulos activados, administradores ni invitaciones'; end if;
    if (select count(*) from core.perfiles) <> (select count(*) from auth.users) then raise exception 'CORE fase 0 DESHECHA: los perfiles de CORE no coinciden con las personas de Auth'; end if;
    if (select array_agg(codigo order by codigo) from core.modulos) is distinct from array['core', 'operaciones'] then raise exception 'CORE fase 0 DESHECHA: el catálogo de módulos debe tener solo core y operaciones'; end if;
    if (select count(*) from core.roles where modulo = 'operaciones' and empresa_id is null) <> 8 then raise exception 'CORE fase 0 DESHECHA: faltan los 8 roles de fábrica de Operaciones'; end if;
  end if;
end $v$;
"""

def construir():
    partes = [ENCABEZADO.replace("{HUELLA}", huella_expr())]
    for m in MIGS:
        l = limpiar(m)
        if m == "C05_funciones_internas": l = diferir_c05(l)
        partes.append("-- ====== %s ======" % m); partes.append("\n".join(l).strip("\n") + "\n")
    man = json.dumps(json.loads((R / "core/manifiestos/operaciones.json").read_text()), ensure_ascii=False, separators=(",", ":"))
    assert "$m$" not in man
    partes.append("-- ====== Catálogo: módulo «operaciones» (solo catálogo; NO se activa para ninguna empresa) ======\nselect core.registrar_manifiesto($m$%s$m$::jsonb);\n" % man)
    partes.append(BACKFILL)
    partes.append(HUMO)
    partes.append(TRIGGER)
    consulta = "\n".join(l for l in HUELLA.split("\n") if not l.startswith("--")).strip().rstrip(";")
    partes.append(VERIF.replace("{CONSULTA}", consulta))
    partes.append("commit;\n")
    # resultado visible en el registro del flujo (solo conteos y huellas): la misma consulta de verificación, ya confirmada la instalación
    partes.append("\n".join(l for l in HUELLA.split("\n") if not l.startswith("--")).strip() + "\n")
    return "\n".join(partes)

if __name__ == "__main__":
    sql = construir()
    if len(sys.argv) > 1 and sys.argv[1] == "--verificar":
        actual = (R / "supabase/auto/core_fase0.sql").read_text()
        if actual != sql: print("core_fase0.sql NO coincide con lo generado"); sys.exit(1)
        print("core_fase0.sql coincide con lo generado"); sys.exit(0)
    (R / "supabase/auto/core_fase0.sql").write_text(sql); print("generado: %d bytes" % len(sql))
