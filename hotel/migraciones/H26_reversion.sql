-- Reversión de H26: apaga la tarea del servidor y los disparadores, retira los permisos de pantalla. Conserva las columnas y todas las filas de hot.fel_programadas (no se borra información);
-- volver a aplicar H26 lo restaura.
begin;
do $r$ begin
  if to_regclass('cron.job') is not null then execute $e$select cron.unschedule(jobid) from cron.job where jobname = 'hotel-fel-programada'$e$; end if;
end $r$;
drop trigger if exists reservas_fel_prog on hot.reservas;
drop trigger if exists politicas_fel_prog on hot.politicas;
drop trigger if exists politicas_fel_prog_despues on hot.politicas;
drop function if exists hot.fel_prog_auto(); drop function if exists hot.fel_prog_politica(); drop function if exists hot.fel_prog_politica_despues();
do $r$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'hot' and table_name = 'politicas' and column_name = 'fac_programada') then
    revoke update (fac_programada, fac_prog_whatsapp) on hot.politicas from authenticated;
  end if;
  if to_regclass('hot.fel_programadas') is not null then
    revoke insert, update on hot.fel_programadas from authenticated;
  end if;
end $r$;
commit;
