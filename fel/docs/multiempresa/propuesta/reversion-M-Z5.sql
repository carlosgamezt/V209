-- Reversión de M-Z5: devuelve a la clase 'sin_emisor_aal1' (la de M-Z2) las funciones api.* que M-Z5 pasó a aal2 real. Solo toca funciones cuyo texto lleve exactamente la llamada que M-Z5 escribe; las clasificadas con fel__exigir_aal2() NO se tocan.
do $$
declare r record; v_def text; n int := 0;
begin
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'api'::regnamespace and p.prokind = 'f' and p.proname in ('operacion_resolver', 'operacion_desconocida') order by p.proname loop
    v_def := pg_get_functiondef(r.oid);
    if v_def like '%perform public.fel__exigir_nivel(''aal2'');%' then
      execute replace(v_def, 'perform public.fel__exigir_nivel(''aal2'');', 'perform public.fel__exigir_nivel(''sin_emisor_aal1'');'); n := n + 1;
    end if;
  end loop;
  raise notice 'M-Z5 revertida: % funciones vuelven a sin_emisor_aal1', n;
end $$;
