#!/usr/bin/env python3
"""Genera los archivos incrementales de supabase/auto de NEXA CORE a partir de las migraciones PROBADAS: core_panel_maestro.sql (C13+C14), core_privilegios_minimos.sql y core_sin_exposicion_automatica.sql.
Todos: una transacción, tiempos de espera acotados, guarda de CORE instalado, verificación y prueba con las personas REALES en subtransacciones que se deshacen; si algo falla no queda nada."""
import pathlib, re, sys
R = pathlib.Path(__file__).resolve().parents[2]
VER = (R / "supabase/consultas/core_verificar_fase0.sql").read_text()
HUELLA = re.search(r"'huella_estructura_public', (\(select md5.*?\) q\)),\n  'estado_de_datos_de_core'", VER, re.S).group(1)
CONSULTA = "\n".join(l for l in VER.split("\n") if not l.startswith("--")).strip().rstrip(";")
HUELLA_SIN_ACL = """(select md5(string_agg(x, '|' order by x)) from (
    select 'C:' || c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull as x from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all select 'P:' || tablename::text || ':' || policyname::text || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
    union all select 'F:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
    union all select 'G:' || tgrelid::regclass::text || ':' || tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal and tgrelid::regclass::text like 'public.%'
    union all select 'R:' || c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r') q)"""
def cuerpo(n):
    return "\n".join(l for l in (R / "core/supabase/migraciones" / (n + ".sql")).read_text().split("\n") if l.strip().lower() not in ("begin;", "commit;")).strip()
