-- Reversión de R02: quita la función de historial y el ayudante de NIT. Conserva la columna her.negocios.fel_nit (dato, no se borra).
begin;
drop function if exists api.her_facturas();
drop function if exists her.nit_norm(text);
commit;
