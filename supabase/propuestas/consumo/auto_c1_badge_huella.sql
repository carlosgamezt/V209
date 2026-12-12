-- C1 (consumo): «huella» barata de lo que usa el aviso de pendientes (tarea nexa-badge, cada 15 min).
-- La función recordatorios-de-nexa la compara con la última corrida completa y, si nada cambió, no recalcula ni reenvía
-- (los contadores serían idénticos). Aditivo e idempotente: una tabla de una fila y una función de solo lectura, ambas solo para service_role.
-- Sin esta migración la función sigue como hoy (si la llamada falla, hace la corrida completa). Reversión: C1_reversion.sql.
begin;
create table if not exists public.nexa_badge_estado (
  id int primary key default 1 check (id = 1),
  huella text not null,
  corrida timestamptz not null default now()
);
alter table public.nexa_badge_estado enable row level security;
revoke all on public.nexa_badge_estado from public, anon, authenticated;
grant select, insert, update on public.nexa_badge_estado to service_role;

-- Cambia cuando cambia cualquier dato que entra en el contador: planes, usuarios, configuración (pa_docs por colección:
-- cantidad + última modificación), descargas registradas y suscripciones push. Lee solo columnas pequeñas (sin abrir el JSON).
create or replace function public.nexa_badge_huella() returns text
language sql stable security invoker set search_path = '' as $f$
  select md5(concat_ws('|',
    (select string_agg(col || ':' || n || ':' || m, ',' order by col) from (
        select col, count(*) as n, coalesce(max(updated_at)::text, '-') as m from public.pa_docs where col in ('plans', 'users', 'meta') group by col) x),
    (select count(*) || ':' || coalesce(max(id), 0) from public.pa_descargas),
    (select count(*) || ':' || coalesce(md5(string_agg(user_id::text || endpoint, ',' order by user_id::text, endpoint)), '-') from public.pa_push)))
$f$;
revoke all on function public.nexa_badge_huella() from public, anon, authenticated;
grant execute on function public.nexa_badge_huella() to service_role;
select json_build_object('paso', 'C1 huella del aviso de pendientes',
  'anon_puede_ejecutar', has_function_privilege('anon', 'public.nexa_badge_huella()', 'execute'),
  'authenticated_puede_ejecutar', has_function_privilege('authenticated', 'public.nexa_badge_huella()', 'execute'),
  'authenticated_lee_estado', has_table_privilege('authenticated', 'public.nexa_badge_estado', 'select'),
  'huella_ok', length(public.nexa_badge_huella()) = 32) as c1;
commit;
