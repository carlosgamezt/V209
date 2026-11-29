#!/usr/bin/env python3
"""Genera supabase/auto/core_fase2_operaciones.sql (autorizada el 29-nov-2026; se aplica sola al llegar a main): fase 2 de la integración de Operaciones con CORE = espejo de identidad (roles y alcance de NEXA), sin escribir en pa_*.
Una transacción: guardas → C12 (exclusiones; el rol propio «ROL NUEVO PRUEBA» queda fuera) → integrar_operaciones(true) → verificación (NEXA idéntico, permisos por rol = manifiesto, exclusiones respetadas, solo operaciones activo)
→ prueba con sesiones reales que se deshace. Si algo falla, no queda nada. UUID del administrador confirmado y autorizado por el propietario."""
import pathlib, re, sys
R = pathlib.Path(__file__).resolve().parents[2]
UID = "4049acab-9e63-4b37-8fa7-ae40d26fbdc3"; LOGIN = "carlosgamez"; EMPRESA = "Empresa NEXA"
CONSULTA = "\n".join(l for l in (R / "supabase/consultas/core_verificar_fase0.sql").read_text().split("\n") if not l.startswith("--")).strip().rstrip(";")
HUELLA = re.search(r"'huella_estructura_public', (\(select md5.*?\) q\)),\n  'estado_de_datos_de_core'", (R / "supabase/consultas/core_verificar_fase0.sql").read_text(), re.S).group(1)
C12 = "\n".join(l for l in (R / "core/supabase/migraciones/C12_integracion_exclusiones.sql").read_text().split("\n") if l.strip().lower() not in ("begin;", "commit;")).strip()
PERFILES = "md5(coalesce((select string_agg(p::text, '|' order by p.auth_id) from public.pa_profiles p), ''))"

