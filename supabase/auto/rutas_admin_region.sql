-- RUTAS Y GASTOS · EL ADMINISTRADOR CONSULTA LAS RUTAS DE UNA REGIÓN (v711). Solo AGREGA una función de lectura; se puede correr más de una vez.
--   No cambia la tabla pa_rutas, sus datos ni sus políticas: cada supervisor sigue viendo y guardando SOLO lo suyo.
-- Por qué SECURITY DEFINER: si se ampliara la política de lectura, las pantallas anteriores (que leen la tabla sin filtrar por autor)
--   mezclarían las rutas de otros con las del administrador. La función comprueba el rol ella misma, solo lee y no devuelve borradores.
-- Reversión: drop function if exists public.pa_rutas_region(text, text);
create or replace function public.pa_rutas_region(p_region text, p_desde text)
returns table (id bigint, mes text, region text, user_name text, filas jsonb, montos jsonb, total numeric, updated_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.mes, r.region, r.user_name, r.filas, r.montos, r.total, r.updated_at
  from public.pa_rutas r
  where public.pa_role() = 'admin' and r.region = p_region and r.mes >= p_desde
    and (jsonb_array_length(r.filas) > 0 or r.total > 0)
  order by r.mes, r.id limit 200
$$;
revoke all on function public.pa_rutas_region(text, text) from public, anon;
grant execute on function public.pa_rutas_region(text, text) to authenticated;
notify pgrst, 'reload schema';
