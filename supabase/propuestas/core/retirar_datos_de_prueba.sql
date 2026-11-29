-- NEXA CORE · retiro de los datos de PRUEBA de la verificación real (no automático). Borra SOLO las dos empresas «PRUEBA-…» (y en cascada sus membresías, roles, invitaciones y configuración) y los perfiles de CORE de las dos cuentas de prueba.
-- La auditoría es inmutable y se conserva. Después, borra las dos cuentas en Supabase → Authentication → Users. No toca NEXA, FEL ni personas reales.
begin;
delete from core.empresas where nombre_comercial in ('PRUEBA-A (verificación)', 'PRUEBA-B (verificación)');
delete from core.perfiles where user_id in (select id from auth.users where lower(email) in ('core.prueba.a@example.com', 'core.prueba.b@example.com')) and user_id not in (select auth_id from public.pa_profiles);
commit;
select jsonb_build_object('empresas_de_prueba_restantes', (select count(*) from core.empresas where nombre_comercial like 'PRUEBA-%')) as retiro_datos_de_prueba;
