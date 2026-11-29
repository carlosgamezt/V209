-- Reversión de la PROPUESTA 32 (los privilegios y la política de nexa_app/nexa_sys desaparecen con las funciones y la tabla). Se NIEGA si ya existe alguna anulación (no se pierde historia fiscal): en ese caso conservar la tabla y desactivar el interruptor FEL_DIGIFACT_ANULACION.
do $$ begin
  if to_regclass('public.digifact_anulaciones') is not null and exists (select 1 from public.digifact_anulaciones) then
    raise exception 'REVERSIÓN 32 NEGADA: hay anulaciones registradas; no se borra historia fiscal' using errcode = 'P0001'; end if;
end $$;
drop function if exists public.fel_sys_digifact_anulacion_cerrar(uuid, uuid, text[], text, jsonb, bigint, integer);
drop function if exists public.fel_sys_digifact_anulacion_iniciar(uuid, uuid, uuid, uuid, text, text, text, text, uuid, bigint);
drop table if exists public.digifact_anulaciones;
drop function if exists public.fel_digifact_anul_guarda();
