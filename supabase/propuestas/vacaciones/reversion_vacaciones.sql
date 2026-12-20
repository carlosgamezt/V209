-- REVERSIÓN de Vacaciones STG (v594). NO está activa: correr a mano solo si se decide retirar el módulo.
-- No pierde información: copia ambas tablas a pa_vac*_respaldo_<fecha> antes de quitar reglas y tablas.
-- La app deja de mostrar la pantalla en cuanto las tablas no existen («Falta crear las tablas»), y el interruptor del
-- cliente (localStorage nx_vac=0) la oculta sin tocar la base.
do $$ declare f text := to_char(now(), 'YYYYMMDD_HH24MI'); t text; begin
  foreach t in array array['pa_vac_col','pa_vac'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('create table public.%I as table public.%I', t || '_respaldo_' || f, t);
    execute format('alter table public.%I enable row level security', t || '_respaldo_' || f);
    execute format('revoke all on public.%I from public, anon, authenticated', t || '_respaldo_' || f);
    raise notice 'Respaldo creado: %', t || '_respaldo_' || f;
  end loop;
end $$;
drop table if exists public.pa_vac;
drop table if exists public.pa_vac_col;
drop function if exists public.pa_vac_guard();
drop function if exists public.pa_vac_col_guard();
