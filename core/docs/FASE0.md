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

## Exposición de `api` en la Data API — HECHA y verificada (28/29-nov-2026)
Esquemas expuestos: `api`, `public`, `graphql_public`; `core`, `core_sys` y `core_rls` NO. Verificado por HTTP real sin credenciales (`pruebas/core/verificacion_anonima.sh`, 18/18): `api` responde «permiso denegado» (42501) a un anónimo en todas sus funciones; los internos responden 406 PGRST106; un JWT alterado o sin firma que dice ser `service_role` se rechaza (401); `pa_docs` sigue sin devolver filas a un anónimo. Y por SQL (`core_verificar_fase0.sql`): `ok: true`, huella de `public` idéntica.
Para revertir la exposición: quitar `api` de «Exposed schemas».

## Procedimiento A · cuentas de prueba (sin compartir credenciales)
1. Supabase → Authentication → Users → **Add user** → «Create new user», marca **Auto Confirm User**: `core.prueba.a@example.com` y `core.prueba.b@example.com`, cada una con una contraseña **que solo tú conoces** (no me las des; no se guardan en el repositorio).
2. Dime «cuentas creadas»: yo ejecuto `supabase/propuestas/core/datos_de_prueba.sql` por el flujo (si las cuentas no existen, no hace nada; rechaza a cualquier persona de NEXA) y te doy `EMPRESA_A` / `EMPRESA_B`.
3. En tu computadora (con Deno): `read -s A_PASS; read -s B_PASS; export A_PASS B_PASS; EMPRESA_A=<uuid> EMPRESA_B=<uuid> deno run -A pruebas/core/verificacion_real.ts` → debe terminar en `VERIFICACION REAL OK`. Comprueba con JWT reales: cada cuenta ve solo su empresa, no obtiene permisos en la ajena, no usa plataforma ni funciones internas, JWT alterado rechazado y **cierre de sesión = acceso cortado al instante**.
4. Retiro: `supabase/propuestas/core/retirar_datos_de_prueba.sql` (yo, con tu orden) y borrar las dos cuentas en el Dashboard.

## Procedimiento B · administrador maestro (sin compartir credenciales)
1. **Confirmación:** el UUID `4049acab-9e63-4b37-8fa7-ae40d26fbdc3` (carlosgamez, admin de NEXA) está en `supabase/propuestas/core/registrar_admin_maestro.sql`, que además comprueba que corresponde a ese login. Cuando lo confirmes, lo ejecuto por el flujo (alta idempotente y auditada; no crea empresas ni módulos).
2. **Segundo factor:** en tu computadora `EMAIL=<tu correo> PASS=<tu contraseña> deno run -A core/herramientas/inscribir_totp.ts` (lee la URL y la clave pública de `nexa/config.js`; muestra el secreto del TOTP una vez; no imprime credenciales ni tokens). Registra el secreto en tu app autenticadora y escribe el código.
3. **Verificación real:** `EMAIL=… PASS=… deno run -A core/herramientas/verificar_admin_maestro.ts` → sin TOTP la plataforma se niega (`CORE_MFA_REQUERIDA`), con aal2 funciona, y al cerrar sesión el JWT deja de servir.
4. Mientras no exista el panel maestro (D6), el administrador usa la API `api.pla_*` con un JWT aal2; el login normal de NEXA no cambia.
