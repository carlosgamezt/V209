-- Reversión de H01 (estructura física). No borra habitaciones ni sus estados: guarda la ubicación asignada en hot.respaldo_h01 y vuelve a H00.
-- En producción no se usa para «apagar» el módulo (eso se hace desactivándolo en CORE); sirve si H01 debe retirarse antes de tener uso.
begin;
create table if not exists hot.respaldo_h01 (respaldado_en timestamptz not null default now(), tabla text not null, fila jsonb not null);
revoke all on hot.respaldo_h01 from public, anon, authenticated;
insert into hot.respaldo_h01 (tabla, fila) select 'hoteles', to_jsonb(x) from hot.hoteles x;
insert into hot.respaldo_h01 (tabla, fila) select 'modulos', to_jsonb(x) from hot.modulos x;
insert into hot.respaldo_h01 (tabla, fila) select 'tipos_habitacion', to_jsonb(x) from hot.tipos_habitacion x;
insert into hot.respaldo_h01 (tabla, fila) select 'habitaciones', jsonb_build_object('id', id, 'hotel_id', hotel_id, 'modulo_id', modulo_id, 'nivel', nivel, 'tipo_id', tipo_id, 'activo', activo) from hot.habitaciones where hotel_id is not null or modulo_id is not null or nivel is not null or tipo_id is not null or not activo;
-- el código vuelve a ser único por empresa solo si no hay códigos repetidos entre hoteles; si los hay, se detiene sin tocar nada
do $$ begin
  if exists (select 1 from hot.habitaciones group by empresa_id, codigo having count(*) > 1) then raise exception 'H01_REVERSION: hay códigos de habitación repetidos entre hoteles; renómbralos antes de revertir'; end if;
end $$;
drop trigger if exists habitaciones_validar on hot.habitaciones; drop function if exists hot.validar_habitacion();
alter table hot.habitaciones drop constraint if exists habitaciones_hotel_fk, drop constraint if exists habitaciones_modulo_fk, drop constraint if exists habitaciones_tipo_fk, drop constraint if exists habitaciones_nivel_ck;
alter table hot.habitaciones drop constraint if exists habitaciones_unidad_ck; drop index if exists hot.habitaciones_codigo_hotel_uq; drop index if exists hot.habitaciones_hotel_idx;
do $$ begin if not exists (select 1 from pg_constraint where conname = 'habitaciones_empresa_id_codigo_key') then alter table hot.habitaciones add constraint habitaciones_empresa_id_codigo_key unique (empresa_id, codigo); end if; end $$;
alter table hot.habitaciones drop column if exists hotel_id, drop column if exists modulo_id, drop column if exists nivel, drop column if exists tipo_id, drop column if exists activo;
drop table if exists hot.tipos_habitacion; drop table if exists hot.modulos; drop table if exists hot.hoteles;
create or replace function hot.proteger_habitacion() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.codigo is distinct from old.codigo or new.tipo is distinct from old.tipo or new.capacidad is distinct from old.capacidad) and not core_rls.puede(old.empresa_id, 'hotel', 'habitaciones.gestionar') then
    raise exception 'HOTEL_SIN_PERMISO: solo quien gestiona habitaciones cambia código, tipo o capacidad (recepción y limpieza solo cambian el estado)' using errcode = '42501';
  end if;
  return new;
end $$;
commit;
