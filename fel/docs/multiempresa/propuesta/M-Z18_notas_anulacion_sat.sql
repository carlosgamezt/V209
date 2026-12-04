-- M-Z18 · Reglas de la SAT entre NOTAS DE CRÉDITO/DÉBITO y ANULACIÓN, en la BASE (vengan de donde vengan las peticiones). PROPUESTA (local; se aplica a nexa-fel-test solo con autorización).
-- Fuente: SAT «Reglas y Validaciones» v2.2 §2.12.1 n.º 2 (no se anula un DTE con una nota de crédito o débito VIGENTE asociada; mensaje FEL_ANU45x) y §3.8.1 n.º 8 (no se emite una nota sobre un documento de origen ANULADO). Ver docs/anulacion-normativa-sat.md, reglas A15 y A21.
-- (1) Guardia sobre documentos: un documento CERTIFICADO no pasa a «anulacion_solicitada» ni a «anulado» si tiene una nota (NCRE/NDEB) vigente o en vuelo que lo referencia.
-- (2) Guardia sobre digifact_operaciones (preparada → enviando, el mismo paso que vigila M-Z16): una nota NO se envía a Digifact si su documento de origen ya no está certificado.
-- SECURITY DEFINER justificado: los disparadores deben leer los documentos de la empresa aunque la RLS de quien actualiza no los muestre; solo leen y nunca escriben; sin EXECUTE para nadie. Aditiva e idempotente. Reversión: reversion-M-Z18.sql.
do $$ begin
  if to_regclass('public.digifact_operaciones') is null or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'documentos' and column_name = 'documento_origen_id') then
    raise exception 'M-Z18 requiere la migración 29 (digifact_operaciones) y la 30 (tipos de documento)';
  end if;
end $$;

create or replace function public.fel__anulacion_sin_nota_guardia() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_nota record;
begin
  if not (old.estado_fiscal = 'certificado' and new.estado_fiscal in ('anulacion_solicitada', 'anulado')) then return new; end if;
  select n.numero_borrador, n.tipo_dte into v_nota from public.documentos n
   where n.empresa_id = new.empresa_id and n.documento_origen_id = new.id and n.tipo_dte in ('NCRE', 'NDEB')
     and (n.estado_fiscal in ('certificado', 'pendiente_certificacion', 'por_verificar', 'anulacion_solicitada')
          or exists (select 1 from public.digifact_operaciones o where o.empresa_id = n.empresa_id and o.documento_id = n.id and o.estado in ('enviando', 'certificada', 'desconocida')))
   limit 1;
  if found then
    raise exception 'FEL_REGLA: Este documento tiene una nota % vigente (borrador %). La SAT no permite anularlo mientras la nota esté vigente: anula primero la nota.', case v_nota.tipo_dte when 'NCRE' then 'de crédito' else 'de débito' end, v_nota.numero_borrador using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists documentos_anulacion_sin_nota on public.documentos;
create trigger documentos_anulacion_sin_nota before update of estado_fiscal on public.documentos for each row execute function public.fel__anulacion_sin_nota_guardia();

create or replace function public.fel__nota_origen_vigente_guardia() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_tipo text; v_origen uuid; v_estado text;
begin
  if not (old.estado = 'preparada' and new.estado = 'enviando') then return new; end if;
  select d.tipo_dte, d.documento_origen_id into v_tipo, v_origen from public.documentos d where d.id = new.documento_id and d.empresa_id = new.empresa_id;
  if v_tipo is null or v_tipo not in ('NCRE', 'NDEB') or v_origen is null then return new; end if;
  select o.estado_fiscal into v_estado from public.documentos o where o.id = v_origen and o.empresa_id = new.empresa_id;
  if v_estado is distinct from 'certificado' then
    raise exception 'FEL_REGLA: El documento de origen ya no está vigente (estado: %). La SAT no admite una nota sobre un documento anulado. No se envió nada a Digifact.', coalesce(v_estado, 'no existe') using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists digifact_op_nota_origen_vigente on public.digifact_operaciones;
create trigger digifact_op_nota_origen_vigente before update of estado on public.digifact_operaciones for each row execute function public.fel__nota_origen_vigente_guardia();

revoke all on function public.fel__anulacion_sin_nota_guardia() from public, anon, authenticated;
revoke all on function public.fel__nota_origen_vigente_guardia() from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  execute 'revoke all on function public.fel__anulacion_sin_nota_guardia() from service_role';
  execute 'revoke all on function public.fel__nota_origen_vigente_guardia() from service_role';
end if; end $$;
