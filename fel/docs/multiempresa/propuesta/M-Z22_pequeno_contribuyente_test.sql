-- M-Z22 · FACTURA DE PEQUEÑO CONTRIBUYENTE (FPEQ) certificable en Digifact TEST (Carlos, 8-dic-2026: el primer cliente real es pequeño contribuyente). PROPUESTA (local; se aplica a nexa-fel-test solo con autorización).
-- Único cambio: la FPEQ pasa de «pendiente» a «en_pruebas» y certificacion_test = true (como NCRE, RECI y NDEB). Nunca «de verdad» (certificacion_habilitada sigue false) y la empresa debe habilitarla
-- expresamente (habilitacion_explicita). El documento se arma SIN impuestos y con la frase 3/1 (catálogo del código, catalogo_dte.ts); el emisor debe ser PEQ (SAT FEL_RCP317, lo valida el NUC).
-- Solo datos del catálogo; no toca estructura, permisos ni RLS. Aditiva e idempotente. Reversión estricta: reversion-M-Z22.sql.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fel_tipos_dte' and column_name = 'certificacion_test') then raise exception 'M-Z22 requiere la migración 31 (certificación en TEST por tipo)'; end if;
end $$;
-- El catálogo es inmutable para la aplicación; la migración apaga su protección solo dentro de esta transacción.
alter table public.fel_tipos_dte disable trigger fel_tipos_dte_no_cambiar;
update public.fel_tipos_dte set disponibilidad = 'en_pruebas', certificacion_test = true where codigo = 'FPEQ' and not certificacion_test;
alter table public.fel_tipos_dte enable trigger fel_tipos_dte_no_cambiar;
