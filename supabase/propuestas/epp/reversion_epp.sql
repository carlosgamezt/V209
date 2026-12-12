-- REVERSIÓN de Solicitudes de EPP (v590). NO está activa: correr a mano solo si se decide retirar el módulo.
-- No pierde información: copia la tabla a pa_epp_respaldo_<fecha> antes de quitar las reglas y la tabla.
-- La app v590 deja de mostrar la pantalla EPP en cuanto la tabla no existe (muestra «Falta crear la tabla»), y
-- el interruptor del cliente (localStorage nx_epp=0) la oculta sin tocar la base.
do $$ declare t text := 'pa_epp_respaldo_' || to_char(now(), 'YYYYMMDD_HH24MI'); begin
  if to_regclass('public.pa_epp') is null then raise notice 'pa_epp no existe: nada que revertir'; return; end if;
  execute format('create table public.%I as table public.pa_epp', t);
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  raise notice 'Respaldo creado: %', t;
end $$;
drop policy if exists pa_epp_sel on public.pa_epp;
drop policy if exists pa_epp_ins on public.pa_epp;
drop policy if exists pa_epp_upd on public.pa_epp;
drop trigger if exists pa_epp_guard_t on public.pa_epp;
drop function if exists public.pa_epp_guard();
drop table if exists public.pa_epp;
