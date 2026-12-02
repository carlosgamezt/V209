# NEXA Hotel · activación en producción (paso a paso)
Preparado el 2-dic-2026 en la rama `claude/project-thread-9hcps0`. **Nada de esto está publicado.** Cada paso marcado «autorización» necesita la orden expresa de Carlos.

## Qué se publica
- **Base de datos:** `supabase/auto/hotel_h00_h05.sql`, generado con `python3 hotel/herramientas/generar_auto.py` a partir de `hotel/migraciones/H00…H05`. Va en una sola transacción y se deshace solo si algo falla: si CORE no está instalado, si la verificación de seguridad de CORE no da ok, si cambia el esquema `public` (Planes de Acción), si alguna tabla de `hot` queda sin RLS o si `anon` tiene algún permiso. Solo crea el esquema `hot` y no toca `public` ni FEL.
- **Pantalla:** `nexa/hotel.html` con `nexa/apple/*`, y NEXA **v520**: botón «🏨 Hotel» en la cabecera, visible solo si `api.mi_contexto` indica que la persona tiene un rol `hotel.*` en una empresa con el módulo `hotel` activo. Una consulta por carga; si CORE falla, NEXA sigue igual.

## Pasos
1. **Base de datos (autorización; unos 10 min).** Llevar a `main` solo `supabase/auto/hotel_h00_h05.sql` y `hotel/`; el flujo «Publicar Supabase» lo aplica.
   Luego ejecutar «Consultar Supabase (solo lectura)» con `hotel_verificar.sql`. Debe mostrar: `esquema_hot` true, `tablas_sin_rls` [], `anon_*` 0/false y `funciones_definer` ["huespedes_nombres"].
2. **Exponer el esquema (Carlos, 2 min).** Supabase → Project Settings → Data API → Exposed schemas: agregar `hot` (dejar `api`, `public` y `graphql_public`). Sin este paso la pantalla dice «Hotel aún no está habilitado en el servidor».
3. **Registrar y activar el módulo (Carlos, 5 min, en el panel maestro `core.html`).**
   - Módulos → Registrar: pegar `hotel/manifiesto.json` (incluye la matriz de permisos aprobada).
   - Empresa → Activar módulo «hotel» en la empresa del hotel. CORE aprovisiona `hot.config` al instante.
   - Asignar a cada persona su rol de Hotel (administrador, gerente, recepción, recepción con caja, cajero, auditor, limpieza o lector).
4. **Pantalla (autorización; unos 10 min).** Llevar a `main` `nexa/hotel.html`, `nexa/apple/` y los cambios de NEXA v520 (`index.html`, `sw.js`, `manifest.webmanifest`, `_headers`); el flujo «Publicar Nexa» los despliega.
5. **Cargar el hotel (administrador del hotel, 30–60 min según tamaño).** En Hotel → Gestión: crear el hotel, los módulos con sus niveles y los tipos de habitación con capacidad y precio, dar de alta las habitaciones (alta masiva), y configurar tarifas, temporadas, anticipo y política de cancelación.

## Reversión
- Pantalla: volver a publicar la versión anterior de `nexa/` (v519). El botón también desaparece si se desactiva el módulo en CORE.
- Módulo: Empresa → Desactivar módulo. Se cierra el acceso y los datos se conservan.
- Base de datos: `hotel/migraciones/H05_reversion.sql` … `H01_reversion.sql`. Cada una respalda en `hot.respaldo_hNN` antes de retirar.

## Pruebas (banco local, SIMULADO)
- `pruebas/hotel/test_hotel_auto.sh`: el archivo exacto como rol `postgres` sin superusuario sobre la réplica de NEXA, con CORE como en producción. Incluye mutación (se deshace todo), idempotencia, matriz RLS de Planes de Acción sin cambios (144 casos), registro y activación, consulta de verificación, reversión y reaplicación.
- `pruebas/hotel/test_hotel_h01_h05.sh` (reglas y RLS) y `pruebas/hotel/interfaz/*.cjs` (pantalla en modo real con Supabase simulado y el botón en NEXA).
- `pruebas/core/suite_core.sh` (incluye Hotel) y `pruebas/egress/suite_integral.sh`.

## Aún no incluido
FEL al check-out, correo real de confirmación, Booking/Expedia, fotos de habitaciones.
