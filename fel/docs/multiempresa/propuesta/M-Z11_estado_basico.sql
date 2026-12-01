-- M-Z11 · «estado_basico»: lo INDISPENSABLE para abrir la aplicación (establecimientos activos y parámetros de la persona) SIN leer los catálogos completos de clientes y productos. PROPUESTA aplicada solo a nexa-fel-test.
-- Problema medido por lectura del código: `/api/arranque` descartaba clientes y productos de la respuesta, pero la base los leía y agregaba igual (`api.estado_catalogos`). Esta función lee SOLO lo que el arranque usa.
-- Mismo patrón de M-O: SECURITY INVOKER (rige RLS y la empresa de la sesión), search_path vacío, privilegio solo para `authenticated`. Mismos campos y orden que las claves homónimas de `estado_catalogos`.
-- Aditiva: no cambia `estado_catalogos` (que siguen usando Nueva factura, Clientes y Productos). Reversión: reversion-M-Z11.sql.
do $$ begin
  if to_regnamespace('api') is null or to_regprocedure('api.estado_catalogos()') is null or to_regprocedure('public.fel__parametros_lista(text)') is null then raise exception 'M-Z11 requiere M-N y M-O (esquema api y estado_catalogos)'; end if;
end $$;
create or replace function api.estado_basico() returns jsonb language sql stable security invoker set search_path = '' as $$
  with e as (select public.fel__empresa_actual() as id)
  select jsonb_build_object(
    'establecimientos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.codigo_sat), '[]'::jsonb) from (select x.id, x.codigo_sat, x.nombre from public.establecimientos x, e where x.empresa_id = e.id and x.estado = 'activo') t),
    'parametros', public.fel__parametros_lista())
$$;
revoke all on function api.estado_basico() from public, anon;
grant execute on function api.estado_basico() to authenticated;
