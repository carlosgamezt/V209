-- REVERSIÓN de Rutas y gastos de supervisores (v683). NO está activa: correr a mano solo si se decide retirar el módulo.
-- No pierde información: copia la tabla a pa_rutas_respaldo_<fecha> antes de quitar las reglas y la tabla.
-- La app deja de mostrar datos en cuanto la tabla no existe (muestra «Falta crear la tabla») y el interruptor del cliente
-- (localStorage nx_rut=0) oculta la pantalla sin tocar la base.
do $$ declare t text := 'pa_rutas_respaldo_' || to_char(now(), 'YYYYMMDD_HH24MI'); begin
  if to_regclass('public.pa_rutas') is null then raise notice 'pa_rutas no existe: nada que revertir'; return; end if;
  execute format('create table public.%I as table public.pa_rutas', t);
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  raise notice 'Respaldo creado: %', t;
end $$;
drop policy if exists pa_rutas_sel on public.pa_rutas;
drop policy if exists pa_rutas_ins on public.pa_rutas;
drop policy if exists pa_rutas_upd on public.pa_rutas;
drop trigger if exists pa_rutas_guard_t on public.pa_rutas;
drop function if exists public.pa_rutas_guard();
drop table if exists public.pa_rutas;
