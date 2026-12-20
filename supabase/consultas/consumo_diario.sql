-- Monitoreo diario del consumo de Supabase (SOLO LECTURA; una sola sentencia; sin datos personales).
-- Se ejecuta con el flujo «Consultar Supabase (solo lectura)» (archivo: consumo_diario.sql).
-- Contadores acumulados (pg_stat_statements, pg_stat_user_tables, pg_stat_database): el informe diario compara con la corrida anterior para obtener el consumo del día.
-- Ventanas de 24 h (cron, pg_net, sesiones, archivos): ya son del día.
select json_build_object(
  'tomado_utc', now(),
  'base_mb', round(pg_database_size(current_database()) / 1048576.0, 1),
  'pgss_desde', (select stats_reset from extensions.pg_stat_statements_info),
  'pgss_total', (select json_build_object('consultas', sum(calls), 'ms', round(sum(total_exec_time)), 'filas', sum(rows), 'bloques_leidos', sum(shared_blks_hit + shared_blks_read)) from extensions.pg_stat_statements),
  'pgss_por_rol', (select json_agg(x) from (select r.rolname as rol, sum(s.calls) as consultas, round(sum(s.total_exec_time)) as ms, sum(s.rows) as filas from extensions.pg_stat_statements s join pg_roles r on r.oid = s.userid group by 1 order by 2 desc) x),
  'pgss_top_llamadas', (select json_agg(x) from (select s.queryid::text as id, r.rolname as rol, s.calls as consultas, round(s.total_exec_time) as ms, round(s.mean_exec_time::numeric, 2) as ms_medio, s.rows as filas, left(regexp_replace(s.query, '\s+', ' ', 'g'), 220) as sql from extensions.pg_stat_statements s join pg_roles r on r.oid = s.userid order by s.calls desc limit 25) x),
  'pgss_top_tiempo', (select json_agg(x) from (select s.queryid::text as id, r.rolname as rol, s.calls as consultas, round(s.total_exec_time) as ms, round(s.mean_exec_time::numeric, 2) as ms_medio, s.rows as filas, left(regexp_replace(s.query, '\s+', ' ', 'g'), 220) as sql from extensions.pg_stat_statements s join pg_roles r on r.oid = s.userid order by s.total_exec_time desc limit 15) x),
  'pgss_top_filas', (select json_agg(x) from (select s.queryid::text as id, r.rolname as rol, s.calls as consultas, s.rows as filas, left(regexp_replace(s.query, '\s+', ' ', 'g'), 220) as sql from extensions.pg_stat_statements s join pg_roles r on r.oid = s.userid order by s.rows desc limit 15) x),
  'tablas', (select json_agg(x) from (select schemaname || '.' || relname as tabla, seq_scan, seq_tup_read, idx_scan, idx_tup_fetch, n_tup_ins as ins, n_tup_upd as upd, n_tup_del as del, n_live_tup as filas, round(pg_total_relation_size(relid) / 1048576.0, 2) as mb from pg_stat_user_tables where schemaname not in ('cron', 'net', 'supabase_migrations', 'vault', 'pgsodium') order by coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0) desc limit 30) x),
  'base_contadores', (select json_build_object('transacciones', xact_commit + xact_rollback, 'filas_devueltas', tup_returned, 'filas_traidas', tup_fetched, 'ins', tup_inserted, 'upd', tup_updated, 'del', tup_deleted, 'desde', stats_reset) from pg_stat_database where datname = current_database()),
  'cron_24h', (select json_agg(x) from (select j.jobid, j.jobname, j.schedule, j.active, count(d.runid) as corridas, count(d.runid) filter (where d.status <> 'succeeded') as fallidas, round(avg(extract(epoch from d.end_time - d.start_time))::numeric, 2) as seg_medio from cron.job j left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '24 hours' group by 1, 2, 3, 4 order by 1) x),
  'pg_net_24h', (select json_agg(x) from (select status_code, count(*) as respuestas, round(sum(coalesce(octet_length(content), 0)) / 1024.0, 1) as kb from net._http_response where created > now() - interval '24 hours' group by 1 order by 2 desc) x),
  'realtime_suscripciones', (select json_agg(x) from (select entity::text as tabla, count(*) as suscripciones from realtime.subscription group by 1 order by 2 desc) x),
  'realtime_publicacion', (select json_agg(schemaname || '.' || tablename) from pg_publication_tables where pubname = 'supabase_realtime'),
  'auth_24h', (select json_build_object(
      'usuarios_con_ingreso', (select count(*) from auth.users where last_sign_in_at > now() - interval '24 hours'),
      'sesiones_activas', (select count(*) from auth.sessions where coalesce(refreshed_at, updated_at, created_at) > now() - interval '24 hours'),
      'sesiones_nuevas', (select count(*) from auth.sessions where created_at > now() - interval '24 hours'),
      'renovaciones_token', (select count(*) from auth.refresh_tokens where created_at > now() - interval '24 hours'))),
  'storage', (select json_agg(x) from (select bucket_id as cubeta, count(*) as archivos, round(sum(coalesce((metadata ->> 'size')::bigint, 0)) / 1048576.0, 1) as mb, count(*) filter (where created_at > now() - interval '24 hours') as nuevos_24h from storage.objects group by 1 order by 3 desc) x),
  'conexiones', (select json_agg(x) from (select usename as usuario, coalesce(nullif(application_name, ''), '-') as aplicacion, count(*) as conexiones, count(*) filter (where state = 'active') as activas from pg_stat_activity where datname = current_database() group by 1, 2 order by 3 desc limit 15) x)
) as consumo;
