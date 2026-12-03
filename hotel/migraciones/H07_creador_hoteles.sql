-- NEXA HOTEL · H07: solo el creador (plataforma maestro) da de alta hoteles y módulos físicos. Decisión de Carlos 2026-12-02.
-- El administrador del hotel conserva habitaciones, tipos, tarifas, temporadas y política, y puede renombrar o desactivar sus hoteles y módulos (políticas _upd sin cambio).
-- hot.es_creador(): SECURITY DEFINER justificado (lee core.plataforma_admins, que authenticated no puede leer); solo devuelve un booleano de la propia sesión.
-- Aditivo e idempotente. Reversión: hotel/migraciones/H07_reversion.sql (restaura las políticas de alta anteriores; no borra datos).
begin;
create or replace function hot.es_creador() returns boolean language sql stable security definer set search_path = '' as $$
  select core_rls.sesion_viva() and exists (select 1 from core.plataforma_admins a where a.user_id = auth.uid() and a.activo and a.nivel = 'maestro')
$$;
revoke all on function hot.es_creador() from public, anon;
grant execute on function hot.es_creador() to authenticated;
drop policy if exists hoteles_ins on hot.hoteles;
create policy hoteles_ins on hot.hoteles for insert to authenticated with check (hot.es_creador() and core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
drop policy if exists modulos_ins on hot.modulos;
create policy modulos_ins on hot.modulos for insert to authenticated with check (hot.es_creador() and core_rls.puede(empresa_id, 'hotel', 'habitaciones.gestionar'));
commit;
