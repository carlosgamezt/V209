-- I1 · paso a modo 'obligar' (15-dic-2026, autorizado por Carlos tras 7 días en registro sin anotaciones).
-- Desde ahora el servidor rechaza (42501) que una sucursal apruebe, califique o complete sus propios planes,
-- y sella revisor y hora de cada aprobación. Volver a solo anotar: update public.pa_integridad_cfg set modo = 'registro' where id = 1;
update public.pa_integridad_cfg set modo = 'obligar', cambiado = now() where id = 1 and modo = 'registro';
