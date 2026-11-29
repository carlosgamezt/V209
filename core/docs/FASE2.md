# NEXA CORE · fase 2 de la integración de Operaciones (PREPARADA, NO ejecutada)
Archivo: `supabase/propuestas/core/core_fase2_operaciones.sql` (generado por `core/herramientas/generar_fase2.py`; `--verificar` comprueba que coincide). **Inactivo**: no está en `supabase/auto`. Se ejecuta solo con tu autorización expresa y el UUID del administrador confirmado.

## Qué hace (una transacción; si algo falla no queda nada)
1. Guardas: CORE instalado, módulo `operaciones` en el catálogo, y que el propietario sea exactamente la persona con login `carlosgamez` (UUID `4049acab-…`, pendiente de tu confirmación).
2. `C12`: tabla de exclusiones `core.integracion_exclusiones` con el rol propio **`r_muzz98k1` («ROL NUEVO PRUEBA»)**. El ensayo y la sincronización lo omiten y lo informan aparte.
3. `core.integrar_operaciones(true, 'Empresa NEXA', <propietario>)`: crea **una** empresa, activa **solo** `operaciones` para ella y copia como espejo una membresía por persona (54 de los 55 perfiles: todos los de rol de fábrica) con su rol de Operaciones y su alcance (región, sucursal, asignadas).
4. Verificación: esquema `public` y `pa_profiles` idénticos; verificación de seguridad de CORE ok; membresías = perfiles integrables; **cada persona con exactamente los permisos de su rol de fábrica** (los mismos de `PERMS_DEF`); ninguna persona excluida integrada; solo `operaciones` activo; exactamente una empresa.
5. Prueba con sesiones reales (se deshace): un perfil de cada rol consulta `api.permisos`, `api.mi_contexto` y la API de plataforma (denegada).

## Qué NO hace
No escribe en `pa_docs`, `pa_profiles` ni ninguna tabla de NEXA; no cambia permisos, roles ni funciones de NEXA (los permisos actuales de Operaciones siguen siendo los de `PERMS_DEF`); CORE **no** es fuente de verdad (fase 3); no toca FEL; no genera costos.

## Probado (simulado, réplica con las 8 políticas reales, rol sin superusuario)
Guarda con propietario equivocado (no deja nada), ejecución completa (11 membresías, el rol excluido no se integra, `pa_profiles` idéntico), repetición idempotente, reversión (`core.revertir_integracion_operaciones()` retira solo el espejo), y equivalencia de C12 con la migración.

## Para ejecutarla (cuando lo autorices)
1) Confirmas el UUID. 2) Yo la copio a `supabase/auto/` y publico → resultado con conteos en el registro del flujo. 3) Verifico en solo lectura (`core_verificar_fase0.sql`) y presento el resumen. Reversión inmediata: `core.revertir_integracion_operaciones()`.
