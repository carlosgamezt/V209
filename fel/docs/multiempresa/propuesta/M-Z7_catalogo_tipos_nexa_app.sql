-- M-Z7 · PREPARAR una factura en Digifact da HTTP 500 (SQLSTATE 42501 «permission denied for table fel_tipos_dte») en el proyecto hospedado.
-- Causa exacta: al PREPARAR, la función de usuarios (rol nexa_app) inserta una fila en digifact_operaciones; el disparador fel_digifact_tipo_guard_t (fel_operacion_tipo_guard, SECURITY INVOKER) lee
-- public.documentos JOIN public.fel_tipos_dte con los privilegios de QUIEN INSERTA (nexa_app), y ese rol no tenía ningún privilegio sobre fel_tipos_dte (la migración 30 la dejó solo para «authenticated» y la lista de tablas de M-E es anterior).
-- Corrección MÍNIMA: SELECT sobre ese catálogo (global, sin empresa y no secreto: tipos de documento DTE y si su certificación está habilitada) y su política de lectura para nexa_app. Nada de INSERT/UPDATE/DELETE, ningún bypass de RLS,
-- ninguna otra tabla. Reversión: reversion-M-Z7.sql.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'nexa_app') then raise exception 'M-Z7 requiere M-E (rol nexa_app)'; end if;
  if to_regclass('public.fel_tipos_dte') is null then raise exception 'M-Z7 requiere la migración 30 (fel_tipos_dte)'; end if;
end $$;
grant select on public.fel_tipos_dte to nexa_app;
drop policy if exists fel_tipos_dte_nexa_app on public.fel_tipos_dte;
create policy fel_tipos_dte_nexa_app on public.fel_tipos_dte for select to nexa_app using (true);   -- catálogo global: no hay columna de empresa que acotar
