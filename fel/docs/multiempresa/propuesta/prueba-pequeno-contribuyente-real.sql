-- Prueba de M-Z24 (transacción que se deshace): FPEQ certificable de verdad; los demás tipos no cambian.
begin;
do $$ begin
  assert (select disponibilidad = 'implementado' and certificacion_habilitada and certificacion_test from public.fel_tipos_dte where codigo = 'FPEQ'), 'FPEQ implementada y habilitada';
  assert (select habilitacion_explicita from public.fel_tipos_dte where codigo = 'FPEQ'), 'la FPEQ sigue exigiendo que la empresa la habilite';
  assert (select array_agg(codigo order by codigo) from public.fel_tipos_dte where certificacion_habilitada) = array['FACT', 'FPEQ'], 'solo FACT y FPEQ se certifican de verdad';
  assert (select disponibilidad from public.fel_tipos_dte where codigo = 'FCAM') = 'pendiente' and (select disponibilidad from public.fel_tipos_dte where codigo = 'NDEB') = 'en_pruebas', 'los demás no cambian';
  raise notice 'PRUEBAS DE M-Z24 OK';
end $$;
rollback;
