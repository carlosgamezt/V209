-- Reversión de M-Z21: la NDEB vuelve a NO certificarse en TEST. Se NIEGA si ya hay una operación de Digifact de una NDEB (no se borra historia).
do $$ begin
  if exists (select 1 from public.digifact_operaciones o join public.documentos d on d.id = o.documento_id and d.empresa_id = o.empresa_id where to_jsonb(d) ->> 'tipo_dte' = 'NDEB') then
    raise exception 'reversion-M-Z21: ya hay operaciones de Digifact de notas de débito; no se revierte';
  end if;
end $$;
alter table public.fel_tipos_dte disable trigger fel_tipos_dte_no_cambiar;
update public.fel_tipos_dte set certificacion_test = false where codigo = 'NDEB';
alter table public.fel_tipos_dte enable trigger fel_tipos_dte_no_cambiar;
