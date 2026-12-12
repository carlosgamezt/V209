-- C3 (consumo): índices para búsquedas por usuario que hoy recorren la tabla completa.
-- core.membresia_roles (la revisión de permisos de CORE busca por user_id; la llave empieza por empresa_id) y pa_push (avisos push por user_id).
-- Aditivo e idempotente; no cambia datos, permisos ni políticas. Reversión: C3_reversion.sql.
create index if not exists membresia_roles_user_idx on core.membresia_roles (user_id);
create index if not exists pa_push_user_idx on public.pa_push (user_id);
select json_build_object('paso', 'C3 indices',
  'membresia_roles_user_idx', to_regclass('core.membresia_roles_user_idx') is not null,
  'pa_push_user_idx', to_regclass('public.pa_push_user_idx') is not null) as c3;
