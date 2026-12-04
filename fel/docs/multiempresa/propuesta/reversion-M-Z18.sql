-- Reversión de M-Z18: retira las dos guardias entre notas y anulación (no hay datos que respaldar: solo disparadores de lectura).
do $$ begin
  if to_regclass('public.documentos') is not null then drop trigger if exists documentos_anulacion_sin_nota on public.documentos; end if;
  if to_regclass('public.digifact_operaciones') is not null then drop trigger if exists digifact_op_nota_origen_vigente on public.digifact_operaciones; end if;
end $$;
drop function if exists public.fel__nota_origen_vigente_guardia();
drop function if exists public.fel__anulacion_sin_nota_guardia();
