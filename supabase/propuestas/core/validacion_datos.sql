-- NEXA CORE · datos TEMPORALES de la validación real: dos empresas «VALIDACION-A/B» (cada cuenta propietaria de una) y la cuenta «adm» como administrador maestro de plataforma (solo mientras dure la validación). Las retira validacion_retirar.sql.
begin;
do $d$
declare ua uuid; ub uuid; uadm uuid; ea uuid; eb uuid; rp uuid;
begin
  select id into ua from auth.users where lower(email) = 'core.prueba.a@example.com'; select id into ub from auth.users where lower(email) = 'core.prueba.b@example.com'; select id into uadm from auth.users where lower(email) = 'core.prueba.adm@example.com';
  if ua is null or ub is null or uadm is null then raise exception 'Faltan las cuentas de prueba: ejecute primero validacion_cuentas'; end if;
  if exists (select 1 from public.pa_profiles where auth_id in (ua, ub, uadm)) then raise exception 'Una cuenta de prueba es una persona de NEXA: se detiene'; end if;
  insert into core.perfiles (user_id, nombre) values (ua, 'prueba a'), (ub, 'prueba b'), (uadm, 'prueba adm') on conflict (user_id) do nothing;
  select id into rp from core.roles where empresa_id is null and modulo = 'core' and codigo = 'propietario';
  insert into core.empresas (nombre_comercial, creado_por) values ('VALIDACION-A', ua) returning id into ea;
  insert into core.empresas (nombre_comercial, creado_por) values ('VALIDACION-B', ub) returning id into eb;
  insert into core.membresias (empresa_id, user_id) values (ea, ua), (eb, ub);
  insert into core.membresia_roles (empresa_id, user_id, rol_id) values (ea, ua, rp), (eb, ub, rp);
  insert into core.plataforma_admins (user_id, nivel) values (uadm, 'maestro') on conflict (user_id) do update set nivel = 'maestro', activo = true;
  insert into core.auditoria (empresa_id, origen, accion, entidad, entidad_id, despues) values (ea, 'sql', 'validacion_datos_creados', 'empresa', ea::text, '{}'::jsonb), (eb, 'sql', 'validacion_datos_creados', 'empresa', eb::text, '{}'::jsonb);
end $d$;
commit;
select jsonb_build_object('empresas_de_prueba', (select count(*) from core.empresas where nombre_comercial like 'VALIDACION-%'), 'admins_de_plataforma_de_prueba', (select count(*) from core.plataforma_admins a join auth.users u on u.id = a.user_id where lower(u.email) like 'core.prueba.%')) as validacion_datos;
