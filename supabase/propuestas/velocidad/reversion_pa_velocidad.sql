-- Reversión de supabase/auto/pa_velocidad.sql (v735). Se corre a mano. Deja los resúmenes respaldados en pa_vel.resumen_respaldo (privado, con RLS)
-- y quita solo las funciones: la app deja de enviar y velocidad.html avisa «no activado».
-- Para apagar sin quitar nada basta: select api.pa_velocidad_activar(false);  (o PA_CONFIG.velocidad=false en la app).
begin;
create table if not exists pa_vel.resumen_respaldo as select * from pa_vel.resumen;
alter table pa_vel.resumen_respaldo enable row level security;
revoke all on pa_vel.resumen_respaldo from public, anon, authenticated;
drop function if exists api.pa_velocidad_registrar(date, jsonb);
drop function if exists api.pa_velocidad_listar(int);
drop function if exists api.pa_velocidad_activar(boolean);
commit;
