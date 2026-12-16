-- Reversión de R12 (Inventario de NEXA Restaurantes). Conserva TODO el registro en el esquema res_respaldo_r12 (no se borra información histórica).
begin;
create schema if not exists res_respaldo_r12;
revoke all on schema res_respaldo_r12 from public, anon, authenticated;
drop trigger if exists lineas_inventario on res.lineas;
do $r$ begin
  if to_regclass('res.inv_movimientos') is not null then execute 'alter table res.inv_movimientos set schema res_respaldo_r12'; end if;
  if to_regclass('res.recetas') is not null then execute 'alter table res.recetas set schema res_respaldo_r12'; end if;
  if to_regclass('res.insumos') is not null then
    if to_regclass('res_respaldo_r12.insumos') is not null then raise exception 'ya hay un respaldo de R12: revísalo antes de revertir otra vez'; end if;
    execute 'alter table res.insumos set schema res_respaldo_r12'; end if;
end $r$;
drop function if exists res.inv_mov(uuid, text, jsonb, text, text);
drop function if exists res.inv_por_linea();
drop function if exists res.inv_ranking(uuid, timestamptz, timestamptz);
drop function if exists res.inv_consumo(uuid, int);
drop function if exists res.validar_insumo() cascade;
drop function if exists res.validar_receta() cascade;
delete from core.rol_permisos where permiso_modulo = 'restaurante' and permiso_codigo = 'inventario.gestionar';
delete from core.permisos where modulo = 'restaurante' and codigo = 'inventario.gestionar';
commit;
