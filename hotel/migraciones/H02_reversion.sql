-- Reversión de H02 (huéspedes y reservas). Guarda TODAS las filas en hot.respaldo_h02 antes de retirar las tablas; no toca habitaciones ni H01.
-- En producción el módulo se apaga desactivándolo en CORE; esto solo sirve si H02 debe retirarse antes de tener uso real.
begin;
create table if not exists hot.respaldo_h02 (respaldado_en timestamptz not null default now(), tabla text not null, fila jsonb not null);
revoke all on hot.respaldo_h02 from public, anon, authenticated;
insert into hot.respaldo_h02 (tabla, fila) select 'huespedes', to_jsonb(x) from hot.huespedes x;
insert into hot.respaldo_h02 (tabla, fila) select 'reservas', to_jsonb(x) from hot.reservas x;
drop function if exists hot.habitaciones_libres(bigint, date, date, int);
drop table if exists hot.reservas; drop table if exists hot.huespedes; drop function if exists hot.validar_reserva();
commit;
