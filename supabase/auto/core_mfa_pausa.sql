-- NEXA CORE · C22 · PAUSA de la verificación en dos pasos (decisión de Carlos 8-dic-2026: «quitemos la verificación en dos pasos por el momento, solo desactívalo»;
-- se reemplazará por un PIN de 4 dígitos definido por cada usuario).
-- Qué hace: 1) pone core.parametros.plataforma_mfa_obligatoria = 0 (auditado); 2) core.exigir_maestro_aal2 pasa a respetar ese mismo parámetro (antes exigía aal2 siempre).
-- Qué NO cambia: sigue exigiendo administrador de plataforma (maestro donde corresponde), sesión viva y perfil activo; no toca tablas, políticas RLS, public, permisos ni datos.
-- Aditivo e idempotente. Reversión: core/supabase/migraciones/reversion_C22.sql (parámetro = 1 y exigir_maestro_aal2 vuelve a exigir aal2 siempre).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $g$ begin
  if to_regprocedure('core.exigir_maestro_aal2()') is null or to_regprocedure('core.param(text)') is null or to_regprocedure('core.auditar(uuid,text,text,text,jsonb,jsonb,text)') is null then
    raise exception 'Detenido: falta CORE C20 (core.exigir_maestro_aal2) o la fase 0';
  end if;
  if not exists (select 1 from core.parametros where clave = 'plataforma_mfa_obligatoria') then raise exception 'Detenido: falta el parámetro plataforma_mfa_obligatoria'; end if;
end $g$;

do $p$ declare antes numeric; begin
  select valor into antes from core.parametros where clave = 'plataforma_mfa_obligatoria';
  if antes <> 0 then
    update core.parametros set valor = 0, actualizado_en = now(), descripcion = 'Las operaciones de plataforma exigen sesión aal2 (verificación en dos pasos). 0 = en pausa (C22, 8-dic-2026)' where clave = 'plataforma_mfa_obligatoria';
    perform core.auditar(null, 'parametro_definido', 'parametro', 'plataforma_mfa_obligatoria', to_jsonb(antes), to_jsonb(0));
  end if;
end $p$;

-- Plataforma maestro; la sesión de dos pasos (aal2) se exige solo si plataforma_mfa_obligatoria = 1 (igual que core.exigir_plataforma).
create or replace function core.exigir_maestro_aal2() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid; c record;
begin
  u := core.exigir_plataforma(true);
  select * into c from core.ctx();
  if core.param('plataforma_mfa_obligatoria') = 1 and not c.o_aal2 then raise exception 'CORE_MFA_REQUERIDA' using errcode = '42501'; end if;
  return u;
end $$;

select jsonb_build_object('c22', 'ok', 'plataforma_mfa_obligatoria', (select valor from core.parametros where clave = 'plataforma_mfa_obligatoria'),
  'exigir_respeta_parametro', position('plataforma_mfa_obligatoria' in pg_get_functiondef('core.exigir_maestro_aal2()'::regprocedure)) > 0,
  'permiso_publico', has_function_privilege('anon', 'core.exigir_maestro_aal2()', 'execute'));
commit;
