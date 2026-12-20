-- Verificación de Vacaciones STG (v594), solo lectura. Solo conteos y nombres de objetos (el repositorio es público).
select 'tabla_pa_vac_col' as k, (to_regclass('public.pa_vac_col') is not null)::text as v
union all select 'tabla_pa_vac', (to_regclass('public.pa_vac') is not null)::text
union all select 'rls_pa_vac_col', coalesce((select relrowsecurity::text from pg_class where oid = to_regclass('public.pa_vac_col')), 'sin tabla')
union all select 'rls_pa_vac', coalesce((select relrowsecurity::text from pg_class where oid = to_regclass('public.pa_vac')), 'sin tabla')
union all select 'politicas', (select count(*)::text from pg_policies where schemaname = 'public' and tablename in ('pa_vac_col','pa_vac'))
union all select 'disparadores', (select count(*)::text from pg_trigger where tgname in ('pa_vac_guard_t','pa_vac_col_guard_t'))
union all select 'disparadores_invoker', (select count(*)::text from pg_proc where proname in ('pa_vac_guard','pa_vac_col_guard') and not prosecdef)
union all select 'privilegios_anon', (select count(*)::text from information_schema.role_table_grants where table_name in ('pa_vac_col','pa_vac') and grantee = 'anon')
union all select 'privilegio_borrar_app', (select count(*)::text from information_schema.role_table_grants where table_name in ('pa_vac_col','pa_vac') and grantee = 'authenticated' and privilege_type like 'DEL%')
union all select 'politicas_pa_docs', (select count(*)::text from pg_policies where schemaname = 'public' and tablename = 'pa_docs')
union all select 'personal_cargado', coalesce((select count(*)::text from public.pa_vac_col), '0')
union all select 'programaciones', coalesce((select count(*)::text from public.pa_vac), '0');
