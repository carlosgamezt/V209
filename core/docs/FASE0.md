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

## Procedimiento A · cuentas de prueba y verificación automática (sin compartir credenciales)
**Una sola vez (configuración en GitHub, ~5 minutos):**
1. Supabase → Authentication → Users → **Add user** → «Create new user» + **Auto Confirm User**: `core.prueba.a@example.com` y `core.prueba.b@example.com`, cada una con una contraseña **que solo tú conoces** (no me las des).
2. GitHub → repositorio `V209` → **Settings → Environments → New environment** → nombre exacto `core-verificacion-real`.
3. En ese entorno: **Required reviewers** → añádete a ti (deja «Prevent self-review» **desmarcado**, para poder aprobar tus propias ejecuciones). **Deployment branches and tags** → «Selected branches and tags» → añade `main`. Guarda («Save protection rules»).
4. En el mismo entorno → **Environment secrets → Add secret**: `CORE_PRUEBA_A_PASS` = contraseña de la cuenta A; `CORE_PRUEBA_B_PASS` = contraseña de la cuenta B. (Los secretos de entorno solo se entregan al flujo **después de tu aprobación**; GitHub los enmascara en los registros.)
5. Comprueba que ya existen los secretos del repositorio `SUPABASE_ACCESS_TOKEN` y `SUPABASE_PROJECT_REF` (los usan los flujos actuales); no hay que crear nada más ni usar la clave `service_role`.

**Cada ejecución:** Actions → «NEXA CORE · verificación real (cuentas de prueba)» → **Run workflow** (rama `main`) → elige la acción → el flujo queda «Waiting» → **Review deployments → Approve**.
- `crear_datos`: crea las dos empresas de prueba (cada cuenta propietaria de una). Si las cuentas no existen, no hace nada.
- `verificar`: con JWT reales comprueba aislamiento entre empresas, permisos, rechazo de JWT alterado y **cierre de sesión = acceso cortado al instante**. Termina en `VERIFICACION REAL OK (N comprobaciones)`. No imprime contraseñas, tokens ni claves.
- `retirar_datos`: **limpieza**: borra las dos empresas de prueba, sus perfiles y **las dos cuentas de prueba de Auth** (comprueba que no sean personas de NEXA; la auditoría, inmutable, se conserva). Después puedes borrar los dos secretos de entorno.
Límites del flujo: solo corre desde `main`, exige revisor, comprueba que el proyecto es pa carlos (`znicbyzszdztwyecydbl`), ejecuta únicamente tres archivos SQL fijos del repositorio y no admite entradas libres.

## Procedimiento B · administrador maestro (sin compartir credenciales)
1. **Confirmación:** el UUID `4049acab-9e63-4b37-8fa7-ae40d26fbdc3` (carlosgamez, admin de NEXA) está en `supabase/propuestas/core/registrar_admin_maestro.sql`, que además comprueba que corresponde a ese login. Cuando lo confirmes, lo ejecuto por el flujo (alta idempotente y auditada; no crea empresas ni módulos).
2. **Segundo factor:** en tu computadora `EMAIL=<tu correo> PASS=<tu contraseña> deno run -A core/herramientas/inscribir_totp.ts` (lee la URL y la clave pública de `nexa/config.js`; muestra el secreto del TOTP una vez; no imprime credenciales ni tokens). Registra el secreto en tu app autenticadora y escribe el código.
3. **Verificación real:** `EMAIL=… PASS=… deno run -A core/herramientas/verificar_admin_maestro.ts` → sin TOTP la plataforma se niega (`CORE_MFA_REQUERIDA`), con aal2 funciona, y al cerrar sesión el JWT deja de servir.
4. Mientras no exista el panel maestro (D6), el administrador usa la API `api.pla_*` con un JWT aal2; el login normal de NEXA no cambia.
