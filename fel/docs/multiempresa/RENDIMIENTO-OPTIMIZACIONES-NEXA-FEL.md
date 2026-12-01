# Rendimiento de NEXA FEL hospedado · qué se optimizó (y qué no se puede)

Base de medición REAL previa: `RESULTADOS-RENDIMIENTO-ANTES-NEXA-FEL-TEST.md` (fase `medir`, run 46554113270). Lo de este documento marcado «esperado» NO está medido todavía: se mide con la misma fase `medir` tras el despliegue.

## Lo que dicen los datos (medido)
- NEXA (código de la aplicación) aporta 3–54 ms por operación. Supabase (Data API, nexa-sys, pooler) 60–500 ms. Cloudflare 30–60 ms.
- La certificación depende de **Digifact TEST**: token ≈ 0,6 s (solo en frío), consulta previa «de acuses» 0,5–1,5 s, certificación 1,9–3,2 s típica y **picos de 16–19 s** que no controla NEXA.
- Llamar a la función SIN la región de la base: 640 ms; con `x-region` = región de la base: 195 ms; por la página (que ya la envía): 133 ms.

## Optimizaciones ya integradas (de la etapa anterior, siguen vigentes)
Región de la función = región de la base · caché corta de `correo_contexto` · login con contadores y auditoría en paralelo · reserva de topes de correo en paralelo con la preparación · cierre de reserva en paralelo con la lectura del documento · estado de correo con lecturas en paralelo · instrumentación `Server-Timing`.

## Optimizaciones de esta etapa
| Cambio | Dónde | Efecto esperado (no medido) |
|---|---|---|
| Precalentamiento de la sesión de Digifact **en paralelo** con la preparación (`precalentarSesion`: mismo permiso que certificar, no envía nada, nunca falla hacia afuera; el inicio de sesión pendiente se comparte, así que nunca hay dos logins) | `felgt_servicio.ts`, `api_digifact.ts` | −0,3 a −0,6 s en la 1.ª certificación tras arranque en frío; 0 en caliente |
| Las dos auditorías previas al envío (`envio_iniciado`, `correo_solicitado`) en paralelo; ambas siguen escritas ANTES de llamar a Digifact | `felgt_servicio.ts` | −1 viaje a la base (≈ 60–100 ms) |
| Auditoría del resultado y sellado (datos fiscales + artefactos) en paralelo; dentro del sellado, aplicar al documento y guardar XML/PDF en paralelo | `felgt_servicio.ts` | −2 a −3 viajes (≈ 150–300 ms) |
| Arranque en frío: lectura del mundo de referencia en paralelo con el resto de la preparación; llaves JWKS pedidas ya (`precargar`) | `nube/funcion.ts`, `verificador_jwt.ts` | −100 a −300 ms en la 1.ª petición de una instancia nueva |
| M-Z8: índice `documentos (empresa_id, cliente_id)` y `auditoria (empresa_id, entidad, entidad_id, accion, ocurrido_en desc)` | migración con reversión estricta y prueba en la cadena | **medido en local** (30 000 documentos, 8 000 clientes, 300 000 auditorías): `clientes_pagina` 95 → 20 ms (con búsqueda), 128 → 15 ms (sin filtro); auditoría por documento 58 → 1,3 ms |
| `tools/explain-flujo.sh` (EXPLAIN y tiempos con volumen, con/sin M-Z8) | herramienta | reproducible |

## Lo que NO se cambió, a propósito
- **Consulta previa a Digifact (anti-duplicados)**: es la barrera que evita certificar dos veces si NEXA perdió su memoria; se hace SIEMPRE antes de enviar y no se difiere ni se salta (0,5–1,5 s de Digifact). Va a la vez para todos los rangos de fechas.
- **Reintentos**: la certificación NUNCA se reintenta (un resultado incierto queda «desconocida» y se concilia). Solo el inicio de sesión y las lecturas idempotentes pueden repetirse.
- **Tiempo máximo de Digifact (30 s)**: se conserva; con picos observados de 19 s, bajarlo convertiría certificaciones válidas en «desconocidas».
- **Egress**: ya está acotado (listados paginados, PDF/XML solo bajo demanda: PDF ≈ 122 KB, XML ≈ 15 KB; el panel 6 KB; el QR de 480 KB solo en la inscripción de TOTP). Sin cambios necesarios.
- **Entrega del correo**: NEXA no la ve. Digifact solo confirma «solicitado».

## Cómo se mide después del despliegue
Fase `medir` de `fel-hospedado` (persona de prueba, sin correo real): clientes por nombre y NIT, productos, escaneo de un EAN del catálogo de prueba, validar destinatario y reservar (hasta la solicitud de correo, sin enviar), preparar, certificar, XML, PDF; filas FRÍAS (primera petición tras ≥150 s sin tráfico) y calientes; tabla de atribución NEXA / Supabase / Digifact / red-Cloudflare.
