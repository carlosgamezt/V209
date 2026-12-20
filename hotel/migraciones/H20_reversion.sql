-- Reversión de H20. Vuelve hot.huespedes_nombres a solo (id, nombre) y el guardián de documentos a su forma de H09.
-- Conserva las columnas parte y concepto y todas las facturas (no se borra información). La regla «una factura por reserva» solo se restaura si ninguna reserva tiene más de una;
-- si ya hay reservas con varias facturas, se deja el índice por (reserva, parte) y se avisa.
begin;
drop function if exists hot.huespedes_nombres(bigint[]);
create function hot.huespedes_nombres(p_ids bigint[]) returns table (id bigint, nombre text) language sql stable security definer set search_path = '' as $$
  select h.id, h.nombre from hot.huespedes h where h.id = any (p_ids) and h.empresa_id = any (core_rls.empresas_con('hotel', 'caja.ver'))
$$;
revoke all on function hot.huespedes_nombres(bigint[]) from public, anon;
grant execute on function hot.huespedes_nombres(bigint[]) to authenticated;
create or replace function hot.fel_guardia_documento() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'HOTEL_FEL: los documentos fiscales no se borran' using errcode = '42501'; end if;
  if old.estado_fiscal = 'certificado' then raise exception 'HOTEL_FEL: un documento certificado no cambia' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.hotel_id, new.reserva_id, new.ambiente) is distinct from (old.id, old.empresa_id, old.hotel_id, old.reserva_id, old.ambiente) then raise exception 'HOTEL_FEL: el documento no cambia de reserva' using errcode = '42501'; end if;
  if (new.receptor, new.lineas, new.total) is distinct from (old.receptor, old.lineas, old.total)
     and exists (select 1 from hot.fel_operaciones o where o.documento_id = old.id and o.estado in ('enviando', 'certificada', 'desconocida')) then
    raise exception 'HOTEL_FEL: el documento ya se envió a Digifact; no se modifica' using errcode = '42501';
  end if;
  new.actualizado_en := now();
  return new;
end $$;
revoke all on function hot.fel_guardia_documento() from public, anon, authenticated;
do $r$ begin
  if exists (select 1 from hot.fel_documentos group by reserva_id having count(*) > 1) then
    raise notice 'H20: hay reservas con varias facturas; se conserva el índice por (reserva, parte)';
  elsif not exists (select 1 from pg_constraint where conrelid = 'hot.fel_documentos'::regclass and conname = 'fel_documentos_reserva_id_key') then
    alter table hot.fel_documentos add constraint fel_documentos_reserva_id_key unique (reserva_id);
  end if;
end $r$;
commit;
