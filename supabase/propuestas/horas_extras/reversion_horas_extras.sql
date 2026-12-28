-- REVERSIÓN de Horas extras. NO está activa: correr a mano solo si se decide retirar el módulo.
-- No pierde información: copia las tablas a he_*_respaldo_<fecha> (con RLS y sin acceso) antes de quitar reglas y tablas.
do $$ declare f text := to_char(now(), 'YYYYMMDD_HH24MI'); t text; begin
  foreach t in array array['he_categorias','he_revisores','he_periodos','he_dias','he_consolidado','pa_suc_pref','pa_mov','he_almuerzo','he_festivos'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('create table public.%I as table public.%I', t || '_respaldo_' || f, t);
    execute format('alter table public.%I enable row level security', t || '_respaldo_' || f);
    execute format('revoke all on public.%I from public, anon, authenticated', t || '_respaldo_' || f);
    raise notice 'Respaldo creado: %', t || '_respaldo_' || f;
  end loop;
end $$;
drop function if exists public.pa_mov_aplicar(public.pa_mov);
drop view if exists public.he_resumen;
drop view if exists public.he_dias_v;
drop table if exists public.he_dias;
drop table if exists public.he_consolidado;
drop table if exists public.he_periodos;
drop table if exists public.he_revisores;
drop table if exists public.he_categorias;
drop table if exists public.pa_mov;
drop table if exists public.he_almuerzo;
drop table if exists public.he_festivos;
drop function if exists public.he_festivos_guard();
drop function if exists public.he_quitar_almuerzo_festivo(bigint);
drop function if exists public.he_festivo(date, text, text);
drop function if exists public.he_almuerzo_guard();
drop function if exists public.he_cambiar_almuerzo(bigint, time, time);
drop table if exists public.pa_suc_pref;
drop function if exists public.pa_mov_guard();
drop function if exists public.pa_suc_pref_guard();
-- (los colaboradores creados por altas quedan en pa_vac_col: son personal real)
drop function if exists public.he_dias_guard();
drop function if exists public.he_periodos_guard();
drop function if exists public.he_consolidado_guard();
drop function if exists public.he_tramo(time, time);
drop function if exists public.he_ve(text, text);
drop function if exists public.he_edita(text, text);
drop function if exists public.he_es_revisor();
drop function if exists public.he_llenar_almuerzo(bigint);
drop function if exists public.he_asueto(date);
drop function if exists public.he_pascua(int);
