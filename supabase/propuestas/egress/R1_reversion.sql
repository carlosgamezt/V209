-- Reversión de R1: devuelve a cada política de pa_docs su definición guardada en public.pa_rls_respaldo_r1.
begin;
do $$ declare p record; begin
  for p in select * from public.pa_rls_respaldo_r1 loop
    execute format('alter policy %I on public.pa_docs', p.policyname)
      || case when p.qual is not null then format(' using (%s)', p.qual) else '' end
      || case when p.with_check is not null then format(' with check (%s)', p.with_check) else '' end;
  end loop;
  raise notice 'R1 revertida'; end $$;
commit;
