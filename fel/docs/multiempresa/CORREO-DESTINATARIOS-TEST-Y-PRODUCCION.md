# Correo de facturas · destinatarios TEST / PRODUCCION, proveedor por empresa y diagnóstico

Estado: **implementado y probado en local/simulado. Nada aplicado en ningún proyecto real, sin envíos reales, sin commit.** Qué falta verificar en hospedado: sección 9.

> **Actualización 29-nov-2026 (continuación):** los pendientes 2, 3 y 6 de la sección 9 se resolvieron en local — logotipo por empresa (M-Z), correo personalizado con logotipo en línea y «Certificado por Digifact», webhook de Resend en `nexa-sys` con firma, lista de funciones de `nexa-sys`, gestión de destinatarios (importar, historial) y el script de migraciones en orden. Ver **`CORREO-LOGOTIPO-Y-PERSONALIZACION.md`**. Lo que sigue siendo del propietario/hospedado está en su sección 11.

## 1. Diagnóstico (el caso reportado: «solo llega a mi correo»)
Captura del propietario: «Nueva factura» con «Enviar factura por correo» y `yulisa5053@gmail.com`; la pantalla decía «El servidor comprobará que el destinatario esté autorizado» y el correo no salió.

| Pregunta | Respuesta (verificada leyendo el código; lo hospedado NO está verificado) |
|---|---|
| ¿Dónde está la autorización? | **En NEXA FEL, en el servidor.** Camino Digifact: `src/api_digifact.ts` (`pedirCorreo`) + `src/digifact_correo_entorno.ts`. Camino propio: `src/correo/servicio.ts` (paso 4 de `enviar`). Antes de este cambio las dos tenían su propia lista. |
| ¿Hay lista de destinatarios (allowlist)? | **Sí, dos listas cerradas fijadas por variables de entorno del DESPLIEGUE:** `FEL_DIGIFACT_CORREO_DESTINATARIOS` (+ `FEL_DIGIFACT_CORREO_EMPRESA`, **una sola empresa**) y `FEL_CORREO_DESTINATARIOS`. Cambiar una lista exigía redesplegar. Sin lista, nada salía. |
| ¿Es de NEXA FEL o de Digifact TEST? | **De NEXA FEL.** Digifact no restringe destinatarios: NEXA los limitó a propósito en TEST («no sabemos si los certificados de TEST salen a la dirección real»). El 21/11/2026 Digifact entregó el correo a un buzón autorizado (`digifact/RESULTADO-PRUEBA-CORREO-DIGIFACT-TEST.md`). |
| ¿Qué devolvía el servidor? | `403` con `{codigo: "destinatario_no_autorizado", mensaje: "En el ambiente de pruebas solo se puede enviar a los correos autorizados."}` (o `400 correo_invalido`). La pantalla antes de enviar mostraba un texto genérico que no avisaba de la lista. |
| ¿Afectaba al ambiente comercial? | **Habría afectado:** ambas listas se exigían siempre, también en un hipotético ambiente comercial (no había separación TEST/producción). Hoy la base impide canales de producción habilitados (`canal_solo_simulado_chk`; `empresa_digifact_config.ambiente = 'pruebas'`), así que **no hay emisión comercial real todavía**; el riesgo era futuro. |
| Causa probable de «solo llega a mi correo» | (1) **Lista cerrada del entorno** que contiene solo buzones del propietario (comprobado en el diseño: `CORREO-PRIMERA-PRUEBA-REAL.md` §3 pide «2 o 3 buzones tuyos»). (2) **Si** el módulo propio (Resend) se activara con el remitente de pruebas `onboarding@resend.dev`, Resend solo entrega a la dirección del titular de la cuenta (documentado en esa guía; «confírmalo en su panel»): `403 validation_error`. **No verificado en hospedado:** no hay acceso al entorno ni al panel de Resend desde aquí. |
| ¿Qué errores de Resend mapea el código? | `proveedor.ts`: 403 con texto de dominio no verificado / «only send testing emails to your own email» → `rechazado: dominio_no_verificado` (nuevo); 401/«API key» → `clave_no_valida` (nuevo); otros 4xx → el nombre del error de Resend saneado (`validation_error`…); 409/429/5xx/red/tiempo agotado → `fallido` (resultado incierto, se reintenta con la misma clave de idempotencia); 2xx sin identificador → `fallido: respuesta_sin_identificador`. El texto del proveedor **nunca** se guarda ni se muestra. |