def cabecera(titulo, nota, huella):
    return f"""-- NEXA CORE · {titulo}. GENERADO por core/herramientas/generar_auto.py desde migraciones probadas. NO EDITAR A MANO.
-- {nota}
-- Revisión 3 (29-nov: la verificación de funciones compara antes y después, sin exigir permisos que NEXA restringe a propósito). Una transacción; lock_timeout 5 s; si cualquier comprobación falla, todo se deshace. No toca RLS, políticas, datos ni funciones de NEXA.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';
create temp table _g (clave text primary key, valor text) on commit drop;
insert into _g select 'huella', {huella};
do $g$ begin if to_regclass('core.parametros') is null then raise exception 'Detenido: CORE no está instalado (fase 0)'; end if; end $g$;
"""
def verificacion(huella_clave):
    return f"""create temp table _core_v on commit drop as
{CONSULTA};
do $v$ begin
  if (select core_verificar_fase0::jsonb ->> 'ok' from _core_v) is distinct from 'true' then raise exception 'DESHECHO: la verificación de seguridad de CORE falló'; end if;
end $v$;
"""
COMO = """create function pg_temp.g_como(p_user uuid, p_ses uuid, p_rol text default 'authenticated') returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_ses, 'aal', 'aal2', 'role', p_rol)::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  execute format('set local role %I', p_rol);
end $f$;
"""
def panel():
    s = cabecera("PANEL MAESTRO: API de plataforma (C13) y funciones de privilegios mínimos (C14, sin aplicarlos)", "Agrega solo funciones api.pla_* (lecturas agregadas y escrituras auditadas de plataforma) y la tabla de respaldo de privilegios; no concede permisos nuevos a nadie.", HUELLA)
    s += f"-- ====== C13 ======\n{cuerpo('C13_panel_maestro')}\n-- ====== C14 (solo funciones; no se aplican aquí) ======\n{cuerpo('C14_privilegios_minimos')}\n-- ====== C15 ======\n{cuerpo('C15_panel_acciones')}\n"
    s += verificacion("huella")
    s += """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
end $h$;
-- ====== prueba con sesiones REALES (se deshace siempre): las lecturas del panel funcionan con datos y tipos reales; una persona normal no entra ======
""" + COMO + """do $s$
declare u1 uuid; u2 uuid; s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); n int := 0; fallos text[] := '{}'; f text; r jsonb;
begin
  select auth_id into u1 from public.pa_profiles order by auth_id limit 1; select auth_id into u2 from public.pa_profiles order by auth_id limit 1 offset 1;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L), (%L, %L, %L)', s1, u1, 'aal2', s2, u2, 'aal2');
    insert into core.plataforma_admins (user_id, nivel) values (u1, 'maestro') on conflict (user_id) do update set nivel = 'maestro', activo = true;
    perform pg_temp.g_como(u1, s1);
    foreach f in array array['pla_resumen()', 'pla_usuarios_listar(null, 5)', 'pla_planes_listar()', 'pla_suscripciones_listar()', 'pla_modulos_estado()', 'pla_aprovisionamientos_listar()', 'pla_seguridad()', 'pla_consumo()', 'pla_parametros_listar()', 'pla_roles_listar()', 'pla_permisos_listar()', 'pla_empresas_listar()', 'pla_auditoria_listar()'] loop
      begin execute 'select api.' || f into r; if r is null then fallos := array_append(fallos, f || ' devolvió null'); else n := n + 1; end if;
      exception when others then fallos := array_append(fallos, f || ': ' || sqlerrm); end;
    end loop;
    begin execute format('select api.pla_usuario_detalle(%L)', u2) into r; if r ->> 'email' is not null then n := n + 1; else fallos := array_append(fallos, 'pla_usuario_detalle sin datos'); end if; exception when others then fallos := array_append(fallos, 'pla_usuario_detalle: ' || sqlerrm); end;
    perform pg_temp.g_como(u2, s2);
    begin perform api.pla_resumen(); fallos := array_append(fallos, 'una persona normal leyó el panel'); exception when others then if sqlerrm like 'CORE_PLATAFORMA_REQUERIDA%' then n := n + 1; else fallos := array_append(fallos, 'persona normal: ' || sqlerrm); end if; end;
    begin perform api.pla_usuario_estado(u1, false); fallos := array_append(fallos, 'una persona normal escribió en la plataforma'); exception when others then if sqlerrm like 'CORE_PLATAFORMA_REQUERIDA%' then n := n + 1; else fallos := array_append(fallos, 'escritura denegada: ' || sqlerrm); end if; end;
    execute 'reset role'; raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then fallos := array_append(fallos, 'error inesperado: ' || sqlerrm); end if;
  end;
  if cardinality(fallos) > 0 then raise exception 'DESHECHO: la prueba con sesiones reales falló: %', array_to_string(fallos, '; '); end if;
  if n < 16 then raise exception 'DESHECHO: la prueba con sesiones reales comprobó solo % casos', n; end if;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'core_panel_maestro', 'funciones_api', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api'),
  'funciones_pla', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname like 'pla\\_%'),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + CONSULTA + """) z)) as core_panel_maestro;
"""
    return s

TABLAS = "'pa_docs', 'pa_profiles', 'pa_drafts', 'pa_push', 'pa_arqueos', 'pa_descargas', 'supervision_visitas', 'supervision_mensual', 'pa_ff_asignaciones'"
def minimos():
    s = cabecera("PRIVILEGIOS MÍNIMOS del esquema public (NEXA)", "Retira privilegios sobrantes (TRUNCATE/REFERENCES/TRIGGER/MAINTAIN a authenticated; todo a anon) y ajusta la ejecución de 5 funciones; verifica con las personas REALES que lo que ve y puede hacer cada una NO cambia. Reversión exacta: select core.privilegios_minimos_revertir('h1');", HUELLA_SIN_ACL)
    s += f"""do $g2$ begin if to_regprocedure('core.privilegios_minimos_aplicar(text)') is null then raise exception 'Detenido: falta C14 (aplique antes core_panel_maestro)'; end if; end $g2$;
