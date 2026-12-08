-- Reversión de M-Z23: retira el candado de producción de la base. Se NIEGA si ya hay operaciones de producción (el candado protege documentos reales).
do $$ begin
  if exists (select 1 from public.digifact_operaciones where ambiente = 'produccion') then raise exception 'reversion-M-Z23: ya hay operaciones de producción; no se retira el candado'; end if;
end $$;
drop trigger if exists digifact_op_produccion_guardia on public.digifact_operaciones;
drop function if exists public.fel__digifact_produccion_guardia();
