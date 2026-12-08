-- M-Z23 · CANDADO DE PRODUCCIÓN EN LA BASE (Carlos, 8-dic-2026: primera factura real controlada, empresa por empresa). PROPUESTA (local). Aditiva e idempotente; no toca datos, permisos ni RLS.
-- Una operación de Digifact de PRODUCCIÓN (ambiente = 'produccion') solo se crea y solo pasa a «enviando» si, en ese momento:
--   (1) la empresa tiene la emisión real habilitada (empresas.emision_real_habilitada: la enciende SOLO la plataforma con fel_admin_emision, con motivo y auditoría; exige empresa habilitada y régimen verificado), y
--   (2) el tipo de documento está habilitado para certificar de verdad (fel_tipos_dte.certificacion_habilitada; «certificacion_test» NO basta en producción).
-- Las operaciones de TEST no cambian. Apagar la emisión de la empresa detiene en seco los envíos pendientes de producción (lo ya certificado no se toca y se puede anular).
-- Reversión estricta: reversion-M-Z23.sql.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'digifact_operaciones' and column_name = 'ambiente') then raise exception 'M-Z23 requiere M-Z14/M-Z15 (ambiente por operación)'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'empresas' and column_name = 'emision_real_habilitada') then raise exception 'M-Z23 requiere empresas.emision_real_habilitada'; end if;
end $$;
create or replace function public.fel__digifact_produccion_guardia() returns trigger language plpgsql set search_path = '' as $$
declare v_emp boolean; v_tipo text; v_cert boolean;
begin
  if new.ambiente is distinct from 'produccion' then return new; end if;
  if tg_op = 'UPDATE' and not (new.estado = 'enviando' and old.estado is distinct from 'enviando') then return new; end if;
  select e.emision_real_habilitada into v_emp from public.empresas e where e.id = new.empresa_id;
  if v_emp is distinct from true then raise exception 'FEL_PRODUCCION: la empresa no tiene la emisión real habilitada por la plataforma; no se envía nada a producción'; end if;
  select d.tipo_dte, t.certificacion_habilitada into v_tipo, v_cert from public.documentos d join public.fel_tipos_dte t on t.codigo = d.tipo_dte where d.id = new.documento_id and d.empresa_id = new.empresa_id;
  if v_cert is distinct from true then raise exception 'FEL_PRODUCCION: el tipo de documento «%» no está habilitado para certificar en producción (solo en TEST)', coalesce(v_tipo, '?'); end if;
  return new;
end $$;
revoke all on function public.fel__digifact_produccion_guardia() from public, anon, authenticated, service_role;
drop trigger if exists digifact_op_produccion_guardia on public.digifact_operaciones;
create trigger digifact_op_produccion_guardia before insert or update of estado on public.digifact_operaciones for each row execute function public.fel__digifact_produccion_guardia();