create temp table _vis (fase text, u uuid, t text, n int) on commit drop;
create temp table _dml (fase text, t text, p text) on commit drop;
create temp table _fn (fase text, f oid, au boolean, sv boolean, an boolean) on commit drop;
create function pg_temp.h_medir(p_fase text) returns void language plpgsql as $f$
declare pr record; t text; n int; sel uuid[]; tablas text[] := array[{TABLAS}];
begin
  -- personas de muestra: todas para las tablas pequeñas; 2 por rol para pa_docs (la más pesada con RLS)
  for pr in select auth_id, role, row_number() over (partition by role order by auth_id) as k from public.pa_profiles order by auth_id loop
    execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', pr.auth_id, 'role', 'authenticated')::text, true); perform set_config('request.jwt.claim.sub', pr.auth_id::text, true);
    foreach t in array tablas loop
      continue when to_regclass('public.' || t) is null or (t = 'pa_docs' and pr.k > 2);
      execute 'set local role authenticated'; execute format('select count(*) from public.%I', t) into n; execute 'reset role';
      insert into _vis values (p_fase, pr.auth_id, t, n);
    end loop;
  end loop;
  execute 'reset role';
  insert into _fn select p_fase, p.oid, has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute'), has_function_privilege('anon', p.oid, 'execute') from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.prokind = 'f';
  insert into _dml select p_fase, c.relname, string_agg(p, ',' order by p) from pg_class c join pg_namespace ns on ns.oid = c.relnamespace,
    lateral (select x as p from unnest(array['select', 'insert', 'update', 'delete']) x where has_table_privilege('authenticated', c.oid, x)) q where ns.nspname = 'public' and c.relkind in ('r', 'p') group by c.relname;
end $f$;
select pg_temp.h_medir('antes');
-- ====== aplicar ======
select core.privilegios_minimos_aplicar('h1');
select pg_temp.h_medir('despues');
do $v2$ declare mal int; tot int;
begin
  select count(*) filter (where a.n is distinct from b.n), count(*) into mal, tot from _vis a join _vis b on a.u = b.u and a.t = b.t where a.fase = 'antes' and b.fase = 'despues';
  if tot = 0 or tot <> (select count(*) from _vis where fase = 'antes') or mal <> 0 then raise exception 'DESHECHO: las filas visibles por las personas reales cambiaron (% de % combinaciones)', mal, tot; end if;
  if (select count(*) from _dml a join _dml b on a.t = b.t where a.fase = 'antes' and b.fase = 'despues' and a.p is distinct from b.p) <> 0 or (select count(*) from _dml where fase = 'antes') <> (select count(*) from _dml where fase = 'despues') then raise exception 'DESHECHO: cambiaron los permisos de lectura/escritura de authenticated'; end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname = 'public' and c.relkind in ('r', 'p') and (a.grantee = (select oid from pg_roles where rolname = 'anon') or (a.grantee = (select oid from pg_roles where rolname = 'authenticated') and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')))) then raise exception 'DESHECHO: quedaron privilegios sobrantes'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')) then raise exception 'DESHECHO: anon aún ejecuta funciones de public'; end if;
  if (select count(*) from _fn where fase = 'antes') <> (select count(*) from _fn where fase = 'despues') or exists (select 1 from _fn x join _fn y on x.f = y.f and x.fase = 'antes' and y.fase = 'despues' where (x.au and not y.au) or (x.sv and not y.sv)) then raise exception 'DESHECHO: authenticated o service_role perdieron la ejecución de alguna función de public'; end if;
  if exists (select 1 from _fn x join _fn y on x.f = y.f and x.fase = 'antes' and y.fase = 'despues' where (not x.au and y.au and not exists (select 1 from core.respaldo_privilegios r where r.lote = 'h1' and r.tipo = 'funcion_agregada' and r.grantee = 'authenticated' and r.objeto = x.f::regprocedure::text)) or (not x.sv and y.sv and not exists (select 1 from core.respaldo_privilegios r where r.lote = 'h1' and r.tipo = 'funcion_agregada' and r.grantee = 'service_role' and r.objeto = x.f::regprocedure::text))) then raise exception 'DESHECHO: se ampliaron permisos de ejecución sin quedar respaldados'; end if;
  if (select valor from _g where clave = 'huella') is distinct from {HUELLA_SIN_ACL} then raise exception 'DESHECHO: cambió algo más que permisos en el esquema public (RLS, políticas, columnas, funciones o disparadores)'; end if;
