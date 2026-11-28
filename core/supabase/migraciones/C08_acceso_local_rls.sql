-- NEXA CORE · C08 · contrato para módulos ALOJADOS EN ESTE PROYECTO: sus políticas RLS usan la identidad y los permisos de CORE sin consultar tablas de CORE ni duplicar usuarios.
-- Patrón eficiente: `empresa_id = any ((select core_rls.empresas_con('hotel', 'reservas.ver'))::uuid[])` se evalúa UNA vez por consulta (initPlan) y deja usar índices por empresa_id.
begin;
create schema if not exists core_rls;
revoke all on schema core_rls from public, anon;
grant usage on schema core_rls to authenticated;

create or replace function core_rls.sesion_viva() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s
    where s.id = (case when (coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'session_id') ~ '^[0-9a-f-]{36}$'
                       then (coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'session_id')::uuid end)
      and s.user_id = auth.uid() and (s.not_after is null or s.not_after > now()))
  and exists (select 1 from core.perfiles p where p.user_id = auth.uid() and p.activo)
$$;
-- Empresas donde la persona tiene ese permiso en ese módulo (vacío si la sesión no está viva, la membresía/empresa no están activas o el módulo no está vigente).
create or replace function core_rls.empresas_con(p_modulo text, p_permiso text) returns uuid[] language sql stable security definer set search_path = '' as $$
  select case when not core_rls.sesion_viva() then '{}'::uuid[] else coalesce((
    select array_agg(m.empresa_id) from core.membresias m
    where m.user_id = auth.uid() and m.estado = 'activa' and p_permiso = any (core.permisos_de(m.empresa_id, m.user_id, p_modulo))), '{}'::uuid[]) end
$$;
create or replace function core_rls.puede(p_empresa uuid, p_modulo text, p_permiso text) returns boolean language sql stable security definer set search_path = '' as $$
  select core_rls.sesion_viva() and p_permiso = any (core.permisos_de(p_empresa, auth.uid(), p_modulo))
$$;
-- Atributos de alcance de la persona para ese módulo (p. ej. región o sucursal); null si no es miembro activo.
create or replace function core_rls.alcance(p_empresa uuid, p_modulo text) returns jsonb language sql stable security definer set search_path = '' as $$
  select m.alcance -> p_modulo from core.membresias m where m.empresa_id = p_empresa and m.user_id = auth.uid() and m.estado = 'activa' and core_rls.sesion_viva()
$$;
commit;
