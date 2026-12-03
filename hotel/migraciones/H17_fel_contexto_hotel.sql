-- NEXA Hotel · H17: contexto de facturación por HOTEL (sin reserva) para buscar el nombre por NIT/DPI al registrar un huésped.
--   · hot.fel_contexto_hotel(p_hotel): SECURITY INVOKER; el hotel se lee con la RLS de quien llama y los permisos son los MISMOS de hot.fel_contexto
--     (puede_certificar = caja.cobrar; puede_ver = caja.ver | caja.cobrar | reservas.ver) sobre la empresa del hotel.
-- Aditiva e idempotente; no cambia datos, tablas ni políticas. Reversión: hotel/migraciones/H17_reversion.sql.
begin;
do $g$ begin
  if to_regclass('hot.hoteles') is null or to_regprocedure('hot.fel_contexto(bigint)') is null then raise exception 'Detenido: H17 requiere Hotel H09'; end if;
end $g$;
create or replace function hot.fel_contexto_hotel(p_hotel bigint) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare h record;
begin
  select id, empresa_id into h from hot.hoteles where id = p_hotel;
  if h.id is null then raise exception 'HOTEL_NO_EXISTE: hotel no encontrado' using errcode = 'P0002'; end if;
  return jsonb_build_object('empresa_id', h.empresa_id, 'hotel_id', h.id, 'actor', auth.uid(),
    'puede_certificar', core_rls.puede(h.empresa_id, 'hotel', 'caja.cobrar'),
    'puede_ver', core_rls.puede(h.empresa_id, 'hotel', 'caja.ver') or core_rls.puede(h.empresa_id, 'hotel', 'caja.cobrar') or core_rls.puede(h.empresa_id, 'hotel', 'reservas.ver'));
end $$;
revoke all on function hot.fel_contexto_hotel(bigint) from public, anon;
grant execute on function hot.fel_contexto_hotel(bigint) to authenticated;
commit;
