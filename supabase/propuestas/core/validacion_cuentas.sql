-- NEXA CORE · cuentas TEMPORALES de la validación real (las usa el flujo core-validacion-real; las contraseñas las genera el flujo al azar y se sustituyen en las marcas __PASS_x__; nunca se guardan ni se imprimen).
-- Crea 4 cuentas de Auth «core.prueba.{a,b,adm,c}@example.com» (correo confirmado, proveedor email) exactamente con la estructura que usa GoTrue. Se niega a tocar a cualquier persona de NEXA. Las retira validacion_retirar.sql.
begin;
do $c$
declare r record; uid uuid;
begin
  if exists (select 1 from auth.users u where lower(u.email) like 'core.prueba.%@example.com') then raise exception 'Ya existen cuentas de prueba: ejecute primero validacion_retirar'; end if;
  if exists (select 1 from public.pa_profiles p join auth.users u on u.id = p.auth_id where lower(u.email) like 'core.prueba.%') then raise exception 'Una cuenta de prueba coincide con una persona de NEXA: se detiene'; end if;
  for r in select * from (values ('core.prueba.a@example.com', '__PASS_A__'), ('core.prueba.b@example.com', '__PASS_B__'), ('core.prueba.adm@example.com', '__PASS_ADM__'), ('core.prueba.c@example.com', '__PASS_C__')) v(email, pass) loop
    uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', r.email, extensions.crypt(r.pass, extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', r.email, 'email_verified', true, 'phone_verified', false), 'email', now(), now(), now());
  end loop;
end $c$;
commit;
select jsonb_build_object('cuentas_de_prueba', (select count(*) from auth.users where lower(email) like 'core.prueba.%@example.com'), 'perfiles_core', (select count(*) from core.perfiles pf join auth.users u on u.id = pf.user_id where lower(u.email) like 'core.prueba.%@example.com')) as validacion_cuentas;
