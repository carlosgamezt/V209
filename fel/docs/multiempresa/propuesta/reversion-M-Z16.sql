-- Reversión de M-Z16: retira la guardia y las funciones del límite mensual. Si hay valores recibidos de CORE se RESPALDAN antes en public.respaldo_empresa_limites (solo si existen filas; CORE sigue siendo la fuente y la auditoría «limite.aplicado» queda).
do $$ begin
  if to_regclass('public.empresa_limites') is not null and exists (select 1 from public.empresa_limites) then
    create table if not exists public.respaldo_empresa_limites (empresa_id uuid, certificaciones_mes integer, origen text, actualizado_en timestamptz, respaldado_en timestamptz not null default now());
    alter table public.respaldo_empresa_limites enable row level security;
    revoke all on public.respaldo_empresa_limites from public, anon, authenticated;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute 'revoke all on public.respaldo_empresa_limites from service_role'; end if;
    insert into public.respaldo_empresa_limites (empresa_id, certificaciones_mes, origen, actualizado_en) select empresa_id, certificaciones_mes, origen, actualizado_en from public.empresa_limites;
  end if;
  if to_regclass('public.digifact_operaciones') is not null then drop trigger if exists digifact_op_limite_mensual on public.digifact_operaciones; end if;
end $$;
drop function if exists public.fel_sys_cursor_core_guardar(bigint);
drop function if exists public.fel_sys_cursor_core_leer();
drop table if exists public.core_eventos_cursor;   -- solo un número de posición: se vuelve a leer desde CORE (los eventos de límites son idempotentes)
drop function if exists public.fel_sys_limites_aplicar(uuid, jsonb, text);
drop function if exists public.fel_sys_limite_verificar(uuid);
drop function if exists public.fel_sys_uso_mes(uuid);
drop function if exists public.fel__limite_guardia();
drop function if exists public.fel__uso_mes(uuid);
drop function if exists public.fel__inicio_mes_gt_ms(timestamptz);
drop table if exists public.empresa_limites;
