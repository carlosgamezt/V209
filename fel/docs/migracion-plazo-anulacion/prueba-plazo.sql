-- Prueba de la migración del plazo de anulación (docs/migracion-plazo-anulacion): solo inserta cinco filas de `plataforma_parametros`. Superusuario con `set role`; todo se deshace.
-- Comprueba: las cinco claves y sus valores; son internas (sin clase: jamás salen de la base hacia un cliente); `authenticated`/`anon` no leen la tabla; nexa_app la lee (el servidor lee el plazo en cada petición) y no escribe;
-- idempotencia (aplicar dos veces no duplica ni cambia un valor ya ajustado por el operador).
\set ON_ERROR_STOP on
begin;
do $$ declare c text; esperado jsonb := '{"anulacion_plazo_aplicar":1,"anulacion_iva_modo":1,"anulacion_margen_dias":0,"anulacion_margen_seg":30,"anulacion_cf_dias":1}';
begin
  for c in select jsonb_object_keys(esperado) loop
    assert (select valor::int from public.plataforma_parametros where clave = c) = (esperado ->> c)::int, c || ': valor de omisión del código';
    assert public.fel__parametro_clase(c) is null, c || ': sin clase = interno (no sale de la base)';
  end loop;
  assert (select count(*) from public.plataforma_parametros where clave like 'anulacion\_%') = 5, 'exactamente cinco filas';
  update public.plataforma_parametros set valor = 2 where clave = 'anulacion_iva_modo';
end $$;
\i docs/migracion-plazo-anulacion/20261129000100_fel_parametros_plazo_anulacion.sql
do $$ begin
  assert (select count(*) from public.plataforma_parametros where clave like 'anulacion\_%') = 5, 'reaplicar no duplica';
  assert (select valor::int from public.plataforma_parametros where clave = 'anulacion_iva_modo') = 2, 'reaplicar NO pisa un valor que el operador ya ajustó';
  assert not has_table_privilege('authenticated', 'public.plataforma_parametros', 'select') and not has_table_privilege('anon', 'public.plataforma_parametros', 'select'), 'la tabla no se lee desde la Data API';
  assert has_table_privilege('nexa_app', 'public.plataforma_parametros', 'select'), 'el servidor (nexa_app) lee el plazo en cada petición';
  assert not has_table_privilege('nexa_app', 'public.plataforma_parametros', 'insert') and not has_table_privilege('nexa_app', 'public.plataforma_parametros', 'delete'), 'nexa_app no inserta ni borra parámetros';
end $$;
select 'PRUEBAS DEL PLAZO DE ANULACION OK';
rollback;
