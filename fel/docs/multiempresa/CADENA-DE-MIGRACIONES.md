# Cadena ÚNICA y ORDENADA de migraciones para `nexa-fel-test`

Estado: **probada SOLO en local** (PostgreSQL 16 temporal; sin red, sin credenciales, sin proyectos de Supabase). Nada se aplica en ningún proyecto sin autorización expresa y solo en `nexa-fel-test`.
Una sola fuente de verdad: `tools/cadena-migraciones.lista` (orden, dependencias, reversión de cada paso). El guion `tools/cadena-migraciones.sh` la lee y:
- `tabla` imprime la tabla de dependencias de abajo (esta sección se genera con él);
- `validar` comprueba sin base de datos que cada dependencia va **antes**, que existen los archivos y que **cada paso tiene reversión**;
- `todo` (por omisión) aplica toda la cadena en PostgreSQL temporal, **una transacción por paso**, con verificación entre uno y otro, luego **revierte todo en orden inverso** y **reaplica**;
- `core` (atajo) aplica la cadena sin pruebas y corre solo las de M-CORE; `FEL_CADENA_PARAR_EN=<id>` aplica hasta ese paso; `FEL_CADENA_SIN_PRUEBAS=1`, `FEL_CADENA_SIN_MP=1` (omite el corte M-P), `FEL_CADENA_MANTENER=1` (deja el PostgreSQL vivo para depurar).

## Qué se verifica entre un paso y el siguiente
1. **Invariantes de `SECURITY DEFINER`** (`auditoria-definer.sql`): todas con `search_path` vacío y ninguna ejecutable por `anon`/`PUBLIC`. Tras CADA paso y tras CADA reversión.
2. **Huella estructural** (`tools/cadena-huella.sql`: funciones con su definición y privilegios, tablas con columnas, RLS y privilegios, políticas, disparadores, restricciones, índices, catálogo de permisos, roles). Se guarda tras cada paso. En la reversión, tras cada paso «estricto» la huella debe ser **idéntica** a la del paso anterior; al terminar, idéntica a la de las migraciones base.
3. Verificaciones de solo lectura donde existen (`verificacion.sql` tras M-C, la del correo y la de la migración 31).
4. **Puntos de control con las pruebas ya existentes**, ahora con toda la cadena anterior presente: tras M-V (`prueba-multiempresa`, `prueba-establecimientos`); tras M-E, en una copia con la fixture (`prueba-rol-app`, `-sesion-admin`, `-admin-establecimientos`, `-envoltorios` **como `nexa_app`**, `prueba-nexa-sys` **como `nexa_sys`**, RLS de sesión viva, identidad de Auth, lecturas, parámetros, documentos, cierre de R3); tras M-W0 (`prueba-persona-auth`); desde M-W una **base paralela con datos** (fixture aplicada antes de M-W) recibe los mismos pasos y las pruebas de M-W (con datos), y tras M-CORE (`prueba-core` con y sin datos, **`prueba-core-roles` conectado como `nexa_app` y como `nexa_sys`**, identidad, lecturas).

