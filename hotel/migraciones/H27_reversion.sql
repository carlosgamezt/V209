-- Reversión de H27: las empresas nuevas ya no entran solas a la factura de PRUEBAS. La lista se vacía (hotel-fel vuelve a usar solo HOTEL_FEL_EMPRESA); no toca facturas ni reservas.
begin;
create or replace function hot.provisionar_empresa(p_empresa uuid) returns void language sql as $$ insert into hot.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing $$;
revoke all on function hot.provisionar_empresa(uuid) from public, anon, authenticated;
drop table if exists hot.fel_habilitadas;
commit;