end $v2$;
""" + verificacion("huella") + """drop function pg_temp.h_medir(text);
commit;
select jsonb_build_object('paso', 'core_privilegios_minimos', 'lote', 'h1', 'respaldo_de_privilegios', (select count(*) from core.respaldo_privilegios where lote = 'h1'),
  'anon_con_permisos_en_tablas', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname = 'public' and c.relkind in ('r', 'p') and a.grantee = (select oid from pg_roles where rolname = 'anon')),
  'authenticated_con_truncate', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace, lateral aclexplode(c.relacl) a where n.nspname = 'public' and c.relkind in ('r', 'p') and a.grantee = (select oid from pg_roles where rolname = 'authenticated') and a.privilege_type = 'TRUNCATE')) as core_privilegios_minimos;
"""
    return s

def sin_exposicion():
    s = cabecera("FIN DE LA EXPOSICIÓN AUTOMÁTICA de objetos nuevos en public", "Los objetos NUEVOS que cree el rol postgres en public dejan de recibir permisos automáticos para anon, authenticated y service_role (lo existente no cambia; los SQL nuevos deben conceder permisos explícitos). Reversión: select core.exposicion_automatica_revertir('d1');", HUELLA)
    s += """do $g2$ begin if to_regprocedure('core.exposicion_automatica_desactivar(text)') is null then raise exception 'Detenido: falta C14 (aplique antes core_panel_maestro)'; end if; end $g2$;
