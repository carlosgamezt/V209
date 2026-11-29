\set ON_ERROR_STOP 1
\set QUIET 1
-- Integración progresiva de NEXA Operaciones: réplica mínima de pa_profiles/pa_docs (como en producción) y verificación de que NUNCA se escribe en ellas.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a5', 'o1@t.co'), ('00000000-0000-0000-0000-0000000000a6', 'o2@t.co'), ('00000000-0000-0000-0000-0000000000a7', 'o3@t.co'), ('00000000-0000-0000-0000-0000000000a8', 'o4@t.co'), ('00000000-0000-0000-0000-0000000000a9', 'o5@t.co'), ('00000000-0000-0000-0000-0000000000aa', 'o6@t.co');
create table public.pa_profiles (auth_id uuid primary key, user_id text unique not null, role text, region text, branch text, assigned jsonb, must_change boolean default false);
create table public.pa_docs (col text, id text, data jsonb, primary key (col, id));
insert into public.pa_profiles values
 ('00000000-0000-0000-0000-0000000000a5', 'admin1', 'admin', null, null, null, false),
 ('00000000-0000-0000-0000-0000000000a6', 'sup2', 'supervisor', '2', null, null, false),
 ('00000000-0000-0000-0000-0000000000a7', 'suc15', 'sucursal', '2', 'S15', null, false),
 ('00000000-0000-0000-0000-0000000000a8', 'inv1', 'inventarios', null, null, '["S15","S16"]', false),
 ('00000000-0000-0000-0000-0000000000a9', 'raro1', 'mi_rol_propio', '1', null, null, false),
 ('00000000-0000-0000-0000-0000000000aa', 'rolprueba', 'r_muzz98k1', '2', null, null, false),
 ('00000000-0000-0000-0000-0000000000ff', 'huerfano', 'comodin', '3', null, null, false);   -- sin usuario en Auth
insert into public.pa_docs values ('plans', 'p1', '{"x":1}'), ('users', 'u1', '{"y":2}');
create function t.huella() returns text language sql security definer set search_path = '' as $$
  select md5(coalesce((select string_agg(p::text || p.xmin::text, '|' order by p.auth_id) from public.pa_profiles p), '') || coalesce((select string_agg(d::text || d.xmin::text, '|' order by d.col, d.id) from public.pa_docs d), '')) $$;
grant execute on function t.huella() to public;
insert into t.guarda values ('huella0', t.huella());

