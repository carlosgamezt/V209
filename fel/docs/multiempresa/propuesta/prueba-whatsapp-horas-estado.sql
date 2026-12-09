-- Prueba de M-Z26: cada estado de WhatsApp guarda su hora; el historial la devuelve; la tabla sigue cerrada a la Data API.
\set ON_ERROR_STOP on
do $$ declare n int; begin
  select count(*) into n from information_schema.columns where table_schema = 'public' and table_name = 'envios_whatsapp' and column_name in ('enviado_en', 'entregado_en', 'leido_en') and data_type = 'timestamp with time zone';
  if n <> 3 then raise exception 'FALLO: faltan columnas de hora en envios_whatsapp'; end if;
  if pg_get_functiondef('public.fel_sys_whatsapp_estado(text,text,timestamptz,text)'::regprocedure) not like '%leido_en = case when v_nuevo%' then raise exception 'FALLO: fel_sys_whatsapp_estado no guarda la hora de cada estado'; end if;
  if pg_get_functiondef('public.fel_sys_whatsapp_historial(uuid,uuid)'::regprocedure) not like '%entregado_en, leido_en%' then raise exception 'FALLO: el historial no devuelve las horas'; end if;
  if has_table_privilege('authenticated', 'public.envios_whatsapp', 'SELECT') or has_table_privilege('anon', 'public.envios_whatsapp', 'SELECT') then raise exception 'FALLO: envios_whatsapp quedó legible por la Data API'; end if;
  if has_function_privilege('authenticated', 'public.fel_sys_whatsapp_estado(text,text,timestamptz,text)', 'EXECUTE') then raise exception 'FALLO: authenticated puede aplicar estados'; end if;
  raise notice 'PRUEBAS DE M-Z26 OK';
end $$;
