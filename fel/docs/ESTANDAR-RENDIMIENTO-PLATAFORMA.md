# Estándar de rendimiento y consumo — NEXA FEL y futuros módulos (POS, HOTEL, COLEGIOS)

Resumen breve del benchmarking NEXA ↔ NEXA FEL (1-dic-2026). Complementa `docs/egress/ESTANDAR-DESARROLLO-NEXA.md` (V209). Aplica a todo módulo nuevo; **ninguna práctica reduce controles de seguridad ni fiscales**.

## Prácticas obligatorias (probadas)
1. **Archivos estáticos desde una caché por construcción.** Service worker con la lista exacta y la huella de TODOS los archivos de un despliegue (`fel-est-<huella>`); HTML, JS y CSS se sirven siempre de la misma caché; la versión nueva se descarga en segundo plano y se activa al abrir (si no hay trabajo en pantalla) o al cerrar las pestañas. Nunca cachear API, documentos, PDF/XML, sesiones ni datos. Medido en FEL: apertura con caché 93–117 → ~70 ms y **0 solicitudes** (antes 27, ~410 KB); conexión lenta (600 ms, 150 KB/s) 3,6 s → ~0,07 s. Primera visita sin cambio.
2. **Presupuesto de llamadas por operación** (invocaciones de Edge Function, llamadas a la Data API, a servicios internos) y medición por nombre y duración con `Server-Timing` + un evento de cliente existente (sin rutas ni invocaciones solo para medir). Referencia FEL (certificación): 2 invocaciones externas, 3 internas y 14–17 de Data API.
3. **Cero consultas automáticas después de una acción**: lo secundario (detalle, historial) se pide al abrir su panel; el estado general se marca desactualizado y se vuelve a pedir solo al entrar a una pantalla que lo usa.
4. **Una sola solicitud por operación de negocio** (guardar + ejecutar) con idempotencia **persistente** en la base (identificador + huella del contenido + índice único por empresa); la memoria de instancia es solo una optimización.
5. **Lecturas livianas y reutilizadas dentro de la petición** (por petición, no cachés compartidas entre personas o empresas); paginación en el servidor; sin Base64 ni archivos dentro de registros listados.
6. **Interfaz estable durante una operación**: sin reconstruir el formulario ni navegar; indicador fijo; resultado al terminar.
7. **Segundo plano solo con actividad real** (nada de temporizadores indefinidos por tener la pantalla abierta); límites por empresa.

## Prácticas a evaluar por módulo (medio esfuerzo)
- Lecturas incrementales (`updated_at`) y caché persistente SOLO de catálogos no sensibles (NEXA lo hace con `localStorage`/IndexedDB).
- Lecturas directas con RLS desde el navegador para módulos de consulta (NEXA); decisión de arquitectura por módulo: FEL mantiene la URL de Supabase fuera del navegador.
- Realtime con recuperación en lugar de sondeo.

## Qué NO se copia de NEXA en módulos fiscales
Matriz de permisos solo en el cliente, guardado sin control de versión, ausencia de medición, caché persistente de datos fiscales.

## Antes de publicar un módulo
Medir apertura en frío, con caché y con conexión lenta (`tests/medicion_sw.cjs`), y verificar el service worker (`tests/e2e_sw.cjs`).
