-- Detalle de solo lectura de la auditoria global: roles de las politicas abiertas, funciones que anon puede ejecutar y uso del almacen publico (solo conteos).
select json_build_object(
  'politicas_abiertas_por_rol', (select json_agg(x) from (select array_to_string(roles, ',') roles, count(*) n,
       json_agg(distinct schemaname||'.'||tablename) filter (where schemaname <> 'fel') fuera_de_fel
       from pg_policies where trim(coalesce(qual,'')) = 'true' or trim(coalesce(with_check,'')) = 'true' group by 1) x),
  'pa_push_politicas', (select json_agg(policyname||':'||cmd||':'||array_to_string(roles, ',')||':'||coalesce(qual,'')||' / '||coalesce(with_check,'')) from pg_policies where tablename = 'pa_push'),
  'supervision_politicas', (select json_agg(tablename||':'||policyname||':'||cmd||':'||array_to_string(roles, ',')) from pg_policies where tablename like 'supervision%'),
  'funciones_anon', (select json_agg(n.nspname||'.'||p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where has_function_privilege('anon', p.oid, 'EXECUTE') and n.nspname in ('api','core','core_rls','core_sys','fel','fel_api','gastos','hot','public')),
  'evidencias_objetos', (select count(*) from storage.objects where bucket_id = 'evidencias'),
  'evidencias_mb', (select round(coalesce(sum((metadata->>'size')::bigint),0)/1048576.0,1) from storage.objects where bucket_id = 'evidencias'),
  'evidencias_ultimo', (select max(created_at)::date from storage.objects where bucket_id = 'evidencias'),
  'evidencias_tipos', (select json_object_agg(t, n) from (select coalesce(metadata->>'mimetype','?') t, count(*) n from storage.objects where bucket_id = 'evidencias' group by 1) y),
  'politicas_storage', (select json_agg(policyname||':'||cmd||':'||array_to_string(roles, ',')) from pg_policies where schemaname = 'storage'),
  'roles_con_login', (select json_agg(rolname order by rolname) from pg_roles where rolcanlogin and rolname not like 'supabase%' and rolname not like 'pg_%')
) as detalle;
