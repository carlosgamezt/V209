# NEXA FEL · punto de restauración de TEST — commit `084906d`

Estado al cierre de la estabilización técnica (nexa-fel-test, solo TEST; producción bloqueada).

- **Commit:** `084906d` (ramas `fel-finalizacion-20261129` y `fel-work-local`).
- **Restauración:** rama `restauracion/fel-test-084906d` y etiqueta `fel-test-estable-084906d`. Anteriores: `-7967e0b`, `-4ea945a`, `-4515b17`.
- **CI de referencia (ejecución 46808770632, siete jobs en verde):** Función fel-api (Deno) · Interfaz (modo demostración) · Integración con Supabase local real · Propuestas SQL (PostgreSQL local) · Migraciones y RLS (Supabase local) · Agente local en Windows · Salvaguarda de la plataforma «rls_auto_enable».
- **Página:** https://nexa-fel-test-web.pages.dev (despliegue del motor con registro de proveedor y ambiente).

## Migraciones de la cadena (tools/cadena-migraciones.lista), aplicadas en nexa-fel-test hasta M-Z15

| Orden | Id | Archivo | Requiere | Nota |
|---|---|---|---|---|
| 01 | base | `supabase/migrations/*.sql` | - | Migraciones 1–30 del proyecto (proyecto vacío). La 28 (endurecimiento), la 29 (digifact_operaciones) y la 30 (fel_tipos_dte) son prerrequisito de correo, mig31 y mig32. |
| 02 | correo | `docs/migracion-correo/20261121000100_fel_correo_envios.sql` | base | Historial de envíos (envios_correo). ANTES de M-X (estado de entrega) y de M-V1 (privilegios de nexa_sys sobre envios_correo). |
| 03 | mig31 | `docs/migracion-31/20261125000100_fel_certificacion_test_tipos.sql` | base | Certificación de NCRE en Digifact TEST (fel_tipos_dte.certificacion_test). Requiere migraciones 29 y 30. |
| 04 | M-D | `docs/multiempresa/propuesta/M-D_permisos.sql` | base | Permisos de configuración fiscal y Digifact por empresa. |
| 05 | M-A | `docs/multiempresa/propuesta/M-A_emisor_fiscal.sql` | M-D | Emisor fiscal versionado. |
| 06 | M-B | `docs/multiempresa/propuesta/M-B_digifact_config.sql` | M-A,M-D | Conexión con Digifact por empresa. |
| 07 | M-C | `docs/multiempresa/propuesta/M-C_acceso_maestro.sql` | M-A,M-B | Acceso excepcional del administrador maestro. |
| 08 | M-F | `docs/multiempresa/propuesta/M-F_establecimientos_usuario.sql` | M-D,M-A,M-B,M-C | Establecimiento por usuario. |
| 09 | M-G | `docs/multiempresa/propuesta/M-G_sesion_admin.sql` | M-F,M-C | Funciones de administración con identidad de sesión (fel__sesion_empresa/maestro con token). |
| 10 | M-H | `docs/multiempresa/propuesta/M-H_admin_establecimientos.sql` | M-F,M-G | Administración de establecimientos. |
| 11 | M-X | `docs/multiempresa/propuesta/M-X_correo_destinatarios_prueba.sql` | correo,M-D,M-G | Destinatarios de prueba del correo y proveedor por empresa. DESPUÉS de M-D (y de M-G, para sus envoltorios de transición) y ANTES de M-I (M-I genera fel_ses_correo_* y M-N api.correo_*). |
| 11b | M-X2 | `docs/multiempresa/propuesta/M-X2_correo_consentimiento_test.sql` | M-X | Consentimiento declarado en TEST (columnas de consentimiento/vencimiento/baja con motivo en la tabla de M-X, contadores de TEST por día, funciones fel_op_correo_consentir/baja y fel_sys_correo_test_*). ADITIVA; DESPUÉS de M-X y ANTES de M-I/M-K/M-N (generan fel_ses_*, fel_ses_sys_* y api.*). Redefine (misma firma) la lista y el alta de M-X. |
| 12 | M-Z | `docs/multiempresa/propuesta/M-Z_logotipo_empresa.sql` | M-X | Logotipo por empresa [otro agente]. Por su cabecera: DESPUÉS de M-X y ANTES de M-I/M-K/M-N (estos generan fel_ses_logotipo_*, fel_ses_sys_logotipo_* y api.logotipo_*). |
| 13 | M-I | `docs/multiempresa/propuesta/M-I_envoltorios_sesion.sql` | M-G,M-X,M-X2,M-Z | Envoltorios fel_ses_* de todas las fel_op_* existentes. |
| 14 | M-J | `docs/multiempresa/propuesta/M-J_plataforma_y_auditoria.sql` | M-G,M-I | Plataforma y auditoría acotada. |
| 15 | M-K | `docs/multiempresa/propuesta/M-K_sistema_nexa_sys.sql` | M-G,M-I | Rol nexa_sys y envoltorios fel_ses_sys_*. |
| 16 | M-L | `docs/multiempresa/propuesta/M-L_rls_sesion_viva.sql` | base | Sesión viva y MFA real (fel__sesion_viva, fel__aal2, política restrictiva en tablas de empresa). |
| 17 | M-M | `docs/multiempresa/propuesta/M-M_identidad_auth.sql` | M-F,M-G,M-L | Identidad de Supabase Auth (fel__ctx). |
| 18 | M-N | `docs/multiempresa/propuesta/M-N_esquema_api.sql` | M-I,M-J,M-M,M-X,M-X2,M-Z | Esquema api (genera api.* de las fel_ses_*/fel_adm_*/fel_pla_*). |
| 19 | M-O | `docs/multiempresa/propuesta/M-O_lecturas_api.sql` | M-N | Lecturas por la Data API. |
| 20 | M-Q | `docs/multiempresa/propuesta/M-Q_agente_endurecimiento.sql` | M-K | Endurecimiento del protocolo del agente. |
| 21 | M-R | `docs/multiempresa/propuesta/M-R_parametros_clases.sql` | M-M,M-N | Parámetros por clase. |
| 22 | plazo | `docs/migracion-plazo-anulacion/20261129000100_fel_parametros_plazo_anulacion.sql` | base,M-R | Parámetros de plataforma del plazo de anulación (5 filas; internos: sin clase en M-R, no salen de la base). Solo inserta filas, idempotente. Después de M-R (la prueba de parámetros los admite como internos). |
| 23 | M-S | `docs/multiempresa/propuesta/M-S_lecturas_documentos.sql` | M-O,M-R | Lecturas de documentos. |
| 24 | M-T | `docs/multiempresa/propuesta/M-T_lecturas_restantes.sql` | M-O,M-R | Lecturas restantes. |
| 25 | M-U | `docs/multiempresa/propuesta/M-U_lecturas_paginadas.sql` | M-O | Lecturas paginadas. |
| 26 | M-V1 | `docs/multiempresa/propuesta/M-V1_lecturas_de_sistema.sql` | correo,M-K | Lecturas de los servicios del sistema y privilegios mínimos de nexa_sys (correo antes: concede sobre envios_correo). |
| 27 | M-V | `docs/multiempresa/propuesta/M-V_cierre_r3.sql` | M-V1,M-N | Cierre local de R3. |
| 28 | M-E | `docs/multiempresa/propuesta/M-E_rol_app.sql` | M-D,M-A,M-B,M-C,M-V | Rol nexa_app (concede sobre TODO lo existente: va después de las que crean funciones de sesión). |
| 29 | mig32 | `docs/migracion-32/20261126000100_fel_digifact_anulaciones.sql` | base,M-E,plazo | Almacén de anulaciones de Digifact TEST (requiere migraciones 28 y 29). DESPUÉS de M-E, no antes: si va antes, M-K genera `fel_ses_sys_digifact_anulacion_*` con p_actor y `prueba-rol-app` (con razón) rechaza que nexa_app ejecute funciones con p_actor. PRIVILEGIOS (resuelto): nexa_sys EJECUTA fel_sys_digifact_anulacion_{iniciar,cerrar} (delegables: nexa-sys fija la empresa y el actor desde el JWT); nexa_app solo LEE la tabla (SELECT + política, como digifact_operaciones) y no ejecuta nada. Prueba: docs/migracion-32/prueba-32.sql. |
| 30 | M-P | `docs/multiempresa/propuesta/M-P_agente_nivel_sistema.sql` | M-E | Corte del agente a nexa-sys (nexa_app pierde 9 fel_sys_*). Solo con la ruta del agente ya en nexa-sys (W5). |
| 31 | M-W0 | `docs/multiempresa/propuesta/M-W0_persona_auth.sql` | M-L,M-M,M-N | api.mi_persona (aditiva). Antes de activar FEL_AUTH=supabase y de M-W. |
| 32 | M-W | `docs/multiempresa/propuesta/M-W_retiro_login_demo.sql` | M-G,M-N,M-W0 | Retiro de demo_sesiones/demo_credenciales/demo_intentos y de los envoltorios con token (CIERRA R1). Exige respaldo previo. |
| 33 | M-Y | `docs/multiempresa/propuesta/M-Y_auditar_jwt.sql` | M-L,M-M,M-N,M-W0 | Auditoría con JWT y registro de accesos [otro agente]. Por su cabecera: antes o después de M-W. |
| 34 | M-Y2 | `docs/multiempresa/propuesta/M-Y2_cuentas_auth.sql` | M-W0,M-N,M-Y | Cuentas con Supabase Auth: MFA por rol e invitaciones [otro agente]. Redefine api.mi_persona (agrega campos). Antes o después de M-W. |
| 35 | M-CORE | `docs/multiempresa/propuesta/M-CORE_integracion_core.sql` | M-L,M-M,M-N,M-W0,M-E,M-V1,M-W | FEL como módulo remoto de CORE (sesión real de Supabase Auth + arrendamiento). Redefine fel__sesion_viva. DESPUÉS de M-W (no usa demo_*; la cadena lo ordena así) y de M-Y/M-Y2 (no depende de ellos). |
| 36 | M-Z2 | `docs/multiempresa/propuesta/M-Z2_nivel_autenticacion.sql` | M-L,M-M,M-N,M-CORE | Política de autenticación por rol y sensibilidad: clases de nivel (aal2 real / administrativa / fiscal_emision), nivel «reforzada» por código de correo (NO es aal2) y excepción del rol emisor, TODO APAGADO por defecto (parámetros en 0). Reclasifica los envoltorios api.* (los de aal2 que no se nombran siguen en aal2 real). DESPUÉS de M-CORE y de M-Y2 (cubre sus funciones). |
| 37 | M-Z3 | `docs/multiempresa/propuesta/M-Z3_dispositivos.sql` | M-Z2 | Dispositivos reconocidos (huella SHA-256, caducidad, revocación) y revocación de sesiones por el administrador de la empresa. Plantilla reutilizable por otros productos (un proyecto de Supabase por producto). |
| 38 | M-Z4 | `docs/multiempresa/propuesta/M-Z4_limites_correo_autenticacion.sql` | M-Z2 | Límites de consumo y alertas del correo de AUTENTICACIÓN (códigos de verificación reforzada): topes por persona y por proyecto, espera creciente, alerta al 80 %, bloqueo seguro al 100 %. Sin ampliaciones automáticas. |
| 39 | M-Z8 | `docs/multiempresa/propuesta/M-Z8_indices_flujo.sql` | M-E | Dos índices justificados por medición local (documentos por cliente; auditoría por entidad y acción): sin cambios de tablas, políticas ni permisos. |
| 40 | M-Z9 | `docs/multiempresa/propuesta/M-Z9_idempotencia_solicitud.sql` | M-Z8 | Idempotencia persistente de «Guardar y certificar»: solicitud_id y huella en documentos, índice único por empresa y función nueva con envoltorio de sesión; aditiva, sin RLS ni tablas nuevas. |
| 41 | M-Z10 | `docs/multiempresa/propuesta/M-Z10_api_guardar_solicitud.sql` | M-Z9 | Publica api.documento_guardar_solicitud (la Data API solo ve el esquema api): corrige que M-Z9 no la publicó. Aditiva; sin RLS ni tablas. |
| 42 | M-Z11 | `docs/multiempresa/propuesta/M-Z11_estado_basico.sql` | M-Z10 | api.estado_basico: lo indispensable para abrir la aplicación sin leer los catálogos completos de clientes y productos. Aditiva; SECURITY INVOKER; sin RLS ni tablas. |
| 43 | M-Z12 | `docs/multiempresa/propuesta/M-Z12_canal_certificacion.sql` | M-Z11 | Canal REAL (proveedor y ambiente) de las certificaciones de Digifact en el listado: ayudante DEFINER acotado a la empresa de la sesión + api.documentos_listar la completa. Aditiva; sin tablas ni RLS nuevos. |
| 44 | M-Z13 | `docs/multiempresa/propuesta/M-Z13_canal_alcance.sql` | M-Z12 | Acota el ayudante del canal de certificación al mismo permiso y alcance de establecimiento que la RLS de documentos. Aditiva; sin privilegios nuevos. |
| 45 | M-Z14 | `docs/multiempresa/propuesta/M-Z14_ambiente_operacion.sql` | M-Z13 | Registro persistente de proveedor y ambiente por operación de Digifact (columnas nulas, valores válidos, inmutables); relleno solo con evidencia de auditoría; el ayudante lee el ambiente registrado. Aditiva; sin cambiar el motor. |
| 46 | M-Z15 | `docs/multiempresa/propuesta/M-Z15_ambiente_obligatorio.sql` | M-Z14 | Proveedor y ambiente obligatorios por operación (valida registros existentes, NOT NULL, UPDATE de nexa_app solo en las columnas necesarias). Requiere el motor que los escribe. |

Las últimas: **M-Z9** idempotencia por solicitud · **M-Z10** publicación en `api` · **M-Z11** estado básico · **M-Z12** canal real de la certificación en el listado · **M-Z13** ayudante acotado a permiso y alcance · **M-Z14** registro de proveedor y ambiente (relleno solo con evidencia: 82 operaciones) · **M-Z15** proveedor y ambiente obligatorios (NOT NULL; `nexa_app` sin UPDATE de esas columnas).

Reversiones: en el bloque inverso de la lista (Z15 → Z9 primero). Las de M-Z9 y M-Z14 conservan columnas con datos; `reversion-SOLO-PRUEBAS-conservados.sql` solo se usa en la base efímera de pruebas.

## Pendientes conocidos
- Correo posterior por Digifact: esperando su respuesta.
- Antes de producción: ambiente `produccion` en el adaptador (hoy solo `test`), y validación física de impresión (tickets 58/80 mm, carta, A4) y Android.
- Siguiente etapa: rediseño visual y funcional, solo con referencias y aprobación previas.
