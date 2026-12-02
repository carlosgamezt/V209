-- M-Z15 · proveedor y ambiente OBLIGATORIOS en cada operación de Digifact. PROPUESTA aplicada solo a nexa-fel-test. Requiere que el servidor ya escriba ambos valores al preparar (código desplegado antes que esta migración).
-- (1) Valida los registros existentes: si alguna operación no tiene proveedor y ambiente registrados la migración se detiene SIN cambiar nada (se rellenan antes, solo con evidencia: M-Z14).
-- (2) NOT NULL en las dos columnas: una operación nueva sin proveedor y ambiente ya no se puede crear, venga de donde venga.
-- (3) Permisos de escritura estrictamente necesarios para el rol de la aplicación (nexa_app): INSERT (ya lo tenía, incluye las dos columnas) y UPDATE solo de las cinco columnas que el motor realmente actualiza
--     (estado, actualizada_ms, resultado, intentos_conciliacion, renovaciones); proveedor y ambiente no se pueden actualizar por privilegio (y, además, por el disparador de inmutabilidad de M-Z14).
-- Las columnas y las restricciones se declaran aquí de forma idempotente (iguales a M-Z14) para que la migración sea autosuficiente. Reversión: reversion-M-Z15.sql (quita NOT NULL y restablece el UPDATE de tabla completa).
do $$ declare n int; begin
  if to_regclass('public.digifact_operaciones') is null then raise exception 'M-Z15 requiere la migración 29 (digifact_operaciones)'; end if;
  alter table public.digifact_operaciones add column if not exists proveedor text, add column if not exists ambiente text;
  if not exists (select 1 from pg_constraint where conname = 'digifact_op_ambiente_valido') then alter table public.digifact_operaciones add constraint digifact_op_ambiente_valido check (ambiente is null or ambiente in ('test', 'produccion')); end if;
  if not exists (select 1 from pg_constraint where conname = 'digifact_op_proveedor_valido') then alter table public.digifact_operaciones add constraint digifact_op_proveedor_valido check (proveedor is null or proveedor = 'digifact'); end if;
  if not exists (select 1 from pg_constraint where conname = 'digifact_op_registro_par') then alter table public.digifact_operaciones add constraint digifact_op_registro_par check ((proveedor is null) = (ambiente is null)); end if;
  select count(*) into n from public.digifact_operaciones where proveedor is null or ambiente is null;
  if n > 0 then raise exception 'M-Z15: hay % operación(es) sin proveedor y ambiente registrados; no se establece NOT NULL (rellénelas solo con evidencia y repita)', n; end if;
  alter table public.digifact_operaciones alter column proveedor set not null, alter column ambiente set not null;
  if exists (select 1 from pg_roles where rolname = 'nexa_app') then
    revoke update on public.digifact_operaciones from nexa_app;
    grant update (estado, actualizada_ms, resultado, intentos_conciliacion, renovaciones) on public.digifact_operaciones to nexa_app;
  end if;
end $$;