select core.exposicion_automatica_desactivar('d1');
""" + verificacion("huella") + """do $v2$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambiaron los permisos o la estructura de lo existente en public'; end if;
  if exists (select 1 from pg_default_acl d, lateral aclexplode(d.defaclacl) a where d.defaclrole = (select oid from pg_roles where rolname = 'postgres') and d.defaclnamespace = (select oid from pg_namespace where nspname = 'public') and a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated', 'service_role'))) then raise exception 'DESHECHO: siguen existiendo permisos por defecto para anon, authenticated o service_role'; end if;
end $v2$;
commit;
select jsonb_build_object('paso', 'core_sin_exposicion_automatica', 'lote', 'd1', 'permisos_por_defecto_restantes_postgres_en_public', (select count(*) from pg_default_acl d, lateral aclexplode(d.defaclacl) a where d.defaclrole = (select oid from pg_roles where rolname = 'postgres') and d.defaclnamespace = (select oid from pg_namespace where nspname = 'public') and a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated', 'service_role')))) as core_sin_exposicion_automatica;
"""
    return s

def invitaciones():
    s = cabecera("INVITACIONES PROPIAS (C16): la persona ve sus invitaciones pendientes para aceptarlas", "Agrega solo api.mis_invitaciones() (lectura por el correo de la cuenta que llama); no toca tablas, políticas ni el esquema public. Reversión: drop function if exists api.mis_invitaciones();", HUELLA)
    s += """do $g2$ begin if to_regprocedure('api.invitacion_aceptar(uuid)') is null then raise exception 'Detenido: falta la API de CORE (C06)'; end if; end $g2$;
""" + f"""-- ====== C16 ======
{cuerpo('C16_invitaciones_propias')}
""" + verificacion("huella") + """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
  if has_function_privilege('anon', 'api.mis_invitaciones()', 'execute') then raise exception 'DESHECHO: anon puede ejecutar api.mis_invitaciones'; end if;
  if not has_function_privilege('authenticated', 'api.mis_invitaciones()', 'execute') then raise exception 'DESHECHO: authenticated no puede ejecutar api.mis_invitaciones'; end if;
end $h$;
-- ====== prueba con una sesión REAL (se deshace siempre): devuelve una lista y solo con las invitaciones del correo de esa persona ======
""" + COMO + """do $s$
declare u1 uuid; s1 uuid := gen_random_uuid(); r jsonb; mail text; esperado int;
begin
  select p.auth_id into u1 from public.pa_profiles p join core.perfiles c on c.user_id = p.auth_id and c.activo order by p.auth_id limit 1;
  select lower(email) into mail from auth.users where id = u1;
  select count(*) into esperado from core.invitaciones i join core.empresas e on e.id = i.empresa_id where i.email = mail and i.estado = 'pendiente' and i.expira_en > now() and e.estado = 'activa';
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', s1, u1, 'aal1');
    perform pg_temp.g_como(u1, s1); r := api.mis_invitaciones(); execute 'reset role';
    if jsonb_typeof(r) <> 'array' or jsonb_array_length(r) <> esperado then raise exception 'CORE_HUMO_MAL: % en vez de %', r, esperado; end if;
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then raise exception 'DESHECHO: la prueba con sesión real falló: %', sqlerrm; end if;
  end;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'core_invitaciones_propias', 'funcion', to_regprocedure('api.mis_invitaciones()') is not null,
  'anon_ejecuta', has_function_privilege('anon', 'api.mis_invitaciones()', 'execute'),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + CONSULTA + """) z)) as core_invitaciones_propias;
"""
    return s

def limites():
    s = cabecera("LÍMITES DE USO POR PLAN Y EXCEPCIÓN POR EMPRESA (C20): primer caso NEXA FEL, documentos certificados al mes", "Agrega core.limites_catalogo y core.empresa_limites (RLS, sin permisos para authenticated/anon), funciones del panel api.pla_* y redefine con la MISMA firma core_sys.empresa_contexto y api.pla_plan_definir; no toca el esquema public, pa_profiles ni políticas. Reversión: core/supabase/migraciones/reversion_C20.sql.", HUELLA)
    s += """do $g2$ begin if to_regprocedure('core_sys.empresa_contexto(text,uuid)') is null or to_regprocedure('api.pla_plan_definir(jsonb)') is null or to_regclass('core.evento_tipos') is null then raise exception 'Detenido: falta la API de CORE (C06/C13)'; end if; end $g2$;
""" + f"""-- ====== C20 ======
{cuerpo('C20_limites_modulos')}
""" + verificacion("huella") + """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
  if has_function_privilege('anon', 'api.pla_limites_resumen()', 'execute') or has_function_privilege('anon', 'api.pla_plan_limites_definir(text,text,jsonb)', 'execute') or has_function_privilege('anon', 'api.pla_empresa_limites_definir(uuid,text,jsonb,text)', 'execute') then raise exception 'DESHECHO: anon puede ejecutar una función de C20'; end if;
  if has_function_privilege('authenticated', 'core.limites_vigentes(uuid,text)', 'execute') or has_function_privilege('authenticated', 'core.limites_validar(text,jsonb,boolean)', 'execute') then raise exception 'DESHECHO: authenticated ejecuta funciones internas de C20'; end if;
  if not exists (select 1 from core.limites_catalogo where modulo = 'fel') then raise exception 'DESHECHO: falta el límite de FEL en el catálogo'; end if;
  if exists (select 1 from core.empresa_limites) then raise exception 'DESHECHO: aparecieron excepciones que nadie definió'; end if;
end $h$;
-- ====== prueba con una sesión REAL (se deshace siempre): una persona sin plataforma no lee ni cambia límites ======
""" + COMO + """do $s$
declare u1 uuid; s1 uuid := gen_random_uuid(); e uuid;
begin
  select p.auth_id into u1 from public.pa_profiles p join core.perfiles c on c.user_id = p.auth_id and c.activo
    where not exists (select 1 from core.plataforma_admins a where a.user_id = p.auth_id) order by p.auth_id limit 1;
  select id into e from core.empresas order by creado_en limit 1;
  begin
    execute format('insert into auth.sessions (id, user_id, aal) values (%L, %L, %L)', s1, u1, 'aal1');
    perform pg_temp.g_como(u1, s1);
    begin perform api.pla_limites_resumen(); raise exception 'CORE_HUMO_MAL: leyó los límites sin ser plataforma';
    exception when others then if sqlerrm !~ 'CORE_PLATAFORMA_REQUERIDA' then raise; end if; end;
    if e is not null then
      begin perform api.pla_empresa_limites_definir(e, 'fel', '{}'::jsonb, null); raise exception 'CORE_HUMO_MAL: cambió límites sin ser plataforma';
      exception when others then if sqlerrm !~ 'CORE_PLATAFORMA_REQUERIDA|CORE_MAESTRO' then raise; end if; end;
    end if;
    execute 'reset role';
    raise exception 'CORE_HUMO_FIN';
  exception when others then
    if sqlerrm <> 'CORE_HUMO_FIN' then raise exception 'DESHECHO: la prueba con sesión real falló: %', sqlerrm; end if;
  end;
end $s$;
drop function pg_temp.g_como(uuid, uuid, text);
commit;
select jsonb_build_object('paso', 'core_limites_modulos', 'catalogo', (select count(*) from core.limites_catalogo), 'excepciones', (select count(*) from core.empresa_limites),
  'anon_ejecuta', has_function_privilege('anon', 'api.pla_limites_resumen()', 'execute'),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + CONSULTA + """) z)) as core_limites_modulos;
