-- M-Z24 · FACTURA DE PEQUEÑO CONTRIBUYENTE (FPEQ) certificable DE VERDAD (Carlos, 8-dic-2026: el primer cliente real, Damián, es pequeño contribuyente;
-- se acordó que su primera factura real sea de prueba, de bajo valor, sin esperar un usuario TEST de pequeño contribuyente).
-- Único cambio: la FPEQ pasa de «en_pruebas» a «implementado» con certificacion_habilitada = true (como FACT). Sigue exigiendo que cada empresa la habilite
-- expresamente (habilitacion_explicita) y que el emisor sea PEQ (SAT FEL_RCP317, lo valida el NUC). El candado de producción (M-Z23) ahora la deja pasar
-- SOLO para empresas con la emisión real habilitada por la plataforma. Solo datos del catálogo; no toca estructura, permisos ni RLS. Aditiva e idempotente.
-- Reversión estricta: reversion-M-Z24.sql.
do $$ begin
  if not exists (select 1 from public.fel_tipos_dte where codigo = 'FPEQ' and certificacion_test) then raise exception 'M-Z24 requiere M-Z22 (FPEQ en pruebas)'; end if;
end $$;
alter table public.fel_tipos_dte disable trigger fel_tipos_dte_no_cambiar;
update public.fel_tipos_dte set disponibilidad = 'implementado', certificacion_habilitada = true where codigo = 'FPEQ' and not certificacion_habilitada;
alter table public.fel_tipos_dte enable trigger fel_tipos_dte_no_cambiar;
