-- I1: modo actual del control de integridad y si el disparador está instalado.
select c.modo, c.cambiado, (select count(*) from pg_trigger t where t.tgname = 'pa_integridad_planes' and not t.tgisinternal) as disparador, (select count(*) from public.pa_integridad) as anotaciones
from public.pa_integridad_cfg c where c.id = 1;
