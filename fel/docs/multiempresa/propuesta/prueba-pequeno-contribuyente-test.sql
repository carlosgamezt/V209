-- Prueba de M-Z22 (transacción que se deshace): FPEQ certificable en TEST, nunca «de verdad»; los demás siguen; FCAM y FESP no.
\set ON_ERROR_STOP on
begin;
do $$ begin
  assert public.fel_tipos_certificacion_test() @> array['FACT', 'NCRE', 'NDEB', 'RECI', 'FPEQ'], 'FPEQ se puede certificar en TEST: ' || public.fel_tipos_certificacion_test()::text;
  assert (select disponibilidad = 'en_pruebas' and not certificacion_habilitada from public.fel_tipos_dte where codigo = 'FPEQ'), 'FPEQ en pruebas y NO habilitada fuera de TEST';
  assert not (public.fel_tipos_certificacion_test() && array['FCAM', 'FESP']), 'los pendientes siguen sin certificar';
  assert (select habilitacion_explicita and not requiere_origen from public.fel_tipos_dte where codigo = 'FPEQ'), 'la FPEQ exige habilitación de la empresa y no lleva documento de origen';
end $$;
rollback;
select 'PRUEBAS DE M-Z22 OK' as resultado;
