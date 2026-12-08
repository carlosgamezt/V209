-- M-Z21 · NOTA DE DÉBITO (NDEB) certificable en Digifact TEST (Carlos, 7-dic-2026: «probemos lo demás»). PROPUESTA (local; se aplica a nexa-fel-test solo con autorización).
-- Único cambio: fel_tipos_dte.certificacion_test = true para NDEB, como la NCRE (migración 31) y el RECI (M-Z19). La NDEB ya se construye con la estructura común NCRE/NDEB del NUC
-- (referencia al origen certificado, motivo, frase 9/22 si va después de dos meses) y las guardias de la base ya la cubren (M-Z18: no se anula el origen con nota vigente; una nota no
-- se envía si su origen ya no está vigente). No se habilita fuera de TEST (certificacion_habilitada sigue false) y la empresa debe habilitarla expresamente.
-- Solo datos del catálogo; no toca estructura, permisos ni RLS. Aditiva e idempotente. Reversión estricta: reversion-M-Z21.sql.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fel_tipos_dte' and column_name = 'certificacion_test') then raise exception 'M-Z21 requiere la migración 31 (certificación en TEST por tipo)'; end if;
end $$;
-- El catálogo es inmutable para la aplicación; la migración apaga su protección solo dentro de esta transacción.
alter table public.fel_tipos_dte disable trigger fel_tipos_dte_no_cambiar;
update public.fel_tipos_dte set certificacion_test = true where codigo = 'NDEB' and not certificacion_test;
alter table public.fel_tipos_dte enable trigger fel_tipos_dte_no_cambiar;
