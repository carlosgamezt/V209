-- Reversión de H05 (tarifas, políticas y reportes). Respalda tarifas, temporadas y políticas en hot.respaldo_h05 y vuelve a H04.
-- Las reservas no cambian: guardan su total al crearse.
begin;
create table if not exists hot.respaldo_h05 (respaldado_en timestamptz not null default now(), tabla text not null, fila jsonb not null);
revoke all on hot.respaldo_h05 from public, anon, authenticated;
insert into hot.respaldo_h05 (tabla, fila) select 'politicas', to_jsonb(x) from hot.politicas x;
insert into hot.respaldo_h05 (tabla, fila) select 'temporadas', to_jsonb(x) from hot.temporadas x;
insert into hot.respaldo_h05 (tabla, fila) select 'tarifas', to_jsonb(x) from hot.tarifas x;
drop function if exists hot.importar_hotel(uuid, jsonb, boolean); drop function if exists hot.reporte_caja(bigint, date, date); drop function if exists hot.reporte_por_tipo(bigint, date, date);
drop function if exists hot.reporte_resumen(bigint, date, date); drop function if exists hot.reporte_ocupacion(bigint, date, date);
drop function if exists hot.permiso_reporte(bigint, date, date, text); drop function if exists hot.cotizar(bigint, date, date);
drop policy if exists hoteles_sel_caja on hot.hoteles; drop policy if exists hab_sel_caja on hot.habitaciones;
drop table if exists hot.tarifas; drop table if exists hot.temporadas; drop table if exists hot.politicas;
drop function if exists hot.validar_tarifa(); drop function if exists hot.validar_politica(); drop function if exists hot.validar_temporada();
drop index if exists hot.movimientos_hotel_fecha_idx;
commit;
