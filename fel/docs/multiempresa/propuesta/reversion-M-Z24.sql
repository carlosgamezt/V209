-- Reversión de M-Z24: la FPEQ vuelve a «en_pruebas» (solo TEST). Se NIEGA si ya hay operaciones de PRODUCCIÓN de FPEQ (no se deja historia real de un tipo que ya no se certifica).
do $$ begin
  if exists (select 1 from public.digifact_operaciones o join public.documentos d on d.id = o.documento_id where o.ambiente = 'produccion' and to_jsonb(d) ->> 'tipo_dte' = 'FPEQ') then
    raise exception 'reversion-M-Z24: ya hay facturas de pequeño contribuyente en producción; no se revierte';
  end if;
end $$;
alter table public.fel_tipos_dte disable trigger fel_tipos_dte_no_cambiar;
update public.fel_tipos_dte set certificacion_habilitada = false, disponibilidad = 'en_pruebas' where codigo = 'FPEQ';
alter table public.fel_tipos_dte enable trigger fel_tipos_dte_no_cambiar;
