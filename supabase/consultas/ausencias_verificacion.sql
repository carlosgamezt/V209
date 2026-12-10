-- Verificación de Ausencias STG (v602), solo lectura. Solo conteos y nombres de objetos (el repositorio es público).
select 'tabla_pa_aus' as k, (to_regclass('public.pa_aus') is not null)::text as v
union all select 'tabla_pa_aus_foto', (to_regclass('public.pa_aus_foto') is not null)::text
union all select 'tabla_pa_aus_cfg', (to_regclass('public.pa_aus_cfg') is not null)::text
union all select 'rls_activa', (select count(*)::text from pg_class where relname in ('pa_aus','pa_aus_foto','pa_aus_cfg') and relrowsecurity)
union all select 'politicas', (select count(*)::text from pg_policies where schemaname = 'public' and tablename in ('pa_aus','pa_aus_foto','pa_aus_cfg'))
union all select 'disparadores', (select count(*)::text from pg_trigger where tgname in ('pa_aus_guard_t','pa_aus_foto_guard_t','pa_aus_cfg_guard_t'))
union all select 'disparadores_invoker', (select count(*)::text from pg_proc where proname in ('pa_aus_guard','pa_aus_foto_guard','pa_aus_cfg_guard') and not prosecdef)
union all select 'privilegios_anon', (select count(*)::text from information_schema.role_table_grants where table_name in ('pa_aus','pa_aus_foto','pa_aus_cfg') and grantee = 'anon')
union all select 'privilegio_borrar_app', (select count(*)::text from information_schema.role_table_grants where table_name in ('pa_aus','pa_aus_foto','pa_aus_cfg') and grantee = 'authenticated' and privilege_type like 'DEL%')
union all select 'politicas_pa_docs', (select count(*)::text from pg_policies where schemaname = 'public' and tablename = 'pa_docs')
union all select 'politicas_pa_vac', (select count(*)::text from pg_policies where schemaname = 'public' and tablename in ('pa_vac','pa_vac_col'))
union all select 'reportes', coalesce((select count(*)::text from public.pa_aus), '0');
