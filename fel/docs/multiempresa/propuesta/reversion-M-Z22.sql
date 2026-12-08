-- Reversión de M-Z22: la FPEQ vuelve a «pendiente» y NO se certifica en TEST. Se NIEGA si ya hay documentos FPEQ (no se borra historia ni se dejan documentos de un tipo «pendiente»).
do $$ begin
  if exists (select 1 from public.documentos d where to_jsonb(d) ->> 'tipo_dte' = 'FPEQ') then
    raise exception 'reversion-M-Z22: ya hay documentos de factura de pequeño contribuyente; no se revierte';
  end if;
end $$;
alter table public.fel_tipos_dte disable trigger fel_tipos_dte_no_cambiar;
update public.fel_tipos_dte set certificacion_test = false, disponibilidad = 'pendiente' where codigo = 'FPEQ';
alter table public.fel_tipos_dte enable trigger fel_tipos_dte_no_cambiar;