## Tabla de dependencias (orden de aplicación)
| # | Paso | Archivo | Requiere | Reversión | Notas |
|---|---|---|---|---|---|
| 01 | **base** | `*.sql` | - | — | Migraciones 1–30 del proyecto (proyecto vacío). La 28 (endurecimiento), la 29 (digifact_operaciones) y la 30 (fel_tipos_dte) son prerrequisito de correo, mig31 y mig32. |
| 02 | **correo** | `20261121000100_fel_correo_envios.sql` | base | `reversion-correo.sql` | Historial de envíos (envios_correo). ANTES de M-X (estado de entrega) y de M-V1 (privilegios de nexa_sys sobre envios_correo). |
| 03 | **mig31** | `20261125000100_fel_certificacion_test_tipos.sql` | base | `reversion-31.sql` | Certificación de NCRE en Digifact TEST (fel_tipos_dte.certificacion_test). Requiere migraciones 29 y 30. |
| 04 | **M-D** | `M-D_permisos.sql` | base | `reversion.sql` | Permisos de configuración fiscal y Digifact por empresa. |
| 05 | **M-A** | `M-A_emisor_fiscal.sql` | M-D | `reversion.sql` | Emisor fiscal versionado. |
| 06 | **M-B** | `M-B_digifact_config.sql` | M-A, M-D | `reversion.sql` | Conexión con Digifact por empresa. |
| 07 | **M-C** | `M-C_acceso_maestro.sql` | M-A, M-B | `reversion.sql` | Acceso excepcional del administrador maestro. |
| 08 | **M-F** | `M-F_establecimientos_usuario.sql` | M-D, M-A, M-B, M-C | `reversion.sql` | Establecimiento por usuario. |
| 09 | **M-G** | `M-G_sesion_admin.sql` | M-F, M-C | `reversion.sql` | Funciones de administración con identidad de sesión (fel__sesion_empresa/maestro con token). |
| 10 | **M-H** | `M-H_admin_establecimientos.sql` | M-F, M-G | `reversion.sql` | Administración de establecimientos. |
| 11 | **M-X** | `M-X_correo_destinatarios_prueba.sql` | correo, M-D, M-G | `reversion-M-X.sql` | Destinatarios de prueba del correo y proveedor por empresa. DESPUÉS de M-D (y de M-G, para sus envoltorios de transición) y ANTES de M-I (M-I genera fel_ses_correo_* y M-N api.correo_*). |
| 12 | **M-Z** | `M-Z_logotipo_empresa.sql` | M-X | `reversion-M-Z.sql` | (condicionado: se omite si el archivo no existe) Logotipo por empresa [otro agente]. Por su cabecera: DESPUÉS de M-X y ANTES de M-I/M-K/M-N (estos generan fel_ses_logotipo_*, fel_ses_sys_logotipo_* y api.logotipo_*). |
| 13 | **M-I** | `M-I_envoltorios_sesion.sql` | M-G, M-X, M-Z | `reversion.sql` | Envoltorios fel_ses_* de todas las fel_op_* existentes. |
| 14 | **M-J** | `M-J_plataforma_y_auditoria.sql` | M-G, M-I | `reversion.sql` | Plataforma y auditoría acotada. |
| 15 | **M-K** | `M-K_sistema_nexa_sys.sql` | M-G, M-I | `reversion-M-K.sql` | Rol nexa_sys y envoltorios fel_ses_sys_*. |
| 16 | **M-L** | `M-L_rls_sesion_viva.sql` | base | `reversion-M-L.sql` | Sesión viva y MFA real (fel__sesion_viva, fel__aal2, política restrictiva en tablas de empresa). |
| 17 | **M-M** | `M-M_identidad_auth.sql` | M-F, M-G, M-L | `reversion-M-M-N-O.sql` | Identidad de Supabase Auth (fel__ctx). |
| 18 | **M-N** | `M-N_esquema_api.sql` | M-I, M-J, M-M, M-X, M-Z | `reversion-M-M-N-O.sql` | Esquema api (genera api.* de las fel_ses_*/fel_adm_*/fel_pla_*). |
| 19 | **M-O** | `M-O_lecturas_api.sql` | M-N | `reversion-M-M-N-O.sql` | Lecturas por la Data API. |
| 20 | **M-Q** | `M-Q_agente_endurecimiento.sql` | M-K | `reversion-M-Q.sql` | Endurecimiento del protocolo del agente. |
| 21 | **M-R** | `M-R_parametros_clases.sql` | M-M, M-N | `reversion-M-R.sql` | Parámetros por clase. |
| 22 | **plazo** | `20261129000100_fel_parametros_plazo_anulacion.sql` | base, M-R | `reversion.sql` | Parámetros de plataforma del plazo de anulación (5 filas; internos: sin clase en M-R, no salen de la base). Solo inserta filas, idempotente. Después de M-R (la prueba de parámetros los admite como internos). |
| 23 | **M-S** | `M-S_lecturas_documentos.sql` | M-O, M-R | `reversion-M-S.sql` | Lecturas de documentos. |
| 24 | **M-T** | `M-T_lecturas_restantes.sql` | M-O, M-R | `reversion-M-T.sql` | Lecturas restantes. |
| 25 | **M-U** | `M-U_lecturas_paginadas.sql` | M-O | `reversion-M-U.sql` | Lecturas paginadas. |
| 26 | **M-V1** | `M-V1_lecturas_de_sistema.sql` | correo, M-K | `reversion-M-V.sql` | Lecturas de los servicios del sistema y privilegios mínimos de nexa_sys (correo antes: concede sobre envios_correo). |
| 27 | **M-V** | `M-V_cierre_r3.sql` | M-V1, M-N | `reversion-M-V.sql` | Cierre local de R3. |
| 28 | **M-E** | `M-E_rol_app.sql` | M-D, M-A, M-B, M-C, M-V | `reversion-M-E.sql` | Rol nexa_app (concede sobre TODO lo existente: va después de las que crean funciones de sesión). |
| 29 | **mig32** | `20261126000100_fel_digifact_anulaciones.sql` | base, M-E, plazo | `reversion-32.sql` | Almacén de anulaciones de Digifact TEST (requiere migraciones 28 y 29). DESPUÉS de M-E, no antes: si va antes, M-K genera `fel_ses_sys_digifact_anulacion_*` con p_actor y `prueba-rol-app` (con razón) rechaza que nexa_app ejecute funciones con p_actor. PRIVILEGIOS (resuelto): nexa_sys EJECUTA fel_sys_digifact_anulacion_{iniciar,cerrar} (delegables: nexa-sys fija la empresa y el actor desde el JWT); nexa_app solo LEE la tabla (SELECT + política, como digifact_operaciones) y no ejecuta nada. Prueba: docs/migracion-32/prueba-32.sql. |
| 30 | **M-P** | `M-P_agente_nivel_sistema.sql` | M-E | `reversion-M-P.sql` | [corte] Corte del agente a nexa-sys (nexa_app pierde 9 fel_sys_*). Solo con la ruta del agente ya en nexa-sys (W5). |
| 31 | **M-W0** | `M-W0_persona_auth.sql` | M-L, M-M, M-N | `reversion-M-W0.sql` | api.mi_persona (aditiva). Antes de activar FEL_AUTH=supabase y de M-W. |
| 32 | **M-W** | `M-W_retiro_login_demo.sql` | M-G, M-N, M-W0 | `reversion-M-W.sql` | [respaldo] Retiro de demo_sesiones/demo_credenciales/demo_intentos y de los envoltorios con token (CIERRA R1). Exige respaldo previo. |
| 33 | **M-Y** | `M-Y_auditar_jwt.sql` | M-L, M-M, M-N, M-W0 | `reversion-M-Y.sql` | (condicionado: se omite si el archivo no existe) Auditoría con JWT y registro de accesos [otro agente]. Por su cabecera: antes o después de M-W. |
| 34 | **M-Y2** | `M-Y2_cuentas_auth.sql` | M-W0, M-N, M-Y | `reversion-M-Y2.sql` | (condicionado: se omite si el archivo no existe) Cuentas con Supabase Auth: MFA por rol e invitaciones [otro agente]. Redefine api.mi_persona (agrega campos). Antes o después de M-W. |
| 35 | **M-CORE** | `M-CORE_integracion_core.sql` | M-L, M-M, M-N, M-W0, M-E, M-V1, M-W | `M-CORE_reversion.sql` | FEL como módulo remoto de CORE (sesión real de Supabase Auth + arrendamiento). Redefine fel__sesion_viva. DESPUÉS de M-W (no usa demo_*; la cadena lo ordena así) y de M-Y/M-Y2 (no depende de ellos). |
| 36 | **M-Z2** | `M-Z2_nivel_autenticacion.sql` | M-L, M-M, M-N, M-CORE | `reversion-M-Z2.sql` | [politica] Política de autenticación por rol y sensibilidad: clases de nivel, verificación reforzada por código de correo (NO es aal2) y excepción del rol emisor, TODO APAGADO por defecto. Ver `POLITICA-AUTENTICACION-POR-ROL.md`. En el modo remoto solo con `FEL_CADENA_REMOTO_POLITICA=1`. |
| 37 | **M-Z3** | `M-Z3_dispositivos.sql` | M-Z2 | `reversion-M-Z3.sql` | [politica] Dispositivos reconocidos (huella SHA-256, caducidad, revocación) y revocación de sesiones por el administrador de la empresa. En el modo remoto solo con `FEL_CADENA_REMOTO_POLITICA=1`. |

