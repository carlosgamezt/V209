-- M-Z17 · NCRE en Digifact TEST alojado: la aplicación (nexa_app) y el sistema (nexa_sys) pueden LEER qué tipos se certifican en TEST (fel_tipos_certificacion_test, migración 31).
-- Sin este permiso el servidor alojado no podía leer la lista (solo service_role la tenía), la tomaba vacía y la NCRE quedaba sin botón de certificar aunque la base la permite.
-- Alcance mínimo: devuelve solo códigos de tipo de documento (catálogo común, sin datos de ninguna empresa). No cambia la función ni su guardián. Aditiva e idempotente. Reversión: reversion-M-Z17.sql.
do $$ begin
  if to_regprocedure('public.fel_tipos_certificacion_test()') is null then raise exception 'M-Z17 requiere la migración 31 (fel_tipos_certificacion_test)'; end if;
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then execute 'grant execute on function public.fel_tipos_certificacion_test() to nexa_app'; end if;
  if exists (select 1 from pg_roles where rolname = 'nexa_sys') then execute 'grant execute on function public.fel_tipos_certificacion_test() to nexa_sys'; end if;
end $$;
