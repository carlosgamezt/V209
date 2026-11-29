-- NEXA CORE · RETIRO de todo lo creado por la validación real (idempotente). Borra SOLO: las cuentas «core.prueba.*@example.com» (y su perfil, membresías, factores MFA y sesiones), las empresas «VALIDACION-*», el administrador de prueba, el módulo de prueba «zzprueba» y sus claves/pases/concesiones/eventos.
-- La auditoría es inmutable y se conserva (queda el rastro de la validación). Nunca toca a una persona de NEXA (se comprueba) ni a ninguna otra empresa o módulo.
begin;
create temp table _v on commit drop as select u.id from auth.users u where lower(u.email) like 'core.prueba.%@example.com' and u.id not in (select auth_id from public.pa_profiles);
create temp table _ve on commit drop as select e.id from core.empresas e where e.nombre_comercial like 'VALIDACION-%';
delete from core.concesiones where empresa_id in (select id from _ve) or user_id in (select id from _v) or modulo = 'zzprueba';
delete from core.pases where empresa_id in (select id from _ve) or user_id in (select id from _v) or modulo = 'zzprueba';
delete from core.eventos where empresa_id in (select id from _ve) or modulo = 'zzprueba';
delete from core.nonces where modulo = 'zzprueba';
delete from core.modulo_claves where modulo = 'zzprueba';
delete from core.aprovisionamientos where empresa_id in (select id from _ve) or modulo = 'zzprueba';
delete from core.empresas where id in (select id from _ve);
delete from core.eventos_consumo where modulo = 'zzprueba';
delete from core.evento_tipos where modulo = 'zzprueba';
delete from core.modulos where codigo = 'zzprueba';
delete from core.plataforma_admins where user_id in (select id from _v);
delete from core.perfiles where user_id in (select id from _v);
delete from auth.users where id in (select id from _v);
commit;
select jsonb_build_object('cuentas_restantes', (select count(*) from auth.users where lower(email) like 'core.prueba.%@example.com'), 'empresas_restantes', (select count(*) from core.empresas where nombre_comercial like 'VALIDACION-%'),
  'modulo_prueba_restante', (select count(*) from core.modulos where codigo = 'zzprueba'), 'admins_de_prueba_restantes', (select count(*) from core.plataforma_admins a join auth.users u on u.id = a.user_id where lower(u.email) like 'core.prueba.%'),
  'claves_restantes', (select count(*) from core.modulo_claves where modulo = 'zzprueba'), 'perfiles_restantes', (select count(*) from core.perfiles pf join auth.users u on u.id = pf.user_id where lower(u.email) like 'core.prueba.%')) as validacion_retiro;
