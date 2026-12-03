-- Reversión de H07: vuelve a permitir dar de alta hoteles y módulos a quien tenga «habitaciones.gestionar» en la empresa. No borra datos.
begin;
drop policy if exists hoteles_ins on hot.hoteles;
create policy hoteles_ins on hot.hoteles for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
drop policy if exists modulos_ins on hot.modulos;
create policy modulos_ins on hot.modulos for insert to authenticated with check (core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
drop function if exists hot.es_creador();
commit;
