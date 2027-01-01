-- Reversión de C4: quita disparadores, reglas de canal y funciones. Las pantallas vuelven solas a Postgres Changes si el interruptor está apagado.
begin;
do $t$ declare x text; begin
  foreach x in array array['productos', 'mesas', 'cuentas', 'lineas', 'comandas'] loop
    if to_regclass('res.' || x) is not null then execute format('drop trigger if exists rt_avisar on res.%I', x); end if;
  end loop;
end $t$;
drop trigger if exists rt_avisar on public.pa_docs;
drop policy if exists res_rt_lee on realtime.messages;
drop policy if exists pa_rt_lee on realtime.messages;
drop function if exists res.rt_avisar();
drop function if exists res.rt_puede(text);
drop function if exists res.rt_topicos(text, uuid, text, text);
drop function if exists public.pa_rt_avisar();
drop function if exists public.pa_rt_puede(text);
drop function if exists public.pa_rt_topicos(text, jsonb);
commit;
