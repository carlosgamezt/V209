-- M-Z5 · operacion_resolver y operacion_desconocida exigen aal2 REAL para TODOS los roles (decisión del propietario: impacto fiscal).
-- Contexto: M-Z2 marcó con la clase 'sin_emisor_aal1' a las funciones api.* cuyo paso interno exige `fiscal.certificar` y que no son de emisión (hoy: operacion_resolver y operacion_desconocida). Esa clase solo excluía al emisor con aal1 y dejaba el resto como estaba
-- (esas funciones NO exigían ningún nivel de autenticación antes de M-Z2: bastaba el permiso). Aquí pasan a la clase 'aal2' (aal2 real, siempre; ni la reforzada por correo ni la excepción del emisor valen).
-- Solo cambia el texto de esas funciones (CREATE OR REPLACE conserva privilegios); ninguna política RLS ni tabla cambia. Reversión: reversion-M-Z5.sql (las devuelve a 'sin_emisor_aal1').
do $$
declare r record; v_def text; n int := 0;
begin
  if to_regprocedure('public.fel__exigir_nivel(text)') is null then raise exception 'M-Z5 requiere M-Z2 (fel__exigir_nivel)'; end if;
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'api'::regnamespace and p.prokind = 'f' order by p.proname loop
    v_def := pg_get_functiondef(r.oid);
    if v_def like '%perform public.fel__exigir_nivel(''sin_emisor_aal1'');%' then
      execute replace(v_def, 'perform public.fel__exigir_nivel(''sin_emisor_aal1'');', 'perform public.fel__exigir_nivel(''aal2'');'); n := n + 1;
    end if;
  end loop;
  raise notice 'M-Z5: % funciones api.* pasan a aal2 real', n;
end $$;
