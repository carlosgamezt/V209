# NEXA CORE · fase 0 (infraestructura inicial en «pa carlos»)
Autorizada el 28-nov-2026 con 12 condiciones. Este documento es el registro de cómo se cumple cada una.

## Qué se instala (y qué no)
`supabase/auto/core_fase0.sql` (GENERADO por `core/herramientas/generar_fase0.py` desde las migraciones probadas `C00…C11`; `--verificar` comprueba que coincide). Una transacción: guardas → migraciones → catálogo (`operaciones`, sin activarlo) → prueba funcional con las personas reales en una subtransacción que siempre se deshace → disparador de perfiles → verificación de seguridad + huella del esquema `public`. **Si algo falla, no queda nada.**
No toca `public` (tablas, políticas, funciones, perfiles de NEXA), no crea empresas, administradores ni módulos activados, no expone nada por la Data API, no despliega Edge Functions, no genera costos, no toca FEL.

## Cumplimiento de las condiciones
| # | Condición | Cómo / dónde |
|---|---|---|
| 1 | Verificar candidato y migraciones | `core_fase0.sql` se regenera y se compara con el generador; equivalencia estructural con `C00…C11` aplicadas una a una (`test_fase0.sh`) |
| 2 | Estado de Supabase, respaldos, compatibilidad | `supabase/consultas/core_preflight.sql` y `core_preflight2.sql` (solo lectura) |
| 3 | Solo infraestructura inicial, esquemas independientes | `core`, `api`, `core_sys`, `core_rls` |
| 4 | Exponer `api` solo tras verificar | `supabase/consultas/core_verificar_fase0.sql` (privilegios, funciones, RLS, `anon`/`authenticated`); exposición = paso manual del Dashboard (ver abajo); no se exponen los internos |
| 5 | No modificar NEXA | huella del esquema `public` idéntica antes/después (dentro de la instalación y en la réplica con las 8 políticas reales) |
| 6 | CORE no es fuente de verdad | fase 3 no implementada; no se crea ninguna dependencia de NEXA hacia CORE |
| 7 | No activar módulos automáticamente | `core.empresa_modulos` vacío (verificado en la instalación) |
| 8 | JWT / Edge Functions / aislamiento / permisos reales | prueba funcional con las personas reales dentro de la instalación (JWT por reclamaciones, sesión viva, aislamiento entre empresas, anon, módulos); pruebas por HTTP real con cuentas de prueba: `pruebas/core/verificacion_real.ts` (**pendiente: cuentas de prueba**). `core-modulos` NO se despliega en la fase 0 |
| 9 | Registro del primer administrador maestro | `supabase/propuestas/core/registrar_admin_maestro.sql` (no automático) |
| 10 | Ensayo de Operaciones solo lectura | `supabase/consultas/core_ensayo_operaciones.sql` |
| 11 | Presentar el mapeo antes de sincronizar | el ensayo entrega el mapeo agregado; no se ejecuta `api.pla_integrar_operaciones(true…)` sin tu orden |
| 12 | Reversión | `core/supabase/migraciones/reversion.sql` (probada como rol sin superusuario; no borra Auth ni NEXA) |

## Exposición de `api` en la Data API (paso manual, solo después de la verificación)
Supabase → Project Settings → API (Data API) → «Exposed schemas» → añadir `api` (dejar `public` y los que ya estén) → Guardar. **No** añadir `core`, `core_sys` ni `core_rls`. Comprobar de nuevo con `core_verificar_fase0.sql`. Para revertir: quitar `api` de la lista.

## Verificación real con cuentas de prueba (cuando existan)
1. Crea en Supabase Auth dos cuentas de prueba (correo y contraseña) que NO sean personas de NEXA.
2. Ejecuta `supabase/propuestas/core/datos_de_prueba.sql` (con sus correos) y anota `EMPRESA_A` / `EMPRESA_B`.
3. En tu computadora: `deno run -A pruebas/core/verificacion_real.ts` con las variables que indica el archivo (no imprime tokens).
