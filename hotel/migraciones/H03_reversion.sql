-- Reversión de H03 (estadías). Respalda consumos, eventos y horas de check-in/out en hot.respaldo_h03; no toca reservas ni habitaciones.
begin;
create table if not exists hot.respaldo_h03 (respaldado_en timestamptz not null default now(), tabla text not null, fila jsonb not null);
revoke all on hot.respaldo_h03 from public, anon, authenticated;
insert into hot.respaldo_h03 (tabla, fila) select 'consumos', to_jsonb(x) from hot.consumos x;
insert into hot.respaldo_h03 (tabla, fila) select 'eventos', to_jsonb(x) from hot.eventos x;
insert into hot.respaldo_h03 (tabla, fila) select 'reservas_horas', jsonb_build_object('id', id, 'checkin_en', checkin_en, 'checkout_en', checkout_en) from hot.reservas where checkin_en is not null or checkout_en is not null;
drop function if exists hot.hacer_checkin(bigint, bigint); drop function if exists hot.hacer_checkout(bigint); drop function if exists hot.trasladar(bigint, bigint, text);
drop table if exists hot.consumos; drop table if exists hot.eventos; drop function if exists hot.validar_consumo(); drop function if exists hot.evento_consumo();
alter table hot.reservas drop column if exists checkin_en, drop column if exists checkout_en;
commit;
