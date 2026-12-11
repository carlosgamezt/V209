-- Reversión de M-Z29: se retiran las dos funciones (las facturas vuelven al formato por defecto «H · Corporativa»). La tabla se retira SOLO si está vacía; con filas se conserva tal cual.
drop function if exists api.formato_factura_guardar(jsonb);
drop function if exists api.formato_factura();
do $$ begin
  if to_regclass('public.empresa_formato_factura') is not null then
    if not exists (select 1 from public.empresa_formato_factura) then drop table public.empresa_formato_factura;
    else raise notice 'reversión M-Z29: empresa_formato_factura tiene filas y SE CONSERVA'; end if;
  end if;
end $$;
