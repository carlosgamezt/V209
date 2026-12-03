-- Reversión de H12: el alta de hoteles vuelve a ser solo del creador (regla de H07) y se retiran las funciones del PIN. No borra datos:
-- hot.pines_quitar y hot.pin_creador se conservan (solo huellas) y los hoteles quitados siguen inactivos (el creador puede reactivarlos).
begin;
drop policy if exists hoteles_ins on hot.hoteles;
create policy hoteles_ins on hot.hoteles for insert to authenticated with check (hot.es_creador() and core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
drop function if exists hot.hotel_quitar(bigint, text);
drop function if exists hot.pin_quitar_generar(bigint, text);
drop function if exists hot.pin_creador_fijar(text, text);
drop function if exists hot.pin_creador_estado();
drop function if exists hot.pin_creador_ok(text);
commit;