SQL = """-- NEXA CORE · FASE 2 de la integración de OPERACIONES (AUTORIZADA el 29-nov-2026 por el propietario tras superar las verificaciones reales de la fase 0: se aplica sola al llegar a main). GENERADO por core/herramientas/generar_fase2.py. NO EDITAR A MANO.
-- Qué hace: crea la empresa de Operaciones en CORE, activa el módulo «operaciones» SOLO para ella (origen manual) y copia como espejo la identidad de NEXA: una membresía por persona con su rol de fábrica y su alcance (región, sucursal, asignadas).
-- Qué NO hace: no escribe en pa_docs ni pa_profiles ni en ninguna tabla de NEXA; no cambia permisos, roles ni funciones de NEXA; no hace que CORE sea la fuente de verdad (fase 3); excluye el rol propio «ROL NUEVO PRUEBA» (r_muzz98k1), que queda intacto en NEXA.
-- Quién es el propietario de la empresa: la persona cuyo identificador va en este archivo (se comprueba que sea el login indicado). Reversión: select api.pla_revertir_operaciones() o core.revertir_integracion_operaciones() (retira solo el espejo).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _core_f2 (clave text primary key, valor text) on commit drop;
insert into _core_f2 select 'huella_public', {HUELLA};
insert into _core_f2 select 'perfiles_nexa', {PERFILES};
do $g$ declare login text;
begin
  if to_regclass('core.parametros') is null then raise exception 'Fase 2 detenida: CORE no está instalado (fase 0)'; end if;
  if not exists (select 1 from core.modulos where codigo = 'operaciones') then raise exception 'Fase 2 detenida: el módulo operaciones no está en el catálogo'; end if;
  select coalesce(to_jsonb(p) ->> 'login', p.user_id) into login from public.pa_profiles p join auth.users u on u.id = p.auth_id where p.auth_id = '{UID}' and p.role = 'admin';
  if login is distinct from '{LOGIN}' then raise exception 'Fase 2 detenida: el propietario indicado no es la persona esperada ({LOGIN}) con rol admin en NEXA'; end if;
  -- respaldo comprobado: archivado continuo de WAL reciente (recuperación a un punto en el tiempo) o la copia de pa_docs/pa_profiles hecha por E0
  if not ((current_setting('archive_mode') = 'on' and exists (select 1 from pg_stat_archiver where last_archived_time > now() - interval '60 minutes')) or to_regclass('public.pa_docs_respaldo_e0') is not null) then
    raise exception 'Fase 2 detenida: no se pudo comprobar un respaldo reciente (archivado de WAL o copia E0)'; end if;
  if exists (select 1 from core.integraciones where modulo = 'operaciones' and estado = 'espejo') then raise notice 'La integración ya estaba en espejo: se actualiza (idempotente)'; end if;
end $g$;
-- ====== C12 (exclusiones) ======
{C12}
-- ====== espejo ======
create temp table _core_f2r on commit drop as select core.integrar_operaciones(true, '{EMPRESA}', '{UID}'::uuid) as r;
-- ====== verificación ======
create temp table _core_v on commit drop as
{CONSULTA};
do $v$
declare rv jsonb; e uuid; esperadas int; mal int; prop_perfil boolean;
begin
  select f.r into rv from _core_f2r f; e := (rv ->> 'empresa_id')::uuid;
  if (select valor from _core_f2 where clave = 'huella_public') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'FASE 2 DESHECHA: cambió el esquema public de NEXA'; end if;
  if (select valor from _core_f2 where clave = 'perfiles_nexa') is distinct from {PERFILES} then raise exception 'FASE 2 DESHECHA: cambió pa_profiles'; end if;
  if (select core_verificar_fase0::jsonb ->> 'ok' from _core_v) is distinct from 'true' then raise exception 'FASE 2 DESHECHA: la verificación de seguridad de CORE falló'; end if;
  select count(*) into esperadas from public.pa_profiles p where exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = p.role) and exists (select 1 from auth.users u where u.id = p.auth_id) and not core.operaciones_excluido(p.role, p.user_id);
  select exists (select 1 from public.pa_profiles p where p.auth_id = '{UID}'::uuid and exists (select 1 from core.roles ro where ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = p.role) and not core.operaciones_excluido(p.role, p.user_id)) into prop_perfil;
  esperadas := esperadas + (case when prop_perfil then 0 else 1 end);
  if (select count(*) from core.membresias where empresa_id = e) <> esperadas then raise exception 'FASE 2 DESHECHA: las membresías (%) no coinciden con las esperadas (%)', (select count(*) from core.membresias where empresa_id = e), esperadas; end if;
  if exists (select 1 from core.membresias m join public.pa_profiles p on p.auth_id = m.user_id where m.empresa_id = e and core.operaciones_excluido(p.role, p.user_id)) then raise exception 'FASE 2 DESHECHA: una persona excluida quedó integrada'; end if;
  select count(*) into mal from core.membresias m join public.pa_profiles p on p.auth_id = m.user_id join core.roles ro on ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = p.role
   where m.empresa_id = e and not core.operaciones_excluido(p.role, p.user_id)
     and core.permisos_de(e, m.user_id, 'operaciones') is distinct from coalesce((select array_agg(rp.permiso_codigo order by rp.permiso_codigo) from core.rol_permisos rp where rp.rol_id = ro.id), '{}'::text[]);
  if mal <> 0 then raise exception 'FASE 2 DESHECHA: % personas con permisos distintos a los de su rol de fábrica', mal; end if;
  if (select count(*) from core.membresias m join public.pa_profiles p on p.auth_id = m.user_id where m.empresa_id = e and (m.alcance -> 'operaciones' ->> 'region') is distinct from p.region::text and p.region is not null) <> 0 then raise exception 'FASE 2 DESHECHA: el alcance (región) no coincide con NEXA'; end if;
  if (select string_agg(modulo || ':' || estado, ',') from core.empresa_modulos where empresa_id = e) is distinct from 'operaciones:activo' or not core.modulo_vigente(e, 'operaciones') then raise exception 'FASE 2 DESHECHA: debe haber solo el módulo operaciones activo'; end if;
  if (select count(*) from core.empresas) <> 1 then raise exception 'FASE 2 DESHECHA: debe existir exactamente una empresa'; end if;
end $v$;
-- ====== REVERSIÓN probada con los datos reales (subtransacción que SIEMPRE se deshace): retira el espejo sin tocar NEXA y confirma que se puede volver a empezar ======
do $r$
declare e uuid; antes text := {PERFILES}; fallos text[] := '{}';
begin
  select (f.r ->> 'empresa_id')::uuid into e from _core_f2r f;
  begin
    perform core.revertir_integracion_operaciones();
    if (select count(*) from core.membresias where empresa_id = e and origen = 'operaciones') <> 0 then fallos := array_append(fallos, 'quedaron membresías del espejo'); end if;
    if exists (select 1 from core.empresa_modulos where empresa_id = e and modulo = 'operaciones' and estado = 'activo') then fallos := array_append(fallos, 'el módulo siguió activo'); end if;
    if {PERFILES} is distinct from antes then fallos := array_append(fallos, 'cambió pa_profiles'); end if;
    raise exception 'CORE_REVERSION_FIN';
  exception when others then
    if sqlerrm <> 'CORE_REVERSION_FIN' then fallos := array_append(fallos, 'error inesperado: ' || sqlerrm); end if;
  end;
  if cardinality(fallos) > 0 then raise exception 'FASE 2 DESHECHA: la reversión no funciona sobre los datos reales: %', array_to_string(fallos, '; '); end if;
  if (select count(*) from core.membresias where empresa_id = e) = 0 then raise exception 'FASE 2 DESHECHA: la prueba de reversión no debía dejar efectos'; end if;
end $r$;
-- ====== prueba con sesiones REALES (se deshace siempre): lo que ve cada rol por la API ======
create function pg_temp.f2_como(p_user uuid, p_ses uuid) returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_ses, 'aal', 'aal1', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  execute 'set local role authenticated';
end $f$;
do $s$
declare e uuid; rr record; ses uuid; got text[]; want text[]; n int := 0; fallos text[] := '{}'; r jsonb; esplat boolean;
begin
  select (f.r ->> 'empresa_id')::uuid into e from _core_f2r f;
  begin
    for rr in select distinct on (p.role) p.role, p.auth_id, ro.id as rid from public.pa_profiles p join core.roles ro on ro.empresa_id is null and ro.modulo = 'operaciones' and ro.codigo = p.role
              where not core.operaciones_excluido(p.role, p.user_id) and exists (select 1 from core.membresias m where m.empresa_id = e and m.user_id = p.auth_id) order by p.role, p.auth_id loop
      execute 'reset role'; esplat := exists (select 1 from core.plataforma_admins where user_id = rr.auth_id and activo);
      ses := gen_random_uuid(); execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', ses, rr.auth_id, 'aal1');
      select coalesce(array_agg(rp.permiso_codigo order by rp.permiso_codigo), '{}') into want from core.rol_permisos rp where rp.rol_id = rr.rid;
      perform pg_temp.f2_como(rr.auth_id, ses);
      got := api.permisos(e, 'operaciones');
      if got is not distinct from want then n := n + 1; else fallos := array_append(fallos, 'rol ' || rr.role || ': permisos por la API distintos a los de fábrica'); end if;
      r := api.mi_contexto();
      if jsonb_array_length(r -> 'empresas') = 1 and (r ->> 'plataforma')::boolean = esplat then n := n + 1; else fallos := array_append(fallos, 'rol ' || rr.role || ': mi_contexto inesperado'); end if;
      begin perform api.pla_empresas_listar(); fallos := array_append(fallos, 'rol ' || rr.role || ': usó la plataforma'); exception when others then if sqlerrm like 'CORE_PLATAFORMA_REQUERIDA%' or sqlerrm like 'CORE_MFA_REQUERIDA%' then n := n + 1; else fallos := array_append(fallos, 'plataforma: ' || sqlerrm); end if; end;
    end loop;
    execute 'reset role'; raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then fallos := array_append(fallos, 'error inesperado: ' || sqlerrm); end if;
  end;
  if cardinality(fallos) > 0 then raise exception 'FASE 2 DESHECHA: la prueba con sesiones reales falló: %', array_to_string(fallos, '; '); end if;
  if n < 3 then raise exception 'FASE 2 DESHECHA: la prueba con sesiones reales comprobó solo % casos', n; end if;
end $s$;
drop function pg_temp.f2_como(uuid, uuid);
commit;
-- resultado visible en el registro del flujo (solo conteos)
select jsonb_pretty(jsonb_build_object('estado', 'espejo', 'empresas', (select count(*) from core.empresas), 'membresias', (select count(*) from core.membresias),
  'por_rol_de_operaciones', (select jsonb_object_agg(codigo, n) from (select ro.codigo, count(*) n from core.membresia_roles mr join core.roles ro on ro.id = mr.rol_id where ro.modulo = 'operaciones' group by ro.codigo) x),
  'excluidos_por_decision', (select jsonb_agg(modulo || ':' || tipo || ':' || valor) from core.integracion_exclusiones),
  'resumen_de_la_integracion', (select resumen - 'por_rol' from core.integraciones where modulo = 'operaciones'))) as core_fase2_operaciones;
"""
def construir():
    return (SQL.replace("{HUELLA}", HUELLA).replace("{PERFILES}", PERFILES).replace("{UID}", UID).replace("{LOGIN}", LOGIN).replace("{EMPRESA}", EMPRESA)
            .replace("{C12}", C12).replace("{CONSULTA}", CONSULTA))
if __name__ == "__main__":
    out = R / "supabase/auto/core_fase2_operaciones.sql"; sql = construir()
    if len(sys.argv) > 1 and sys.argv[1] == "--verificar":
        print("coincide" if out.read_text() == sql else "NO coincide"); sys.exit(0 if out.read_text() == sql else 1)
    out.write_text(sql); print("generado: %d bytes" % len(sql))