"""
    return s

def control():
    s = cabecera("CONTROL DE FACTURACIÓN (C21): la cantidad de FEL lleva el control; «Bloquear al llegar» opcional", "Solo datos del catálogo de límites de C20 (clave fel.bloquear_al_llegar y descripción de fel.certificaciones_mes); no crea tablas ni funciones, no toca permisos, RLS, el esquema public ni las excepciones. Reversión: core/supabase/migraciones/reversion_C21.sql.", HUELLA)
    s += """do $g2$ begin if to_regclass('core.limites_catalogo') is null then raise exception 'Detenido: falta C20 (límites de uso)'; end if; end $g2$;
create temp table _c21 on commit drop as select (select count(*) from core.empresa_limites) as excepciones, (select md5(coalesce(string_agg(plan_codigo || modulo || limites::text, '|' order by plan_codigo, modulo), '')) from core.plan_modulos) as planes;
""" + f"""-- ====== C21 ======
{cuerpo('C21_control_facturacion')}
""" + verificacion("huella") + """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
  if not exists (select 1 from core.limites_catalogo where modulo = 'fel' and clave = 'bloquear_al_llegar' and maximo = 1) then raise exception 'DESHECHO: falta fel.bloquear_al_llegar en el catálogo'; end if;
  if (select count(*) from core.empresa_limites) <> (select excepciones from _c21) or (select md5(coalesce(string_agg(plan_codigo || modulo || limites::text, '|' order by plan_codigo, modulo), '')) from core.plan_modulos) <> (select planes from _c21) then raise exception 'DESHECHO: C21 cambió excepciones o límites de planes'; end if;
  if (select (core.limites_validar('fel', '{"certificaciones_mes": 50, "bloquear_al_llegar": 1}'::jsonb, true)) ->> 'bloquear_al_llegar') is distinct from '1' then raise exception 'DESHECHO: el validador no acepta bloquear_al_llegar'; end if;
