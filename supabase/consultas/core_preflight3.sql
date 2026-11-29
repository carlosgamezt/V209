-- NEXA CORE · comprobación previa 3 (solo lectura; nombres y tipos, sin datos): estructura de Auth para cuentas de prueba, uso de privilegios en funciones de NEXA y destinatarios de las políticas.
select jsonb_pretty(jsonb_build_object(
 'auth_users_columnas', (select jsonb_agg(jsonb_build_object('c', attname, 't', format_type(atttypid, atttypmod), 'nn', attnotnull, 'd', pg_get_expr(d.adbin, d.adrelid)) order by attnum) from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'auth.users'::regclass and attnum > 0 and not attisdropped),
 'auth_identities_columnas', (select jsonb_agg(jsonb_build_object('c', attname, 't', format_type(atttypid, atttypmod), 'nn', attnotnull, 'd', pg_get_expr(d.adbin, d.adrelid)) order by attnum) from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'auth.identities'::regclass and attnum > 0 and not attisdropped),
 'funciones_crypto', (select jsonb_agg(n.nspname || '.' || p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname in ('crypt', 'gen_salt') ),
 'funciones_public_que_usan_privilegios_a_retirar', (select coalesce(jsonb_agg(p.proname order by p.proname), '[]'::jsonb) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) ~* ('trunc' || 'ate|cre' || 'ate +trigger|references|vacuum|analyze')),
 'politicas_por_destinatario', (select coalesce(jsonb_object_agg(r, n), '{}'::jsonb) from (select unnest(roles)::text r, count(*) n from pg_policies where schemaname = 'public' group by 1) x),
 'politicas_para_anon_o_public', (select coalesce(jsonb_agg(tablename || ':' || policyname), '[]'::jsonb) from pg_policies where schemaname = 'public' and (roles && array['anon'::name, 'public'::name])),
 'mfa_factores_existentes', (select count(*) from auth.mfa_factors),
 'sesiones_vivas', (select count(*) from auth.sessions where not_after is null or not_after > now())
)) as core_preflight3;
