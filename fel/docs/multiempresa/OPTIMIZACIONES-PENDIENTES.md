# Optimizaciones de rendimiento pendientes (ordenadas por impacto esperado)

Todo lo de la columna «efecto» es **esperado, NO medido**. La línea base real está en `RESULTADOS-RENDIMIENTO-ANTES-NEXA-FEL-TEST.md`; lo ya integrado, en `RENDIMIENTO-OPTIMIZACIONES-NEXA-FEL.md`.

| # | Pendiente | Efecto esperado | Riesgo / nota |
|---|---|---|---|
| 1 | Agrupar en UNA función SQL (o menos viajes a nexa-sys) lo que `certificar` hace en serie: leer operación + transición a «enviando» + auditoría previa, y transición a «certificada» + aplicación + auditoría | −300 a −500 ms por certificación | Toca la integridad fiscal (write-ahead): exige migración, pruebas de concurrencia y de «desconocido sin reintento» |
| 2 | Precalentar la sesión de Digifact al abrir «Nueva factura» (`POST /api/digifact/precalentar` + una llamada en la pantalla) | −0,6 s en la 1.ª certificación tras inactividad (hoy el precalentamiento ocurre dentro de «certificar-todo», en paralelo con la preparación) | Requiere tocar la pantalla (otro frente) |
| 3 | Mantener caliente la función (llamada periódica a `/salud` desde `pg_cron` de Supabase, sin costo) | Elimina el arranque en frío (≈ 150–1 200 ms en la 1.ª petición) | Decisión del propietario: es tráfico constante; verificar que no consume cuota |
| 4 | Estrechar la consulta previa de Digifact (hoy hasta 8 días en rangos de 3, todos a la vez) | −0,3 a −1 s | Es la barrera anti-duplicados: reducir la ventana es una decisión fiscal, no técnica |
| 5 | Diferir el guardado de XML/PDF en el almacén fuera de la respuesta (la interfaz ya recibe el resultado) | −100 a −250 ms | Hay que garantizar reparación idempotente si el segundo plano se corta (Edge Functions no garantizan trabajo tras responder) |
| 6 | Cabeceras `Cache-Control: private` + ETag para el catálogo de tipos de documento (14 KB por carga de «Nueva factura») | −14 KB de egress por carga; −60 a −130 ms | Cambio menor en la función y la pantalla |
| 7 | Tiempo máximo de 10 s con UN reintento para el inicio de sesión de Digifact (hoy 30 s; el login es idempotente) | Acota el peor caso del token (hoy sin medir picos) | Solo el login; la certificación no se reintenta |
| 8 | Índice trigrama (pg_trgm) para la búsqueda de clientes/productos por subcadena | Solo con > 50 000 filas por empresa (hoy 8 000 clientes: ≈ 5 ms de lectura) | Instala una extensión; no justificado con el volumen actual |
| 9 | Reutilizar entre instancias el token de Digifact (hoy: por instancia y empresa, en memoria) | −0,6 s en cada instancia nueva | **No recomendado**: guardar el token fuera de memoria amplía la superficie de secretos |
| 10 | Revisar el pico de 16–19 s de la certificación | Ninguno de NEXA | Es del servicio TEST de Digifact; solo se puede mostrar progreso y no bloquear la pantalla |

Fuera del rendimiento, pendiente de orden: M-Z5, M-Z6 y M-Z7 se aplican desde `hospedado-autenticacion.sh` y todavía no están en `tools/cadena-migraciones.lista` (un proyecto nuevo reconstruido solo con la cadena no las traería).