Orden de REVERSIÓN: M-Z3 → M-Z2 → M-CORE → M-Y2 → M-Y → M-W → M-W0 → M-P → mig32 → M-E → M-V → M-U → M-T → M-S → M-R → M-Q → M-M-N-O → M-L → M-A-J → M-K → M-Z → M-X → mig31 → correo → base

Las dependencias de la columna «Requiere» son **duras**: `validar` falla si alguna va después. Las propuestas M-Y, M-Y2 y M-Z (otros trabajos en curso) existen ya y entran en su punto; si un archivo opcional aún no existiera, el paso se **omite con aviso** y entra en el mismo punto cuando exista.

## Por qué ese orden (lo que la cadena descubrió al probarlo de verdad)
- **correo antes de M-X y de M-V1**: M-X ajusta `envios_correo` (si no existe, omite el estado de entrega) y M-V1 concede a `nexa_sys` sobre ella solo si existe.
- **M-X y M-Z después de M-G y antes de M-I**: M-I genera `fel_ses_correo_*`/`fel_ses_logotipo_*`, M-K los `fel_ses_sys_*` y M-N los `api.correo_*`/`api.logotipo_*` a partir de lo que ya exista; M-X crea sus envoltorios de transición solo si existe M-G.
- **migración 32 DESPUÉS de M-E (hallazgo)**: si va antes de M-K, el generador de M-K crea `fel_ses_sys_digifact_anulacion_*` (con `p_actor`) y `prueba-rol-app` rechaza —con razón— que `nexa_app` ejecute funciones con `p_actor`. Además **sus funciones no tienen privilegios para `nexa_app` ni `nexa_sys`**: la ruta de anulación de Digifact por la arquitectura de `nexa-sys` queda **por decidir** (trabajo de anulaciones).
- **M-L tiene reversión propia nueva** (`reversion-M-L.sql`): ninguna reversión existente retiraba la política `sesion_viva` ni `fel__sesion_viva`/`fel__aal2`.
- **M-W y M-Y/M-Y2**: sus cabeceras dicen «antes o después de M-W»; se aplican después (el estado final es el de «sin sesión propia»).
- **M-CORE al final**: no usa `demo_*`, pero la cadena lo ordena después de M-W (decisión en `INTEGRACION-CORE.md` §0); redefine `fel__sesion_viva` y su reversión la restaura exacta.
- **M-P (corte del agente)** se aplica tras M-E (flag `corte`; se puede omitir con `FEL_CADENA_SIN_MP=1`).

