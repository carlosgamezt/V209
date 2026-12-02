-- Reversión de M-Z15: quita NOT NULL y restablece el privilegio UPDATE de tabla completa del rol de la aplicación (como lo dejó M-E). Los valores registrados se CONSERVAN.
do $$ begin
  if to_regclass('public.digifact_operaciones') is not null then
    alter table public.digifact_operaciones alter column proveedor drop not null, alter column ambiente drop not null;
    if exists (select 1 from pg_roles where rolname = 'nexa_app') then grant update on public.digifact_operaciones to nexa_app; end if;
  end if;
end $$;
