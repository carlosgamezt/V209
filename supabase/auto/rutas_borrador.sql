-- RUTAS Y GASTOS · BORRADOR EN LA NUBE (v691). Solo AGREGA dos columnas a pa_rutas; se puede correr más de una vez.
--   borrador     : cambios sin guardar del supervisor ({"filas":[…],"montos":{…}}), para recuperarlos en cualquier dispositivo
--                  si cerró la página o salió con Home. No cuenta como programación hasta que toque «Guardar».
--   borrador_at  : cuándo se guardó el borrador.
-- Las reglas de acceso de pa_rutas no cambian (cada quien solo lo suyo). Tamaño limitado.
-- Reversión: alter table public.pa_rutas drop column if exists borrador, drop column if exists borrador_at;
alter table public.pa_rutas add column if not exists borrador jsonb;
alter table public.pa_rutas add column if not exists borrador_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'pa_rutas_borrador_chk') then
    alter table public.pa_rutas add constraint pa_rutas_borrador_chk check (borrador is null or
      (jsonb_typeof(borrador) = 'object' and octet_length(borrador::text) <= 90000));
  end if;
end $$;