end $h$;
do $x$ begin perform core.limites_validar('fel', '{"bloquear_al_llegar": 2}'::jsonb, true); raise exception 'DESHECHO: el validador aceptó bloquear_al_llegar = 2';
exception when others then if sqlerrm !~ 'CORE_LIMITES_INVALIDOS' then raise; end if; end $x$;
commit;
select jsonb_build_object('paso', 'core_control_facturacion', 'catalogo', (select jsonb_agg(clave order by clave) from core.limites_catalogo where modulo = 'fel'), 'excepciones', (select count(*) from core.empresa_limites),
  'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + CONSULTA + """) z)) as core_control_facturacion;
"""
    return s
def facturacion():
    s = cabecera("FACTURACIÓN POR EMPRESA (C22): recibos siempre; la factura (fel) se enciende por empresa, en PRUEBAS o REAL, desde el panel del creador", "Solo dos funciones del panel (api.pla_facturacion y api.pla_facturacion_definir; escribir exige maestro con dos pasos); no crea tablas, no toca RLS, permisos de empresas, datos, el esquema public ni las excepciones. Reversión: core/supabase/migraciones/reversion_C22.sql.", HUELLA)
    s += """do $g2$ begin if to_regclass('core.limites_catalogo') is null or not exists (select 1 from core.limites_catalogo where modulo = 'fel' and clave = 'bloquear_al_llegar') then raise exception 'Detenido: faltan C20/C21'; end if;
  if not exists (select 1 from core.modulos where codigo = 'fel') then raise exception 'Detenido: el módulo fel no está registrado'; end if; end $g2$;
create temp table _c22 on commit drop as select (select count(*) from core.empresa_modulos) as modulos, (select count(*) from core.configuracion) as configuracion, (select count(*) from core.empresa_limites) as excepciones;
""" + f"""-- ====== C22 ======
{cuerpo('C22_facturacion_por_empresa')}
""" + verificacion("huella") + """do $h$ begin
  if (select valor from _g where clave = 'huella') is distinct from ((select core_verificar_fase0::jsonb ->> 'huella_estructura_public' from _core_v)) then raise exception 'DESHECHO: cambió el esquema public de NEXA'; end if;
  if to_regprocedure('api.pla_facturacion(uuid)') is null or to_regprocedure('api.pla_facturacion_definir(uuid,boolean,boolean)') is null then raise exception 'DESHECHO: faltan las funciones de C22'; end if;
  if has_function_privilege('anon', 'api.pla_facturacion_definir(uuid,boolean,boolean)', 'execute') or has_function_privilege('anon', 'api.pla_facturacion(uuid)', 'execute') then raise exception 'DESHECHO: anon ejecuta la API de facturación'; end if;
  if (select count(*) from core.empresa_modulos) <> (select modulos from _c22) or (select count(*) from core.configuracion) <> (select configuracion from _c22) or (select count(*) from core.empresa_limites) <> (select excepciones from _c22) then raise exception 'DESHECHO: C22 cambió datos'; end if;
end $h$;
commit;
select jsonb_build_object('paso', 'core_facturacion_por_empresa', 'funciones', 2, 'verificacion_ok', (select (core_verificar_fase0::jsonb ->> 'ok') from (""" + CONSULTA + """) z)) as core_facturacion_por_empresa;
"""
    return s
ARCHIVOS = {"core_panel_maestro.sql": panel, "core_privilegios_minimos.sql": minimos, "core_sin_exposicion_automatica.sql": sin_exposicion, "core_invitaciones_propias.sql": invitaciones, "core_limites_modulos.sql": limites, "core_control_facturacion.sql": control, "core_facturacion_por_empresa.sql": facturacion}
if __name__ == "__main__":
    mal = 0
    for n, f in ARCHIVOS.items():
        p = R / "supabase/auto" / n; sql = f()
        if len(sys.argv) > 1 and sys.argv[1] == "--verificar":
            if not p.exists() or p.read_text() != sql: print("NO coincide:", n); mal = 1
        else: p.write_text(sql); print("generado", n, len(sql))
    if len(sys.argv) > 1 and sys.argv[1] == "--verificar": print("coinciden con lo generado" if not mal else "HAY DIFERENCIAS"); sys.exit(mal)