## Defectos de exactitud encontrados y corregidos en reversiones/pruebas ya existentes
La huella estructural reveló que **tres cosas anteriores no eran exactas** (ahora lo son, y la cadena lo vigila):
1. `reversion-M-W.sql` restauraba `demo_credenciales` con otras restricciones (`usuario` con otro patrón, sin los `check` de `nombre`/`descripcion`, `on delete cascade` en `user_id`) y sin la política restrictiva `sesion_viva` de M-L → ahora restaura **exactamente** la definición de la migración 8 y la política.
2. `reversion-M-Q.sql` restituía `fel_sys_agente_vincular`/`fel_sys_agente_autenticar` con el mismo comportamiento pero **texto distinto** → ahora con el texto exacto de la migración 11.
3. `prueba-rol-app.sql` tenía el recuento de funciones de `nexa_app` fijo en 137: con M-X y M-Z entran 15 envoltorios `fel_ses_*` más (152). Se midió por familias (`fel_ses_*` 69→84; `fel_pla_*` 36, `fel_adm_*` 20, `fel_sys_*` 9 y 3 ayudantes **sin cambio**) y la prueba ahora exige «todos los `fel_ses_*` + 68 fijas».
Además: los roles `nexa_app`/`nexa_sys` son **del clúster, no de la base**: para revertir M-E hay que retirar antes cualquier otra base del mismo clúster que conserve privilegios (el guion elimina su base paralela de pruebas antes de revertir; en `nexa-fel-test` hay una sola base).

## Resultado de la última ejecución (`bash tools/cadena-migraciones.sh todo`, local, PostgreSQL 16 temporal)
34 pasos aplicados en orden (M-Y, M-Y2 y M-Z incluidos: ya existen) · **151 comprobaciones en verde, 0 fallos** · 50 pruebas de los puntos de control (incluidas las **de rol real** `nexa_app`/`nexa_sys` y las de M-CORE con y sin datos) · **16 reversiones «estrictas» con huella idéntica a la del paso anterior**, el resto aplicadas, y la huella final **idéntica a la de las migraciones base** · la cadena completa se **reaplica limpia** tras revertirla. Nada de esto se probó en `nexa-fel-test` (hospedado).

Modo remoto (proyecto de pruebas hospedado): `cadena-migraciones.sh remoto` (guardas de `hospedado-comun.sh`); ver `PROCEDIMIENTO-HOSPEDADO-CONSOLIDADO.md`. Última ejecución local: 35 pasos, 54 pruebas de puntos de control, reversión estricta y reaplicación en verde.

## Cómo reproducirlo
```
bash tools/cadena-migraciones.sh validar     # sin base de datos
bash tools/cadena-migraciones.sh todo        # aplicar + revertir todo + reaplicar (varios minutos)
bash tools/cadena-migraciones.sh tabla       # esta tabla
```
