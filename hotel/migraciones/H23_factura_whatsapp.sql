-- NEXA HOTEL · H23 · factura por WhatsApp desde la reservación (pedido de Carlos 2026-12-14, «nitido publica los cambios»).
-- 1) hot.reservas.fac_whatsapp: si la factura de esta estadía se manda sola por WhatsApp (null = según si el huésped tiene teléfono). La cambia quien ya puede editar la reserva (misma RLS).
-- 2) hot.fel_envios: registro de cada envío por WhatsApp de una factura (como res.fel_envios de Restaurantes). Lo escribe SOLO el servidor (función hotel-fel);
--    lo leen quienes ya ven las facturas del hotel (misma regla que hot.fel_documentos). No se cambia ni se borra.
-- Aditiva e idempotente; no cambia datos ni políticas existentes. Reversión: hotel/migraciones/H23_reversion.sql (conserva los datos).
begin;
alter table hot.reservas add column if not exists fac_whatsapp boolean;
grant update (fac_whatsapp) on hot.reservas to authenticated;
-- 3) hot.politicas.limpieza: interruptor «Limpieza» en Gestión (apagado = las habitaciones pasan directo a Disponible). Misma RLS de politicas.
alter table hot.politicas add column if not exists limpieza boolean not null default true;
grant update (limpieza) on hot.politicas to authenticated;
-- Con Limpieza apagada, check-out y traslado dejan la habitación Disponible (no «limpieza»), y al apagarla se liberan las que estaban por limpiar.
-- SECURITY DEFINER acotado: solo lee la preferencia del mismo hotel y solo pasa «limpieza» → «disponible» en ese hotel (quien apaga o hace check-out puede no leer/escribir esas filas por RLS).
create or replace function hot.limpieza_apagada() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.estado = 'limpieza' and old.estado is distinct from 'limpieza'
     and exists (select 1 from hot.politicas p where p.hotel_id = new.hotel_id and p.limpieza = false) then new.estado := 'disponible'; end if;
  return new;
end $$;
revoke all on function hot.limpieza_apagada() from public, anon, authenticated;
drop trigger if exists habitaciones_limpieza_apagada on hot.habitaciones;
create trigger habitaciones_limpieza_apagada before update of estado on hot.habitaciones for each row execute function hot.limpieza_apagada();
create or replace function hot.politica_limpieza() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.limpieza = false and (tg_op = 'INSERT' or old.limpieza) then
    update hot.habitaciones set estado = 'disponible' where hotel_id = new.hotel_id and empresa_id = new.empresa_id and estado = 'limpieza';
  end if;
  return null;
end $$;
revoke all on function hot.politica_limpieza() from public, anon, authenticated;
drop trigger if exists politicas_limpieza on hot.politicas;
create trigger politicas_limpieza after insert or update of limpieza on hot.politicas for each row execute function hot.politica_limpieza();
create table if not exists hot.fel_envios (
  id bigint generated always as identity primary key, empresa_id uuid not null, reserva_id bigint not null, documento_id uuid not null references hot.fel_documentos (id),
  canal text not null default 'whatsapp' check (canal = 'whatsapp'), telefono text not null check (telefono ~ '^[1-9][0-9]{7,14}$'),
  estado text not null check (estado in ('aceptado', 'rechazado', 'fallido')), codigo text check (codigo is null or length(codigo) <= 60), mensaje_id text check (mensaje_id is null or length(mensaje_id) <= 200),
  automatico boolean not null default false, actor_id uuid, creado_en timestamptz not null default now()
);
create index if not exists fel_envios_doc_idx on hot.fel_envios (documento_id, creado_en desc);
create index if not exists fel_envios_reserva_idx on hot.fel_envios (empresa_id, reserva_id);
alter table hot.fel_envios enable row level security;
do $p$ begin
  if not exists (select 1 from pg_policies where schemaname = 'hot' and tablename = 'fel_envios' and policyname = 'fel_env_sel') then
    create policy fel_env_sel on hot.fel_envios for select to authenticated using (empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.ver'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'caja.cobrar'))::uuid[]) or empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[]));
  end if;
end $p$;
revoke all on hot.fel_envios from public, anon, authenticated;
grant select on hot.fel_envios to authenticated;
create or replace function hot.fel_guardia_envio() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'HOTEL_FEL: el registro de envíos no se cambia ni se borra' using errcode = '42501';
end $$;
revoke all on function hot.fel_guardia_envio() from public, anon, authenticated;
drop trigger if exists fel_envios_guardia on hot.fel_envios;
create trigger fel_envios_guardia before update or delete on hot.fel_envios for each row execute function hot.fel_guardia_envio();
commit;
