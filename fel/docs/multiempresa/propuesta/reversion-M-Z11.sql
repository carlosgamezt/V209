-- Reversión de M-Z11: retira solo la lectura básica (el servidor vuelve a leer `estado_catalogos` y descarta los catálogos de la respuesta; nada se pierde).
drop function if exists api.estado_basico();
