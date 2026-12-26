-- R1 (PROPUESTA, NO ACTIVA): las políticas de pa_docs evalúan los ayudantes sin argumentos UNA VEZ por consulta.
-- Cambio: pa_role() → (select public.pa_role()) y lo mismo para pa_region, pa_branch, pa_uid, pa_can_del, pa_inv_all, pa_inv_rev.
-- Misma lógica (son STABLE y dependen solo del usuario de la sesión); PostgreSQL los calcula una vez (InitPlan) en vez de por fila.
-- pa_xmode(r) y pa_inv_can(r, b) reciben datos de la fila y se dejan igual.
-- Respaldo de las definiciones en public.pa_rls_respaldo_r1; reversión: R1_reversion.sql. Una transacción; idempotente (no envuelve dos veces).
begin;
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
commit;
