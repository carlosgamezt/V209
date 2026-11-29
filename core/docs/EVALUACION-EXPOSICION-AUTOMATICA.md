# Evaluación · desactivar «Automatically expose new tables» (Supabase)
**Conclusión: se puede desactivar sin afectar ninguna funcionalidad existente; recomendado (seguro por defecto), con las precauciones de abajo.** No se ha cambiado nada en el proyecto: es una opción del Dashboard (Project Settings → Data API → «Automatically expose new tables and functions»).

## Qué cambia y qué no (medido)
- **Solo afecta a objetos NUEVOS** del esquema `public`: dejan de recibir permisos automáticos para `anon`, `authenticated` y `service_role`. Los existentes **conservan sus permisos** (prueba local: la huella de permisos de cada tabla es idéntica y la matriz de escritura RLS de NEXA, 12 usuarios × 12 planes, da 0 diferencias).
- **Producción hoy** (`core_evaluar_exposicion.sql`, solo lectura): 25 tablas de `public`, **todas con RLS activada**; ninguna expuesta sin RLS. Los permisos por defecto vigentes en `public` conceden TODO a `anon`, `authenticated` y `service_role` (por eso las tablas de NEXA muestran esos permisos).
- **CORE no depende de la opción**: `core`, `api`, `core_sys`, `core_rls` y los módulos locales (`plantilla-modulo`) usan permisos explícitos (probado con la opción desactivada).

## Precauciones al desactivarla
1. **Tablas/funciones nuevas en `public` necesitarán `grant` explícito** (y política RLS) para usarse desde el navegador; para `service_role` (funciones del servidor, p. ej. `super-api`) también. Los SQL que ya existen (`arqueos`, `supervision_*`, `pa_descargas`, `pa_plan_seq`…) usan `create table if not exists`: no se re-crean, conservan sus permisos.
2. Propuestas pendientes (E2, respaldos): conviene añadirles `grant` explícito solo donde la app lo necesite; los respaldos (`*_respaldo_*`) quedarían, mejor, **sin** permisos para `anon`/`authenticated`.
3. Los módulos nuevos (Hotel, POS, Colegios) van en su **propio esquema** con permisos explícitos: no se ven afectados.
4. Reversible en cualquier momento (volver a activar la opción); no toca datos.

## Hallazgo adicional (no se ha tocado; requiere tu autorización)
Las tablas de NEXA tienen concedidos a `anon` y `authenticated` privilegios que la app no necesita: `TRUNCATE`, `TRIGGER`, `REFERENCES`, `MAINTAIN` (y todo a `anon`, aunque NEXA exige iniciar sesión). Hoy están contenidos por RLS y porque la Data API no expone `TRUNCATE`, pero es defensa en profundidad pendiente. Propuesta: una migración aditiva y reversible que los revoque (conservando SELECT/INSERT/UPDATE/DELETE de `authenticated` donde la app los usa), probada con la matriz RLS y con la suite funcional **antes** de pedirte permiso. No se hace sin tu orden (no cambia permisos de Operaciones hoy).

## Pasos exactos si decides desactivarla
Dashboard → Project Settings → Data API → desmarcar «Automatically expose new tables and functions» → Save. Después me avisas y ejecuto `core_evaluar_exposicion.sql` y `core_verificar_fase0.sql` para confirmar que todo sigue igual.
