-- NEXA CORE · datos de PRUEBA para la verificación real (NO automático; se ejecuta solo con autorización y con CUENTAS DE PRUEBA, nunca con personas reales).
-- Cuentas de prueba (las creas TÚ en Supabase → Authentication → Users → Add user, «Auto Confirm User», con una contraseña que solo tú conoces): core.prueba.a@example.com y core.prueba.b@example.com. No tienen acceso a NEXA.
-- Crea 2 empresas «PRUEBA-…» y deja a cada cuenta como propietaria de UNA. Si las cuentas aún no existen, NO hace nada. Retiro: supabase/propuestas/core/retirar_datos_de_prueba.sql
-- Reversión: delete from core.empresas where nombre_comercial in ('PRUEBA-A (verificación)', 'PRUEBA-B (verificación)');
begin;
do $d$
declare ua uuid; ub uuid; ea uuid; eb uuid; ra uuid;
begin
  select id into ua from auth.users where lower(email) = lower('core.prueba.a@example.com'); select id into ub from auth.users where lower(email) = lower('core.prueba.b@example.com');
  if ua is null or ub is null then raise notice 'Las cuentas de prueba aún no existen en Auth: no se hace nada'; return; end if;
  if exists (select 1 from core.empresas where nombre_comercial in ('PRUEBA-A (verificación)', 'PRUEBA-B (verificación)')) then raise notice 'Los datos de prueba ya existen: no se hace nada'; return; end if;
  if exists (select 1 from public.pa_profiles where auth_id in (ua, ub)) then raise exception 'Las cuentas de prueba no deben ser personas de NEXA'; end if;
  insert into core.perfiles (user_id, nombre) values (ua, 'cuenta de prueba A'), (ub, 'cuenta de prueba B') on conflict (user_id) do nothing;
  select id into ra from core.roles where empresa_id is null and modulo = 'core' and codigo = 'propietario';
  insert into core.empresas (nombre_comercial, creado_por) values ('PRUEBA-A (verificación)', ua) returning id into ea;
  insert into core.empresas (nombre_comercial, creado_por) values ('PRUEBA-B (verificación)', ub) returning id into eb;
  insert into core.membresias (empresa_id, user_id) values (ea, ua), (eb, ub);
  insert into core.membresia_roles (empresa_id, user_id, rol_id) values (ea, ua, ra), (eb, ub, ra);
  insert into core.auditoria (empresa_id, origen, accion, entidad, entidad_id, despues) values (ea, 'sql', 'datos_de_prueba', 'empresa', ea::text, '{}'::jsonb), (eb, 'sql', 'datos_de_prueba', 'empresa', eb::text, '{}'::jsonb);
  raise notice 'EMPRESA_A=% EMPRESA_B=%', ea, eb;
end $d$;
commit;
select jsonb_build_object('EMPRESA_A', (select id from core.empresas where nombre_comercial = 'PRUEBA-A (verificación)'), 'EMPRESA_B', (select id from core.empresas where nombre_comercial = 'PRUEBA-B (verificación)')) as ids_de_prueba;
