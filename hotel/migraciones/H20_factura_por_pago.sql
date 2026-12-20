-- NEXA HOTEL · H20 · una factura por cada pago (decisión de Carlos 2026-12-05) y datos de facturación del huésped para caja.
-- 1) hot.fel_documentos: varias facturas por reserva (parte 1, 2, 3…) con su concepto («Hospedaje 1 noche · hasta la noche del 06/12»). Las existentes quedan como parte 1.
--    La regla «una factura por reserva» pasa a «una por reserva y parte»; las garantías del motor (una operación que bloquea por documento, lo certificado no cambia) siguen igual.
-- 2) hot.huespedes_nombres devuelve además nit, nit_nombre y correo, SOLO a quien cobra en caja (caja.cobrar): el cajero no lee hot.huespedes y por eso su check-in salía «Consumidor final».
--    Sigue siendo SECURITY DEFINER por la misma razón de H04 (solo nombre para caja.ver); no expone documento ni teléfono.
-- Aditiva e idempotente; no cambia políticas RLS ni datos. Reversión: hotel/migraciones/H20_reversion.sql.
begin;
alter table hot.fel_documentos add column if not exists parte smallint not null default 1;
alter table hot.fel_documentos add column if not exists concepto text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'hot.fel_documentos'::regclass and conname = 'fel_documentos_parte_ck') then
    alter table hot.fel_documentos add constraint fel_documentos_parte_ck check (parte between 1 and 99 and (concepto is null or length(concepto) between 1 and 160));
  end if;
end $c$;
create unique index if not exists fel_documentos_reserva_parte_uq on hot.fel_documentos (reserva_id, parte);
alter table hot.fel_documentos drop constraint if exists fel_documentos_reserva_id_key;
create index if not exists fel_documentos_reserva_idx on hot.fel_documentos (empresa_id, reserva_id);
-- el guardián también protege la parte y el concepto de un documento enviado o certificado
create or replace function hot.fel_guardia_documento() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'HOTEL_FEL: los documentos fiscales no se borran' using errcode = '42501'; end if;
  if old.estado_fiscal = 'certificado' then raise exception 'HOTEL_FEL: un documento certificado no cambia' using errcode = '42501'; end if;
  if (new.id, new.empresa_id, new.hotel_id, new.reserva_id, new.ambiente, new.parte) is distinct from (old.id, old.empresa_id, old.hotel_id, old.reserva_id, old.ambiente, old.parte) then raise exception 'HOTEL_FEL: el documento no cambia de reserva' using errcode = '42501'; end if;
  if (new.receptor, new.lineas, new.total, new.concepto) is distinct from (old.receptor, old.lineas, old.total, old.concepto)
     and exists (select 1 from hot.fel_operaciones o where o.documento_id = old.id and o.estado in ('enviando', 'certificada', 'desconocida')) then
    raise exception 'HOTEL_FEL: el documento ya se envió a Digifact; no se modifica' using errcode = '42501';
  end if;
  new.actualizado_en := now();
  return new;
end $$;
revoke all on function hot.fel_guardia_documento() from public, anon, authenticated;
-- nombres para caja (H04) + datos para facturar solo con caja.cobrar
drop function if exists hot.huespedes_nombres(bigint[]);
create function hot.huespedes_nombres(p_ids bigint[]) returns table (id bigint, nombre text, nit text, nit_nombre text, correo text) language sql stable security definer set search_path = '' as $$
  select h.id, h.nombre,
         case when h.empresa_id = any (core_rls.empresas_con('hotel', 'caja.cobrar')) then h.nit end,
         case when h.empresa_id = any (core_rls.empresas_con('hotel', 'caja.cobrar')) then h.nit_nombre end,
         case when h.empresa_id = any (core_rls.empresas_con('hotel', 'caja.cobrar')) then h.correo end
    from hot.huespedes h where h.id = any (p_ids) and h.empresa_id = any (core_rls.empresas_con('hotel', 'caja.ver'))
$$;
revoke all on function hot.huespedes_nombres(bigint[]) from public, anon;
grant execute on function hot.huespedes_nombres(bigint[]) to authenticated;
commit;
