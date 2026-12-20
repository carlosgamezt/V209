-- Verificación de Solicitudes de EPP (v590), solo lectura. Correr con «Consultar Supabase (solo lectura)», archivo epp_verificacion.sql.
select 'tabla_pa_epp' as k, (to_regclass('public.pa_epp') is not null)::text as v
union all select 'rls_activa', coalesce((select relrowsecurity::text from pg_class where oid = to_regclass('public.pa_epp')), 'sin tabla')
union all select 'politicas_pa_epp', (select count(*)::text from pg_policies where schemaname = 'public' and tablename = 'pa_epp')
union all select 'disparador', (select count(*)::text from pg_trigger where tgname = 'pa_epp_guard_t')
union all select 'disparador_invoker', coalesce((select (not prosecdef)::text from pg_proc where proname = 'pa_epp_guard'), 'sin funcion')
union all select 'privilegios_anon', (select count(*)::text from information_schema.role_table_grants where table_name = 'pa_epp' and grantee = 'anon')
union all select 'privilegio_borrar_app', (select count(*)::text from information_schema.role_table_grants where table_name = 'pa_epp' and grantee = 'authenticated' and privilege_type like 'DEL%')
union all select 'politicas_pa_docs', (select count(*)::text from pg_policies where schemaname = 'public' and tablename = 'pa_docs')
union all select 'sucursales_con_perfil', (select count(*)::text from public.pa_profiles where role = 'sucursal')
union all select 'sucursales_perfil_igual_a_usuario', (select count(*)::text from public.pa_profiles p join public.pa_docs d on d.col = 'users' and d.id = p.user_id where p.role = 'sucursal' and p.branch = d.data ->> 'branch' and p.region = d.data ->> 'region');
