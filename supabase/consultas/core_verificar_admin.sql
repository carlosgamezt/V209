-- NEXA CORE · comprobación (solo lectura) de que el identificador autorizado corresponde a la cuenta del propietario: perfil de NEXA (sin la lista de sucursales) y coincidencia del correo con el login.
select jsonb_pretty(jsonb_build_object(
 'perfil', (select to_jsonb(p) - 'assigned' - 'auth_id' from public.pa_profiles p where p.auth_id = '4049acab-9e63-4b37-8fa7-ae40d26fbdc3'),
 'existe_en_auth', exists (select 1 from auth.users where id = '4049acab-9e63-4b37-8fa7-ae40d26fbdc3'),
 'correo_empieza_por_el_login', (select lower(u.email) like lower(coalesce(to_jsonb(p) ->> 'login', p.user_id)) || '@%' from public.pa_profiles p join auth.users u on u.id = p.auth_id where p.auth_id = '4049acab-9e63-4b37-8fa7-ae40d26fbdc3'),
 'columnas_de_pa_profiles', (select jsonb_agg(attname order by attnum) from pg_attribute where attrelid = 'public.pa_profiles'::regclass and attnum > 0 and not attisdropped),
 'admins_de_nexa', (select count(*) from public.pa_profiles where role = 'admin'),
 'coincidencias_login_carlosgamez', (select count(*) from public.pa_profiles p where lower(coalesce(to_jsonb(p) ->> 'login', '')) = 'carlosgamez' or lower(p.user_id) = 'carlosgamez')
)) as core_verificar_admin;