## 2. Qué proveedor realiza cada operación (verificado en código y pantalla)
| Operación | Proveedor | Quién envía | Dónde queda el registro |
|---|---|---|---|
| Certificar con «Enviar factura por correo» (Nueva factura / panel Digifact) | **Digifact** (`Buyer.Contact.EmailList` del NUC) | Digifact, con su plantilla, PDF y XML | Auditoría `digifact_test.correo_solicitado` (correo enmascarado). NEXA registra «solicitado»; **nunca «entregado»** (Digifact no confirma). |
| Envío manual y reenvío desde la factura certificada | **Módulo propio** (`resend`; `simulado` en ensayo) | NEXA FEL por Resend | `envios_correo` (destinatario, origen, **proveedor**, estado), auditoría `correo.<estado>` con `proveedor` y correo enmascarado. La respuesta de `POST /api/documentos/:id/correo` lleva `envio.proveedor`; el historial lo muestra («Manual · Resend · fecha»). |
Garantía de exclusión: ver sección 6.

## 3. Regla única de destinatarios (`src/correo/destinatarios.ts`)
Usada por **ambos** caminos (`autorizar` en la política de Digifact; `regla.evaluar` en `ServicioCorreo`).
- **Ambiente** lo informa la base por empresa (`fel_sys_correo_contexto`): `PRODUCCION` solo si la empresa tiene un canal de producción **habilitado** (hoy imposible); cualquier otro valor, ausencia de la función o error de lectura ⇒ **TEST** (falla cerrado).
- **TEST:** el destinatario debe estar en la lista de pruebas **de la empresa** (administrable en caliente) **o** en la lista base del entorno (semilla/compatibilidad; una por camino, no se mezclan).
- **PRODUCCION:** cualquier correo con formato válido, **sin lista**. Se conservan permisos (`fiscal.certificar` / `correos.enviar` / `correos.reenviar`), aislamiento por empresa, límites (empresa/persona/día), duplicados y reenvío con `REENVIAR`, auditoría y la huella `correo_ref`. Sin rótulo «DOCUMENTO DE PRUEBA».
- **Formato (ambos ambientes, antes de la lista):** un solo destinatario, ASCII (los dominios/usuarios Unicode se rechazan), sin espacios, comas, `;`, `<>`, comillas, paréntesis, corchetes, `\`, ni caracteres de control (`\r\n` = inyección de cabeceras), etiquetas de dominio válidas; Digifact: hasta 50 caracteres (regla del NUC); propio: hasta 254. Subdirecciones `+` y mayúsculas son válidas (la comparación es en minúsculas).
- **Mensajes de rechazo (403 `destinatario_no_autorizado`):** en TEST, *«Ambiente de pruebas: este correo no está en la lista de destinatarios de prueba de tu empresa. Agrégalo en Configuración → Correo de facturas → Destinatarios de prueba.»* a quien tiene `correos.destinatarios_prueba`; *«… Pide a un administrador que lo agregue.»* a quien no. **La lista nunca se revela.** Formato: `400 correo_invalido`.

## 4. Cómo se configuraba antes y cómo se configura ahora
| | Antes | Ahora |
|---|---|---|
| Lista de destinatarios | Variables del despliegue (redespliegue para cambiar) | **Tabla `correo_destinatarios_prueba` por empresa** (correo exacto o `@dominio`, máx. 50, quién/cuándo, baja lógica, auditoría), administrada en **Configuración → Correo de facturas** (PC y móvil), solo con el permiso `correos.destinatarios_prueba` (propietario y administrador). Cambia el resultado de la **siguiente petición** (la base decide; no hay caché de la lista). |
| Empresa del correo Digifact | `FEL_DIGIFACT_CORREO_EMPRESA` (una) | **Interruptor por empresa** (`correo_config_empresa.proveedor`: `ninguno` por defecto / `digifact` / `resend` / `ambos`), permiso `correos.configurar`. |
| Variables del entorno | Obligatorias | **Siguen valiendo** como semilla: sin configuración guardada de la empresa rige el comportamiento antiguo (empresa del entorno = Digifact; `FEL_CORREO` = propio). Con la regla única `FEL_DIGIFACT_CORREO_EMPRESA` y las listas ya **no son obligatorias** (si están y son inválidas, sigue fallando cerrado). |
| Envío automático | `FEL_CORREO_AUTOMATICO` global | Por empresa (`automatico`, apagado por defecto) cuando hay configuración; si no, el del entorno. Con proveedor Digifact/ninguno, NEXA no envía de forma automática. |
Compatibilidad probada: `tests/correo_test.ts` y `tests/digifact_correo_test.ts` (sin cambios) pasan.
API (servidor; empresa y persona **siempre de la sesión**; permiso exigido en el servidor y otra vez en la base; validación estricta; límite de 20 cambios/min por persona; auditoría de cada alta/baja): `GET|POST /api/correo/destinatarios-prueba`, `DELETE /api/correo/destinatarios-prueba/:id` (y su equivalente `POST …/:id/baja`, porque el intermediario de la nube solo deja pasar GET y POST), `GET|POST /api/correo/configuracion`. `GET /api/correo/estado` y `GET /api/digifact/estado` informan `ambiente`, `puedeAdministrarDestinatarios`, `puedeConfigurar`. La pantalla de «Nueva factura» y el panel de envío muestran el texto exacto: TEST → *«Ambiente de pruebas: solo a destinatarios de prueba autorizados de tu empresa»* (+ enlace «Administrar destinatarios de prueba» solo con el permiso); PRODUCCION → sin advertencia.

## 5. Funciones comerciales (verificadas / completadas)
| Función | Estado |
|---|---|
| Envío automático tras certificar | Existente; **apagado por defecto**, ahora por empresa. |
| Envío manual desde el detalle / historial | Existente (`correo.js`); texto de ambiente corregido; muestra proveedor y motivo (dominio no verificado, rebote). |
| Reenvío | Existente: permiso + `REENVIAR` + envío previo aceptado + tope 5/24 h. |
| Corregir el correo del destinatario sin tocar el DTE | **Probado:** el correo es dato del envío (`envios_correo.destinatario`); documento, cliente, operaciones y artefactos quedan idénticos (comparación completa de filas). |
| Adjuntos PDF y XML | Existente (PDF por defecto; XML con interruptor; hash comprobado; se leen del almacén, no se copian). |
| Estado visible | `solicitado → aceptado → entregado \| rebotado`; `rechazado`; `fallido`. |
| Idempotencia y duplicados | Existente (clave + índice único por documento+destinatario; reenvío con confirmación). Probado con 8 envíos simultáneos: **un solo** correo. |
| Un fallo del correo **jamás** certifica de nuevo ni cambia el estado fiscal | **Probado** con fallo/rechazo/tiempo agotado: estado `certificado`, 0 operaciones nuevas, 0 artefactos nuevos. |

## 6. Proveedor por empresa y exclusión mutua (evaluación en `CORREO-PROVEEDORES-EVALUACION.md`)
`ninguno` (defecto) · `digifact` · `resend` · `ambos` (solo con confirmación expresa registrada: quién y cuándo; un envío de NEXA después de Digifact exige «Reenviar» + `REENVIAR` y queda auditado con `ambos: true`). Con `digifact`, NEXA rechaza (`409 proveedor_no_habilitado`); con `resend`, Digifact rechaza (`403 correo_no_habilitado`); sin configuración, el guardia antiguo `lo_envia_digifact` evita el duplicado. Probado, incluida la concurrencia.

## 7. Seguimiento de entrega
`aceptado_por_proveedor` = `aceptado` (**no** es entrega). `entregado` y `rebotado` solo por **webhook de Resend** verificado: firma Svix (HMAC-SHA256 de `id.timestamp.cuerpo` con `whsec_…`, tolerancia 5 min, comparación en tiempo constante), idempotente, sin retroceso de estados finales, función de la base `fel_sys_correo_entrega` (sin SQL directo), errores sin secretos, el proveedor simulado nunca se confirma. **Digifact no tiene webhook ni se muestra «entregado».** Código: `src/correo/webhook_resend.ts` (manejador probado). **No está conectado a ninguna ruta pública**: ver sección 9.

## 8. Qué se agregó / archivos
- Nuevos: `src/correo/destinatarios.ts`, `src/correo/webhook_resend.ts`, `web/js/correo_destinatarios.js`, `tests/correo_destinatarios_test.ts`, `tests/e2e_correo_destinatarios.cjs`, `tools/test-correo-destinatarios.sh`, `tools/verificar-dns-correo.sh`, `docs/multiempresa/propuesta/{M-X_correo_destinatarios_prueba,reversion-M-X,prueba-correo-destinatarios}.sql`.
- Modificados (Edit puntual): `src/correo/{entorno,servicio,proveedor,plantilla}.ts`, `src/digifact_correo_entorno.ts`, `src/api_digifact.ts`, `src/api_correo.ts`, `src/api.ts`, `src/api_practico.ts`, `src/identidad_sesion.ts` (nombres en `CON_ENVOLTORIO`/`SYS_CON_SESION`), `src/bd_memoria.ts` (carga M-X en la base en memoria), `servidor.ts`, `nube/funcion.ts`, `web/js/{api,config,correo,factura}.js` (solo el texto de ayuda del correo), `web/css/demo.css` (al final), `docs/multiempresa/propuesta/M-N_esquema_api.sql` (tres nombres en `v_aal2`).
- SQL M-X: tablas `correo_destinatarios_prueba` y `correo_config_empresa` (RLS por empresa, lectura solo con permiso, nadie escribe por tabla), funciones `fel_op_correo_*` (persona; M-I genera `fel_ses_correo_*` y M-N `api.correo_*`, con aal2 las que cambian algo), `fel_sys_correo_{contexto,dest_permite,entrega}` (solo `nexa_sys`), permisos nuevos, estado `rebotado` en `envios_correo`. Va entre M-D y M-I; reversión que se niega con datos.

## 9. Qué falta verificar o decidir (hospedado / propietario)
1. **Aplicar M-X en `nexa-fel-test`** (autorización del propietario; no se aplicó en ningún proyecto real) y repetir allí `tools/test-correo-destinatarios.sh`-equivalente y las pruebas con Data API/JWT reales. La prueba local usa PostgreSQL temporal y la cadena completa.
2. Con identidad por sesión / Data API: las funciones nuevas están registradas en `CON_ENVOLTORIO`/`SYS_CON_SESION`; **no se probó contra un Supabase real** el camino delegado a `nexa-sys`. *(Actualización: `fel_sys_correo_contexto` y `fel_sys_correo_dest_permite` ya estaban en la lista de funciones delegables —`FN_DELEGABLES` se deriva de `SYS_CON_SESION`—; ahora una prueba lo exige. Queda la verificación hospedada.)*
3. **Webhook de Resend:** *(Actualización: ya está conectado a la ruta `POST /api/correo/webhook/resend` de **`nexa-sys`** —`nube/sistema.ts`, apagado sin `RESEND_WEBHOOK_SECRET`—, con firma Svix y probado de punta a punta en local.)* Falta, en hospedado: desplegar `nexa-sys` con ese secreto (`whsec_…`) y sin verificación de JWT de la pasarela, y crear el webhook en Resend (eventos `email.delivered`, `email.bounced`). Hasta entonces ningún envío pasa de «aceptado».
4. **Remitente/dominio verificado en Resend, SPF/DKIM/DMARC, clave de API**: ver `CORREO-PRIMERA-PRUEBA-REAL.md` y `CORREO-PROVEEDORES-EVALUACION.md` §6; script de solo lectura `tools/verificar-dns-correo.sh <dominio>` (no se ejecutó contra ningún dominio).
5. **Confirmar con el propietario el diagnóstico de «solo llega a mi correo»**: revisar en el despliegue las variables `FEL_DIGIFACT_CORREO_DESTINATARIOS` / `FEL_CORREO_DESTINATARIOS` / `FEL_CORREO_REMITENTE` (sin pegar valores en el chat).
6. ~~Logotipo de la empresa en el correo: no implementado~~ **Resuelto en local** (M-Z: una fila por empresa con hash y versión; el correo lo lleva como imagen en línea leída de la base una vez por hash). ~~«Certificado por Digifact»: `fel_sys_doc_correo` no devolvía el certificador~~ **Resuelto** (M-V1 ampliada). Pendiente hospedado: ver `CORREO-LOGOTIPO-Y-PERSONALIZACION.md` §11.
7. Producción real: sigue **bloqueada** por la base y por el cliente Digifact; la rama PRODUCCION de la regla solo se probó con una fuente simulada.
