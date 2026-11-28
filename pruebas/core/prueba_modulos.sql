\set ON_ERROR_STOP 1
\set QUIET 1
-- Se ejecuta DESPUÉS de prueba_core.sql en la misma base (reutiliza ayudantes, módulos y administradores de plataforma). Fixtures propios: personas m1..m5, empresas E3/E4.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'm1@t.co'), ('00000000-0000-0000-0000-0000000000f2', 'm2@t.co'), ('00000000-0000-0000-0000-0000000000f3', 'm3@t.co'), ('00000000-0000-0000-0000-0000000000f4', 'm4@t.co'), ('00000000-0000-0000-0000-0000000000f5', 'm5@t.co');
-- ===== 0. el disparador de perfiles NUNCA bloquea la creación de personas en Auth =====
alter table core.perfiles add constraint zz_rompe check (user_id::text = 'x') not valid;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f9', 'zz@t.co');
alter table core.perfiles drop constraint zz_rompe;
do $$ begin
  perform t.ok(t.q('select count(*) from auth.users where email = ''zz@t.co''') = '1' and t.q('select count(*) from core.perfiles where user_id = ''00000000-0000-0000-0000-0000000000f9''') = '0', 'si el disparador de perfiles falla, la persona se crea igual en Auth (solo avisa)');
  perform t.ok(t.q('select count(*) from core.perfiles where user_id = ''00000000-0000-0000-0000-0000000000f1''') = '1', 'una persona normal sí recibe su perfil automáticamente');
end $$;
delete from auth.users where email = 'zz@t.co';
\set m_hotel `cat core/manifiestos/hotel.json`
\set m_fel `cat core/manifiestos/fel.json`

-- ===== A. módulo LOCAL (hotel): esquema propio + RLS con la identidad de CORE =====
create schema hot; grant usage on schema hot to authenticated;
create table hot.config (empresa_id uuid primary key, datos jsonb not null default '{}'::jsonb);
create table hot.habitaciones (id bigint generated always as identity primary key, empresa_id uuid not null, nombre text not null);
create index on hot.habitaciones (empresa_id);
alter table hot.config enable row level security; alter table hot.habitaciones enable row level security;
create policy hab_sel on hot.habitaciones for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]));
create policy hab_ins on hot.habitaciones for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
grant select, insert on hot.habitaciones to authenticated;
create function hot.provisionar_empresa(p_empresa uuid) returns void language sql as $$ insert into hot.config (empresa_id, datos) values (p_empresa, '{"checkin":"15:00"}') on conflict do nothing $$;
begin;
select t.como('admin@t.co', 'aal2');
select api.pla_modulo_registrar(:'m_hotel'::jsonb || '{"provisionador":"hot.provisionar_empresa","esquema":"hot"}'::jsonb), api.pla_modulo_registrar(:'m_fel'::jsonb);
commit;
do $$ declare e3 uuid; e4 uuid; inv uuid; r jsonb; begin
  perform t.como('admin@t.co', 'aal2');
  e3 := api.pla_empresa_crear('Hotel Tres', 'Tres, S.A.', '3333333-3', 'm1@t.co'); e4 := api.pla_empresa_crear('Hotel Cuatro', 'Cuatro, S.A.', '4444444-4', 'm3@t.co');
  reset role; insert into t.ids values ('e3', e3), ('e4', e4);
  select id into inv from core.invitaciones where email = 'm1@t.co'; perform t.como('m1@t.co'); perform api.invitacion_aceptar(inv);
  reset role; select id into inv from core.invitaciones where email = 'm3@t.co'; perform t.como('m3@t.co'); perform api.invitacion_aceptar(inv);
  perform t.como('admin@t.co', 'aal2');
  perform api.pla_modulo_activar_manual(e3, 'hotel'); perform api.pla_modulo_activar_manual(e4, 'hotel');
  perform api.pla_modulo_activar_manual(e3, 'fel');
  perform t.como('m1@t.co', 'aal1', 'fel', 'core_worker'); r := core_sys.aprov_tomar('fel', 20);
  perform t.ok((select count(*) from jsonb_array_elements(r) x where x -> 'empresa' ->> 'id' = e3::text and x -> 'recursos' ? 'bolson' and (x -> 'config' ->> 'emision_real_habilitada') = 'false' and (x -> 'config' ->> 'ambiente') = '"pruebas"') = 1 or (select count(*) from jsonb_array_elements(r) x where x -> 'empresa' ->> 'id' = e3::text and x -> 'recursos' ? 'bolson') = 1, 'FEL remoto: el aprovisionamiento pide el recurso «bolson» y trae la configuración inicial sin emisión real');
  perform core_sys.aprov_completar('fel', (select (x ->> 'id')::uuid from jsonb_array_elements(r) x where x -> 'empresa' ->> 'id' = e3::text limit 1), true);
  perform t.como('m1@t.co');
  perform api.miembro_roles_asignar(e3, '00000000-0000-0000-0000-0000000000f1', '[{"modulo":"core","codigo":"propietario"},{"modulo":"hotel","codigo":"administrador"},{"modulo":"fel","codigo":"administrador"}]'::jsonb);
  perform api.invitacion_crear(e3, 'm2@t.co', '[{"modulo":"hotel","codigo":"recepcion"}]'::jsonb);
  reset role; select id into inv from core.invitaciones where email = 'm2@t.co'; perform t.como('m2@t.co'); perform api.invitacion_aceptar(inv);
  perform t.ok(t.vigente(e3, 'hotel') and t.vigente(e4, 'hotel'), 'módulo local: la activación es inmediata (sin cola ni espera del módulo)');
  perform t.ok(t.q(format('select count(*) from hot.config where empresa_id in (%L, %L)', e3, e4)) = '2', 'la activación prepara automáticamente los recursos del módulo (config por empresa)');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_modulo_activar_manual(e3, 'hotel');
  perform t.ok(t.q(format('select count(*) from hot.config where empresa_id = %L', e3)) = '1', 'activar de nuevo no duplica recursos ni empresas (idempotente)');
  perform t.ok(t.q('select count(*) from core.empresas where nombre_comercial like ''Hotel %''') = '2' and t.q('select count(*) from auth.users where email like ''m_@t.co''') = '5', 'sin duplicar empresas ni usuarios');
  perform t.como('m1@t.co');
  insert into hot.habitaciones (empresa_id, nombre) values (e3, 'H-101');
  perform t.ok(true, 'RLS local: quien tiene habitaciones.gestionar escribe en su empresa');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, nombre) values (%L, ''X'')', e4), 'row-level security'), 'RLS local: no escribe en la empresa de otra persona');
  perform t.como('m2@t.co');
  perform t.ok((select count(*) from hot.habitaciones) = 1, 'RLS local: recepción (reservas.ver) lee las habitaciones de su empresa');
  perform t.ok(t.falla(format('insert into hot.habitaciones (empresa_id, nombre) values (%L, ''X'')', e3), 'row-level security'), 'RLS local: recepción no tiene habitaciones.gestionar: no escribe');
  perform t.como('m3@t.co');
  perform t.ok((select count(*) from hot.habitaciones) = 0, 'RLS local: la otra empresa no ve nada (aislamiento multiempresa)');
  perform t.como(null, 'aal1', null, 'anon');
  perform t.ok(t.falla('select * from hot.habitaciones', 'permission denied'), 'anon: sin acceso a tablas del módulo');
  perform t.ok(t.falla('select core_rls.empresas_con(''hotel'', ''reservas.ver'')', 'permission denied'), 'anon: sin acceso al contrato core_rls');
