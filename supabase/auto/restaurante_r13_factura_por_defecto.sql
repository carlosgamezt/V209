-- NEXA Restaurantes R13 (29-dic-2026, pedido de Carlos: «Siempre agrega factura al crear las empresas» y «también el envío por WhatsApp»): al activar Restaurantes para una empresa NUEVA
-- queda habilitada la factura de PRUEBAS (Digifact TEST, nunca producción) y encendido el envío automático por WhatsApp (se puede apagar en Ajustes).
-- No cambia los restaurantes que ya existen: conserva sus filas y sus ajustes. Aditiva e idempotente. Reversión: restaurante/migraciones/R13_reversion.sql.
begin;
set local lock_timeout = '5s';
do $g$ begin
  if to_regclass('res.fel_habilitadas') is null then raise exception 'Detenido: R13 requiere Restaurantes R03'; end if;
end $g$;
create temp table _r13 on commit drop as select (select md5(coalesce(string_agg(empresa_id::text || datos::text, '|' order by empresa_id), '')) from res.config) as cfg, (select count(*) from res.fel_habilitadas) as hab;
create or replace function res.provisionar_empresa(p_empresa uuid) returns void language sql as $$
  with nueva as (insert into res.config (empresa_id, datos) values (p_empresa, '{"propina":10,"cocina":[10,15],"barra":[4,7],"whatsapp":true}'::jsonb) on conflict (empresa_id) do nothing returning empresa_id)
  insert into res.fel_habilitadas (empresa_id, nota) select empresa_id, 'Al activar NEXA Restaurantes (factura de PRUEBAS)' from nueva on conflict (empresa_id) do nothing; $$;
revoke all on function res.provisionar_empresa(uuid) from public, anon, authenticated;
do $v$ begin
  if (select cfg from _r13) is distinct from (select md5(coalesce(string_agg(empresa_id::text || datos::text, '|' order by empresa_id), '')) from res.config) then raise exception 'DESHECHO: cambió la configuración de un restaurante existente'; end if;
  if (select hab from _r13) <> (select count(*) from res.fel_habilitadas) then raise exception 'DESHECHO: cambió la lista de restaurantes existentes'; end if;
  if has_function_privilege('authenticated', 'res.provisionar_empresa(uuid)', 'execute') then raise exception 'DESHECHO: provisionar_empresa ejecutable por personas'; end if;
end $v$;
commit;
select jsonb_build_object('paso', 'restaurante_r13_factura_por_defecto', 'restaurantes', (select count(*) from res.config), 'con_factura_pruebas', (select count(*) from res.fel_habilitadas)) as restaurante_r13;
