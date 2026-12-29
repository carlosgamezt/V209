-- Reversión de R13: al activar Restaurantes solo se crea la configuración básica. No quita la factura ni los ajustes de los restaurantes ya creados.
begin;
create or replace function res.provisionar_empresa(p_empresa uuid) returns void language sql as $$ insert into res.config (empresa_id) values (p_empresa) on conflict (empresa_id) do nothing $$;
revoke all on function res.provisionar_empresa(uuid) from public, anon, authenticated;
commit;