do $$ declare r jsonb; e uuid; begin
  perform t.como('admin@t.co', 'aal2');
  r := api.pla_integrar_operaciones(false);
  perform t.ok((r ->> 'perfiles_en_nexa')::int = 7 and (r ->> 'integrables')::int = 4 and (r ->> 'sin_usuario_auth')::int = 1 and r -> 'roles_sin_mapeo' ? 'mi_rol_propio' and not (r -> 'roles_sin_mapeo' ? 'r_muzz98k1') and (r -> 'excluidos_por_decision' ->> 'r_muzz98k1')::int = 1 and r ->> 'estado_actual' = 'sin_integrar', 'ensayo: informa perfiles, integrables, huérfanos, roles propios sin mapeo y el rol excluido por decisión (aparte)');
  perform t.ok(t.q('select count(*) from core.integraciones') = '0' and t.q('select count(*) from core.membresias where origen = ''operaciones''') = '0' and t.q('select count(*) from core.empresas where nombre_comercial = ''Empresa Operaciones''') = '0', 'ensayo: no escribe nada en CORE');
  perform t.ok(t.falla('select api.pla_integrar_operaciones(true, ''Empresa Operaciones'', null)', 'CORE_PROPIETARIO_REQUERIDO'), 'aplicar exige un propietario');
  perform t.ok(t.falla('select api.pla_integrar_operaciones(true, ''Empresa Operaciones'', gen_random_uuid())', 'CORE_PROPIETARIO_REQUERIDO'), 'aplicar exige un propietario que exista');
  perform t.como('soporte@t.co', 'aal2'); perform t.ok(t.falla('select api.pla_integrar_operaciones(false)', 'CORE_PLATAFORMA_REQUERIDA'), 'soporte no integra (solo plataforma maestro)');
  perform t.como('m1@t.co'); perform t.ok(t.falla('select api.pla_integrar_operaciones(false)', 'CORE_PLATAFORMA_REQUERIDA'), 'una persona normal no integra');
  perform t.como('admin@t.co', 'aal1'); perform t.ok(t.falla('select api.pla_integrar_operaciones(false)', 'CORE_MFA_REQUERIDA'), 'integrar exige verificación en dos pasos');
  perform t.como('admin@t.co', 'aal2');
  r := api.pla_integrar_operaciones(true, 'Empresa Operaciones', '00000000-0000-0000-0000-0000000000a5'); e := (r ->> 'empresa_id')::uuid;
  reset role; insert into t.ids values ('eop', e); perform t.como('admin@t.co', 'aal2');
  perform t.ok((r -> 'sincronizacion' ->> 'nuevos')::int = 3 and (r -> 'sincronizacion' ->> 'cambiados')::int = 1 and (r -> 'sincronizacion' ->> 'sin_rol_mapeado')::int = 1 and (r -> 'sincronizacion' ->> 'sin_usuario_auth')::int = 1 and (r -> 'sincronizacion' ->> 'excluidos')::int = 1, 'aplicar: 3 personas nuevas + el propietario recibe su rol de Operaciones; la de rol propio y la huérfana se omiten y se informan');
  perform t.ok(t.huella() = (select valor from t.guarda where clave = 'huella0'), 'NEXA intacto: pa_profiles y pa_docs idénticos (contenido y versiones de fila)');
  perform t.ok(t.q(format('select count(*) from core.membresias where empresa_id = %L and user_id = ''00000000-0000-0000-0000-0000000000aa''', e)) = '0' and t.q('select count(*) from public.pa_profiles where role = ''r_muzz98k1''') = '1', 'el rol excluido (r_muzz98k1) no se integra y su perfil en NEXA queda intacto');
  perform t.ok(t.vigente(e, 'operaciones'), 'el módulo operaciones queda activo para la empresa');
  perform t.como('o2@t.co');
  perform t.ok(api.permisos(e, 'operaciones') @> array['vista.review', 'vista.arqueos', 'vista.users', 'eficacia.asignar', 'planes.autorizar'] and not (api.permisos(e, 'operaciones') @> array['vista.suc']) and not (api.permisos(e, 'operaciones') @> array['vista.roles']), 'supervisor: mismos permisos que PERMS_DEF (revisa, arqueos, usuarios; sin sucursales ni roles)');
  perform t.ok(core_rls.alcance(e, 'operaciones') ->> 'region' = '2', 'el alcance (región) viaja con la membresía');
  perform t.como('o3@t.co');
  perform t.ok(api.permisos(e, 'operaciones') @> array['planes.operar', 'vista.todo', 'vista.datosmes'] and not (api.permisos(e, 'operaciones') @> array['vista.review', 'vista.nuevo']) and core_rls.alcance(e, 'operaciones') ->> 'branch' = 'S15', 'sucursal: opera sus planes, sin revisar ni crear; alcance de sucursal S15');
  perform t.como('o4@t.co'); perform t.ok(core_rls.alcance(e, 'operaciones') -> 'assigned' = '["S15","S16"]'::jsonb and api.permisos(e, 'operaciones') @> array['vista.nuevo', 'vista.hist'], 'inventarios: sucursales asignadas en el alcance');
  perform t.como('o1@t.co'); perform t.ok(cardinality(api.permisos(e, 'operaciones')) = 14 and api.permisos(e, 'operaciones') @> array['vista.roles', 'vista.data', 'vista.users'], 'admin: 11 vistas y 3 capacidades (espejo del administrador actual)');
  perform t.ok(api.permisos(e, 'fel') = '{}', 'sin permisos en módulos no activados (vacío)');
  perform t.ok((api.mi_contexto() -> 'empresas' -> 0 -> 'modulos') @> '[{"modulo":"operaciones","hospedaje":"local"}]'::jsonb, 'mi_contexto lista los módulos con su hospedaje');
  perform t.como('admin@t.co', 'aal2');
  r := api.pla_integrar_operaciones(true, 'Empresa Operaciones', '00000000-0000-0000-0000-0000000000a5');
  perform t.ok((r ->> 'empresa_id')::uuid = e and (r -> 'sincronizacion' ->> 'nuevos')::int = 0 and t.q('select count(*) from core.empresas where nombre_comercial = ''Empresa Operaciones''') = '1', 'aplicar de nuevo: idempotente (sin duplicar empresa ni personas)');
  perform t.ok(t.q(format('select count(*) from core.membresias where empresa_id = %L', e)) = '4', 'cuatro membresías (admin1 es además propietario: no se duplica)');
