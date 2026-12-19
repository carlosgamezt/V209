-- C2 (consumo) = R1 en versión para el flujo automático: las políticas de pa_docs calculan el rol, la región, la sucursal, etc.
-- UNA vez por consulta y no una vez por fila (pa_role() → (select public.pa_role())). Misma lógica; texto de R1_rls_una_vez_por_consulta.sql.
-- Una transacción que se DESHACE por completo si, con los perfiles REALES, cambia algo de esto para cualquier perfil:
--   (1) las filas que ve en pa_docs (todas las colecciones); (2) qué planes y metadatos puede actualizar; (3) qué planes puede borrar;
--   (4) en qué región/sucursal/tipo puede crear un plan. Las pruebas de escritura se hacen en subtransacciones que se deshacen.
-- Reversión: supabase/propuestas/egress/R1_reversion.sql (usa el respaldo public.pa_rls_respaldo_r1).
begin;
set local statement_timeout = '15min';
create temp table c2_foto (fase text, perfil uuid, prueba text, objeto text, res int) on commit drop;
grant insert on c2_foto to authenticated;  -- tabla temporal de la propia transacción (se borra al terminar)
create or replace function pg_temp.c2_intento(p_sql text) returns int language plpgsql as $f$
declare n int := 0;
begin
  begin
    execute p_sql; get diagnostics n = row_count; raise exception using errcode = 'P0001', message = 'deshacer';
  exception when sqlstate 'P0001' then null; when others then n := -1; end;
  return n;
end $f$;
create or replace function pg_temp.c2_fotografiar(p_fase text) returns void language plpgsql as $f$
declare p record; d record; vis text;
begin
  for p in select auth_id from public.pa_profiles where auth_id is not null loop
    execute 'set local role authenticated';
    perform set_config('request.jwt.claim.sub', p.auth_id::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', p.auth_id, 'role', 'authenticated')::text, true);
    select md5(coalesce(string_agg(col || '|' || id, ',' order by col, id), '')) into vis from public.pa_docs;
    insert into c2_foto values (p_fase, p.auth_id, 'lee', vis, 0);
    execute 'set local role authenticated';
    for d in select col, id from public.pa_docs where col in ('plans', 'meta') loop
      insert into c2_foto values (p_fase, p.auth_id, 'actualiza', d.col || '|' || d.id,
        pg_temp.c2_intento(format('update public.pa_docs set updated_at = updated_at where col = %L and id = %L', d.col, d.id)));
    end loop;
    for d in select id from public.pa_docs where col = 'plans' loop
      insert into c2_foto values (p_fase, p.auth_id, 'borra', d.id,
        pg_temp.c2_intento(format('delete from public.pa_docs where col = ''plans'' and id = %L', d.id)));
    end loop;
    execute 'reset role';
  end loop;
end $f$;
-- (4) crear: una combinación por región/sucursal/tipo existente, con el contenido mínimo del plan (sin actividades)
create or replace function pg_temp.c2_crear(p_fase text) returns void language plpgsql as $f$
declare p record; k record;
begin
  for p in select auth_id from public.pa_profiles where auth_id is not null loop
    for k in select distinct data ->> 'region' as r, data ->> 'branch' as b, data ->> 'type' as t from public.pa_docs where col = 'plans' loop
      execute 'set local role authenticated';
      perform set_config('request.jwt.claim.sub', p.auth_id::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', p.auth_id, 'role', 'authenticated')::text, true);
      insert into c2_foto values (p_fase, p.auth_id, 'crea', coalesce(k.r, '-') || '|' || coalesce(k.b, '-') || '|' || coalesce(k.t, '-'),
        pg_temp.c2_intento(format('insert into public.pa_docs (col, id, data) values (''plans'', ''zz_c2_prueba'', %L::jsonb)',
          jsonb_strip_nulls(jsonb_build_object('id', 'zz_c2_prueba', 'region', k.r, 'branch', k.b, 'type', k.t, 'status', 'En proceso', 'acts', '[]'::jsonb)))));
      execute 'reset role';
    end loop;
  end loop;
end $f$;
select pg_temp.c2_fotografiar('antes'); select pg_temp.c2_crear('antes');
-- Cambio R1 (toma un bloqueo exclusivo breve de pa_docs: si no lo obtiene en 10 s, se deshace todo y no cambia nada)
set local lock_timeout = '10s';
lock table public.pa_docs in access exclusive mode;
set local lock_timeout = 0;
create table if not exists public.pa_rls_respaldo_r1 (policyname text primary key, cmd text, qual text, with_check text, guardado timestamptz default now());
alter table public.pa_rls_respaldo_r1 enable row level security;
revoke all on public.pa_rls_respaldo_r1 from public;
do $$
declare p record; q text; w text; re constant text := '(?<!select )(?<!select public\.)\m(pa_role|pa_region|pa_branch|pa_uid|pa_can_del|pa_inv_all|pa_inv_rev)\(\)';
begin
  for p in select policyname, cmd, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'pa_docs' loop
    insert into public.pa_rls_respaldo_r1 (policyname, cmd, qual, with_check) values (p.policyname, p.cmd, p.qual, p.with_check) on conflict (policyname) do nothing;
    q := regexp_replace(p.qual, re, '(select public.\1())', 'gi');
    w := regexp_replace(p.with_check, re, '(select public.\1())', 'gi');
    if q is distinct from p.qual or w is distinct from p.with_check then
      execute format('alter policy %I on public.pa_docs', p.policyname)
        || case when q is not null then format(' using (%s)', q) else '' end
        || case when w is not null then format(' with check (%s)', w) else '' end;
    end if;
  end loop;
  raise notice 'R1 OK: % políticas revisadas', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'pa_docs');
end $$;
select pg_temp.c2_fotografiar('despues'); select pg_temp.c2_crear('despues');
do $v$ declare dif int; n int; envueltas int; begin
  select count(*) into n from c2_foto where fase = 'antes';
  select count(*) into dif from (select * from c2_foto where fase = 'antes') a full join (select * from c2_foto where fase = 'despues') b
    on a.perfil = b.perfil and a.prueba = b.prueba and a.objeto = b.objeto
    where a.perfil is null or b.perfil is null or a.res is distinct from b.res;
  if dif <> 0 then raise exception 'C2 DESHECHA: cambia lo que ve o puede hacer algún perfil real (% casos de %)', dif, n; end if;
  select count(*) into envueltas from pg_policies where schemaname = 'public' and tablename = 'pa_docs' and coalesce(qual, '') || coalesce(with_check, '') ~* 'SELECT (public\.)?pa_role\(\) AS pa_role';
  raise notice 'C2 OK: % comprobaciones idénticas con % perfiles reales; % políticas con el rol calculado una vez', n, (select count(distinct perfil) from c2_foto), envueltas;
end $v$;
select json_build_object('paso', 'C2 politicas una vez por consulta', 'comprobaciones', (select count(*) from c2_foto where fase = 'antes'),
  'perfiles', (select count(distinct perfil) from c2_foto), 'politicas', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'pa_docs')) as c2;
commit;
