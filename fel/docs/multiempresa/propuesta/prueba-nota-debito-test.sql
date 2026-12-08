-- Prueba de M-Z21 (transacción que se deshace): NDEB certificable en TEST, nunca «de verdad»; FACT, NCRE y RECI siguen; los pendientes no.
\set ON_ERROR_STOP on
begin;
do $$ begin
  assert public.fel_tipos_certificacion_test() @> array['FACT', 'NCRE', 'NDEB', 'RECI'], 'NDEB se puede certificar en TEST: ' || public.fel_tipos_certificacion_test()::text;
  assert not (select certificacion_habilitada from public.fel_tipos_dte where codigo = 'NDEB'), 'NDEB NO se habilita fuera de TEST';
  assert not (public.fel_tipos_certificacion_test() && array['FCAM', 'FPEQ', 'FESP']), 'los pendientes siguen sin certificar';
  assert (select habilitacion_explicita and requiere_origen from public.fel_tipos_dte where codigo = 'NDEB'), 'la NDEB sigue exigiendo habilitación de la empresa y documento de origen';
end $$;
rollback;
select 'PRUEBAS DE M-Z21 OK' as resultado;