end $$;

-- cambios en NEXA → sincronización; la integración nunca borra, suspende
do $$ declare e uuid := t.id('eop'); r jsonb; begin
  reset role; update public.pa_profiles set role = 'comodin', region = '5' where user_id = 'sup2'; delete from public.pa_profiles where user_id = 'inv1';
  insert into t.guarda values ('huella1', t.huella());
  perform t.como('admin@t.co', 'aal2'); r := api.pla_sincronizar_operaciones();
  perform t.ok((r ->> 'cambiados')::int = 1 and (r ->> 'suspendidos')::int = 1 and (r ->> 'nuevos')::int = 0, 'sincronizar: cambio de rol/región aplicado y persona ya inexistente en NEXA suspendida (no borrada)');
  perform t.como('o2@t.co'); perform t.ok(api.permisos(e, 'operaciones') = array['vista.dash', 'vista.nuevo', 'vista.plans'] and core_rls.alcance(e, 'operaciones') ->> 'region' = '5', 'el rol y el alcance nuevos rigen de inmediato');
  perform t.como('o4@t.co'); perform t.ok(api.permisos(e, 'operaciones') = '{}' and t.q(format('select estado from core.membresias where empresa_id = %L and user_id = %L', e, '00000000-0000-0000-0000-0000000000a8')) = 'suspendida', 'persona dada de baja en NEXA: sin permisos en CORE, historial conservado');
  perform t.como('o1@t.co'); perform t.ok(api.permisos(e, 'core') @> array['miembros.gestionar'], 'el propietario (origen core) no se toca al sincronizar');
  reset role; insert into public.pa_profiles values ('00000000-0000-0000-0000-0000000000a8', 'inv1', 'inventarios', null, null, '["S15"]', false);
  perform t.como('admin@t.co', 'aal2'); r := api.pla_sincronizar_operaciones();
  perform t.ok((r ->> 'reactivados')::int = 1, 'sincronizar: la persona que vuelve a existir en NEXA se reactiva');
end $$;

-- reversión: retira el espejo; NEXA y los propietarios intactos; se puede volver a integrar
do $$ declare e uuid := t.id('eop'); r jsonb; h text; begin
  reset role; h := t.huella();
  perform t.como('o3@t.co'); perform t.ok(t.falla('select api.pla_revertir_operaciones()', 'CORE_PLATAFORMA_REQUERIDA'), 'revertir: solo plataforma maestro');
  perform t.como('admin@t.co', 'aal2'); r := api.pla_revertir_operaciones();
  perform t.ok((r ->> 'membresias_retiradas')::int = 3 and t.q('select count(*) from core.membresias where origen = ''operaciones''') = '0', 'revertir: retira solo las membresías creadas por la integración');
  perform t.ok(t.huella() = h, 'revertir: pa_profiles y pa_docs siguen idénticos');
  perform t.ok(not t.vigente(e, 'operaciones') and t.q(format('select count(*) from core.membresias where empresa_id = %L', e)) = '1', 'revertir: módulo desactivado; el propietario conserva su membresía');
  perform t.como('o3@t.co'); perform t.ok(api.permisos(e, 'operaciones') = '{}', 'revertir: las personas ya no tienen permisos en CORE (NEXA sigue funcionando con sus propios perfiles)');
  perform t.como('admin@t.co', 'aal2'); r := api.pla_integrar_operaciones(true, 'Empresa Operaciones', '00000000-0000-0000-0000-0000000000a5');
  perform t.ok((r ->> 'empresa_id')::uuid = e and t.vigente(e, 'operaciones') and (r -> 'sincronizacion' ->> 'nuevos')::int = 3, 'tras revertir se puede volver a integrar con la misma empresa');
end $$;
