# NEXA CORE · documento de continuidad (léelo primero en un chat nuevo)
Actualizado: 29-nov-2026. Complementa `CLAUDE.md` y `docs/egress/ESTADO-PRODUCCION.md`. Reglas permanentes: `CLAUDE.md` §2.

## Modalidad de trabajo vigente
El propietario autorizó (29-nov) trabajo autónomo sobre NEXA CORE: desarrollar, probar, publicar y verificar sin pedir confirmaciones técnicas menores. Siguen vigentes: no exponer credenciales, no debilitar RLS ni controles, no generar costos, no tocar NEXA FEL (su candidato estable) ni cambiar permisos de Operaciones, **CORE no es todavía la fuente de verdad de la identidad de Operaciones** (requiere autorización expresa). Solo se detiene por: riesgo de pérdida de datos, costos, cambios irreversibles, su contraseña o segundo factor personal, aprobaciones obligatorias solo suyas, cuotas.

## Estado vigente (29-nov-2026, REAL en pa carlos; detalle en `docs/egress/ESTADO-PRODUCCION.md`)
- **Aplicado:** fase 0 de CORE, administrador maestro (1), panel maestro API (55 funciones `api`), privilegios mínimos (lote `h1`), sin exposición automática (lote `d1`), pasarela `core-modulos` desplegada, **fase 2 de Operaciones (espejo: 1 empresa, 54 membresías, `r_muzz98k1` excluido)**. NEXA v519 (MFA + enlace al panel) y `nexa/core.html` publicados.
- **Validado de verdad:** validación real con cuentas temporales ×2 (109/109 cada una, antes y después de la fase 2; retiro con 0 residuos), verificación anónima 18/18, verificación de fase 0 `ok`, huella de `public` idéntica en todo el proceso.
- **No es todavía:** CORE como fuente de identidad de Operaciones (fase 3, requiere autorización expresa); ningún módulo remoto conectado (el primero será Hotel); `CORE_DB_URL` dedicado (opcional).
- **Lo que solo puede hacer el propietario:** inscribir su TOTP desde 🔐 en NEXA e iniciar `core.html` con aal2; probar v517–v519 en Android/PC reales; decidir `PHOTO_AUTH=enforce` tras revisar `photo_auth_deny`; retirar `CRON_SECRET`.
- **Siguiente paso exacto:** (1) propietario: MFA y uso del panel; (2) decidir la fase 3 (identidad de Operaciones en CORE: lectura primero, doble escritura después, sin interrumpir); (3) NEXA Hotel: aplicar `hotel/migraciones/H00` como módulo local sobre CORE y construir su interfaz (`docs/HOTEL-INICIO.md`).

## Mapa del repositorio (CORE)
- `core/supabase/migraciones/C00…C15` (+ `reversion.sql`): esquemas `core` (interno), `api` (personas y plataforma), `core_sys` (módulos remotos), `core_rls` (RLS de módulos locales). `core/herramientas/generar_*.py` generan los archivos de producción a partir de ellas (`--verificar` en la suite).
- `supabase/auto/core_*.sql`: lo que se aplica solo al llegar a `main`: `core_fase0` (instalación), `core_admin_maestro`, `core_panel_maestro` (C13+C14+C15), `core_privilegios_minimos`, `core_sin_exposicion_automatica`. Todos: una transacción, verificación con personas reales, se deshacen solos si algo cambia.
- `supabase/functions/core-modulos/`: pasarela firmada (Ed25519) para módulos remotos; `core/sdk/` SDK y módulo simulado.
- `nexa/core.html`: **panel maestro** (misma sesión de NEXA; solo `api.pla_*`; exige administrador de plataforma + MFA aal2). `nexa/index.html` v519: botón 🔐 «Seguridad de la cuenta» (MFA, piloto `mfaUi:'admin'`) y enlace al panel.
- `hotel/`: base del módulo NEXA Hotel sobre CORE (esquema `hot`, H00) — ver `docs/HOTEL-INICIO.md`.
- `supabase/propuestas/core/`: fase 2 de Operaciones (`core_fase2_operaciones.sql`, preparada), plantillas de la validación real, retiro.
- `.github/workflows/core-validacion-real.yml`: validación con HTTP/JWT reales con cuentas temporales (se retiran siempre). `consulta-supabase.yml`: SQL de solo lectura (`supabase/consultas/core_*.sql`).
- Pruebas: `pruebas/core/suite_core.sh` (suite integral de CORE), `pruebas/hotel/`, `pruebas/egress/suite_integral.sh` (NEXA).

## Cómo operar sin intervención del propietario
- SQL de diagnóstico: crear `supabase/consultas/<x>.sql` (solo SELECT) y lanzar el flujo «Consultar Supabase» (`actions_run_trigger`, `consulta-supabase.yml`, entrada `archivo`).
- SQL de cambio: archivo idempotente en `supabase/auto/` con verificación interna; llega con push a `main`.
- Validación real: lanzar «NEXA CORE · validación real (cuentas temporales)» (`accion: validar`).
- El sandbox solo llega al host de pa carlos para pruebas anónimas (`pruebas/core/verificacion_anonima.sh`).

## Reversiones
- Privilegios mínimos: `select core.privilegios_minimos_revertir('h1');` — exposición automática: `select core.exposicion_automatica_revertir('d1');`
- Integración de Operaciones (fase 2): `select core.revertir_integracion_operaciones();` (retira solo el espejo; NEXA intacto).
- Panel/NEXA v519: volver a v517/v518 publicando el commit anterior de `nexa/` (los datos no cambian); MFA oculta con `mfaUi:false`.
- CORE completo (solo ensayo): `core/supabase/migraciones/reversion.sql`.