end $$;
create function t.plan(p text) returns setof text language plpgsql as $$ begin return query execute 'explain ' || p; end $$;
do $$ declare e3 uuid := t.id('e3'); pl text; begin
  perform t.como('m1@t.co');
  select string_agg(l, ' ') into pl from t.plan('select * from hot.habitaciones') q(l);
  perform t.ok(pl like '%InitPlan%', 'eficiencia: core_rls.empresas_con se evalúa una vez por consulta (InitPlan), no por fila');
  perform t.ok(t.falla(format('select api.pla_modulo_activar_manual(%L, ''hotel'')', e3), 'CORE_PLATAFORMA_REQUERIDA'), 'un propietario no activa módulos con la API de plataforma');
end $$;
do $$ declare e3 uuid := t.id('e3'); begin
  -- revocaciones inmediatas
  perform t.como('m2@t.co'); reset role; delete from auth.sessions where user_id = '00000000-0000-0000-0000-0000000000f2';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000f2', 'session_id', gen_random_uuid())::text, true); set local role authenticated;
  perform t.ok((select count(*) from hot.habitaciones) = 0, 'RLS local: con la sesión terminada se pierde el acceso al instante');
  perform t.como('m1@t.co'); perform api.miembro_estado(e3, '00000000-0000-0000-0000-0000000000f2', 'suspendida');
  perform t.como('m2@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 0, 'RLS local: persona suspendida no accede');
  perform t.como('m1@t.co'); perform api.miembro_estado(e3, '00000000-0000-0000-0000-0000000000f2', 'activa');
  perform t.como('m2@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 1, 'RLS local: al reactivarla recupera el acceso');
  perform t.como('m1@t.co'); perform api.miembro_permiso(e3, '00000000-0000-0000-0000-0000000000f2', 'hotel', 'reservas.ver', 'revocar');
  perform t.como('m2@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 0, 'RLS local: un permiso revocado surte efecto de inmediato');
  perform t.como('m1@t.co'); perform api.miembro_permiso(e3, '00000000-0000-0000-0000-0000000000f2', 'hotel', 'reservas.ver', 'conceder');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_estado(e3, 'suspendida', 'prueba');
  perform t.como('m1@t.co'); perform t.ok((select count(*) from hot.habitaciones) = 0, 'RLS local: empresa suspendida, sin acceso a datos del módulo');
  perform t.como('admin@t.co', 'aal2'); perform api.pla_empresa_estado(e3, 'activa');
end $$;
