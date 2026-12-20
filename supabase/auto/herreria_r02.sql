-- NEXA Herrería R02 (11-dic-2026, Carlos: «necesito tener el historial también de esas facturas»).
-- La pestaña «Facturas» de Herrería lee el historial REAL de NEXA FEL (esquema fel de CORE) de la empresa del negocio: facturas certificadas,
-- notas y anuladas, incluidas las que se emitieron directo en NEXA FEL antes de la app. Una sola fuente de verdad: aquí no se copia nada,
-- no se certifica ni se anula (eso lo hace NEXA FEL, con el mismo motor ya probado); cada factura se abre en nexa-fel.pages.dev/#/f/<id>.
-- Enlace negocio → empresa de FEL por NIT (her.negocios.fel_nit; el de Herrería La Bendición es el del emisor en fel/produccion/empresas/damian.json).
-- Solo dueño (y el creador); el ayudante no ve dinero. SECURITY DEFINER con search_path vacío como el resto de api.her_* (her y fel no están expuestos).
-- Aditiva e idempotente; no toca tablas de FEL (solo lectura). Reversión: herreria/R02_reversion.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '100s';

alter table her.negocios add column if not exists fel_nit text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'negocios_fel_nit_chk' and conrelid = 'her.negocios'::regclass) then
    alter table her.negocios add constraint negocios_fel_nit_chk check (fel_nit is null or fel_nit ~ '^[0-9]{1,15}-?[0-9K]$');
  end if;
end $c$;
update her.negocios set fel_nit = '117461059' where nombre = 'Herrería La Bendición' and fel_nit is null;

-- NIT comparable: solo dígitos y K, sin ceros a la izquierda (el usuario de Digifact rellena con ceros; el DTE no).
create or replace function her.nit_norm(p text) returns text language sql immutable set search_path = '' as $$
  select nullif(ltrim(regexp_replace(upper(coalesce(p, '')), '[^0-9K]', '', 'g'), '0'), '')
$$;

-- Historial de documentos certificados de la empresa de FEL del negocio (máx. 500, más recientes primero) con sus líneas,
-- y a qué pedido o venta de Herrería corresponde cada uno (por serie y número anotados).
create or replace function api.her_facturas() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare ng bigint := her.dueno(); v_nit text; emp uuid; nemp int;
begin
  select n.fel_nit into v_nit from her.negocios n where n.id = ng;
  if v_nit is null then return jsonb_build_object('enlazada', false, 'motivo', 'sin_nit', 'facturas', '[]'::jsonb); end if;
  if to_regclass('fel.documentos') is null then return jsonb_build_object('enlazada', false, 'motivo', 'sin_fel', 'facturas', '[]'::jsonb); end if;
  select min(e.id::text)::uuid, count(*) into emp, nemp from fel.empresas e where her.nit_norm(e.nit) = her.nit_norm(v_nit);
  if nemp <> 1 then return jsonb_build_object('enlazada', false, 'motivo', 'sin_empresa', 'facturas', '[]'::jsonb); end if;
  return jsonb_build_object('enlazada', true, 'facturas', coalesce((
    select jsonb_agg(f order by f ->> 'orden' desc) from (
      select jsonb_build_object(
        'id', d.id, 'tipo', d.tipo_dte, 'serie', d.serie, 'numero', d.numero_fiscal, 'autorizacion', d.autorizacion_sat,
        'orden', to_char(coalesce(d.certificacion_verificada_en, d.creado_en), 'YYYYMMDDHH24MISS'),
        'fecha', (coalesce(d.certificacion_verificada_en, d.creado_en) at time zone 'America/Guatemala')::date,
        'estado', d.estado_fiscal, 'total', d.total,
        'anulada', (d.anulado_en at time zone 'America/Guatemala')::date, 'motivo', d.anulacion_motivo,
        'origen', d.documento_origen_id,
        'nit', coalesce(nullif(d.cliente_snapshot ->> 'numero_identificacion', ''), 'CF'),
        'nombre', coalesce(nullif(d.cliente_snapshot ->> 'nombre', ''), 'CONSUMIDOR FINAL'),
        'lineas', coalesce((select jsonb_agg(jsonb_build_object('d', l.descripcion, 'c', l.cantidad, 'p', l.precio_unitario) order by l.orden)
                            from fel.documento_lineas l where l.documento_id = d.id and l.empresa_id = emp), '[]'::jsonb),
        'pedido', (select p.numero from her.pedidos p where p.negocio_id = ng and p.fel_serie = upper(d.serie) and p.fel_numero = d.numero_fiscal limit 1),
        'venta', (select v.id from her.ventas v where v.negocio_id = ng and v.fel_serie = upper(d.serie) and v.fel_numero = d.numero_fiscal limit 1)) as f
      from fel.documentos d
      where d.empresa_id = emp and d.autorizacion_sat is not null and d.estado_fiscal in ('certificado', 'anulacion_solicitada', 'anulado')
      order by coalesce(d.certificacion_verificada_en, d.creado_en) desc limit 500) s), '[]'::jsonb));
end $$;

revoke all on function her.nit_norm(text) from public, anon, authenticated;
revoke all on function api.her_facturas() from public, anon;
grant execute on function api.her_facturas() to authenticated;

do $v$ begin
  if has_schema_privilege('authenticated', 'her', 'usage') or has_schema_privilege('anon', 'her', 'usage') then raise exception 'DESHECHO: el esquema her quedó expuesto'; end if;
  if has_function_privilege('anon', 'api.her_facturas()', 'execute') then raise exception 'DESHECHO: anon puede leer facturas'; end if;
  if not has_function_privilege('authenticated', 'api.her_facturas()', 'execute') then raise exception 'DESHECHO: falta el permiso de facturas'; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname like 'her\_%'
             and (not p.prosecdef or p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))) then raise exception 'DESHECHO: función her sin definer o search_path'; end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'her' and c.relkind = 'r' and not c.relrowsecurity) then raise exception 'DESHECHO: tabla de her sin RLS'; end if;
end $v$;
select jsonb_build_object('paso', 'herreria_r02',
  'funciones', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'api' and p.proname like 'her\_%'),
  'negocios_con_nit', (select count(*) from her.negocios where fel_nit is not null),
  'empresa_fel_encontrada', case when to_regclass('fel.empresas') is null then null else
     (select count(*) from fel.empresas e join her.negocios n on her.nit_norm(e.nit) = her.nit_norm(n.fel_nit)) end,
  'documentos_certificados', case when to_regclass('fel.documentos') is null then null else
     (select count(*) from fel.documentos d join fel.empresas e on e.id = d.empresa_id join her.negocios n on her.nit_norm(e.nit) = her.nit_norm(n.fel_nit)
      where d.autorizacion_sat is not null and d.estado_fiscal in ('certificado', 'anulacion_solicitada', 'anulado')) end)::text as herreria_r02;
commit;
