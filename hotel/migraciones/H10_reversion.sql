-- Reversión de H10: vuelve a dejar el alta de módulos solo al creador (regla de H07). No borra datos.
begin;
drop policy if exists modulos_ins on hot.modulos;
create policy modulos_ins on hot.modulos for insert to authenticated with check (hot.es_creador() and core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
commit;
