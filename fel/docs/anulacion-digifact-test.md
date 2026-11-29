# Anulación de documentos con Digifact TEST · estado (26/11/2026)

**Conclusión: la anulación contra Digifact TEST está implementada y probada de punta a punta en LOCAL, contra un Digifact SIMULADO fiel al contrato del cliente; está APAGADA por defecto y NO se ha ejecutado nunca contra Digifact real.** Falta (1) aplicar la propuesta de migración 32, (2) encender el interruptor `FEL_DIGIFACT_ANULACION=test` en el despliegue de la demostración y (3) correr el paso manual `anular-test` de `.github/workflows/digifact-test.yml`: las tres cosas requieren la aprobación del propietario (entorno protegido `demo-privada`). Nada de esto se lanzó ni se aplicó.

Todos los documentos son de **PRUEBA (TEST) · SIN VALOR FISCAL**. Producción sigue bloqueada por el cliente (`crearDigifactGt` solo acepta `ambiente: "test"`); NEXA principal, nexa-demo y NEXA FEL publicado no se tocan.

## 1. Qué es SIMULADO y qué requiere el flujo manual
| Pieza | Simulado / local (hecho) | Requiere correr contra Digifact TEST real |
|---|---|---|
| Servicio `ServicioFelGt.anular` / `conciliarAnulacion` | Probado con el cliente REAL de Digifact y un transporte simulado (`/CancelFelGT`, `SHARED_GETDTEINFO`, reporte de acuses) | Que Digifact TEST responda como el contrato supone (código `1` = anulado, `Autorizacion`, mensajes) y **qué trae `SHARED_GETDTEINFO` como estatus** (campo `ESTATUS`): hoy, sin ese campo, se usa el reporte de acuses |
| Almacén de anulaciones | En memoria (`AlmacenAnulacionMemoria`) y en PostgreSQL REAL (PGlite y PostgreSQL 16) con la **propuesta 32** (`docs/migracion-32/`) | Aplicar la 32 a la base de la demostración (autorización específica) |
| Interruptor del despliegue | `FEL_DIGIFACT_ANULACION=test` en `digifact_entorno.ts`, probado (`tests/digifact_entorno_anulacion_test.ts`) | Pasarlo a la función hospedada: **`publicar-nube.yml` aún no tiene esa entrada** (no se tocó; sería un cambio aparte, apagado por defecto, con aprobación) |
| Ruta API e interfaz | `POST /api/documentos/:id/digifact/anular` y `…/conciliar-anulacion`, botón «Anular en TEST» (PC y móvil) | Verla en el teléfono real con la demostración publicada |
| Paso manual `anular-test` | Lógica probada con Digifact simulado (`proveedores/src/anulacion_prueba.ts`) | **Lanzarlo** (Actions → «NEXA FEL · Digifact TEST» → `anular-test`, `confirmar = ANULAR-TEST`, `autorizacion`, `motivo`; aprobar en `demo-privada`) |

Orden recomendado para la primera anulación real de pruebas: certificar una factura de prueba (`certificar-test`) → `consulta-posterior` (ver qué trae el DTE) → `anular-test` → `consulta-posterior` (debe verse anulado) → `descargar` (PDF/XML siguen disponibles). Solo después, migración 32 + interruptor para la demostración. Una anulación y una nota de crédito son dos caminos fiscales distintos: la nota de crédito sigue cerrada.

## 2. Cómo funciona (mismas garantías que certificar)
`ServicioFelGt.anular(ctx, doc, { motivo, confirmacion })`, en este orden:
1. **Permiso** `fiscal.anular` y empresa del documento (`NO_AUTORIZADO` / `NO_ENCONTRADO`).
2. **Interruptor** del despliegue (`anulacionHabilitada`, por empresa) y almacén de anulaciones: si no, `anulacion_no_habilitada` (422) y **no se consulta ni se escribe nada**.
3. **Confirmación literal `ANULAR`** y **motivo de 3 a 200 caracteres** (en el servidor; la pantalla repite la regla con 5 como mínimo, más estricta).
4. **Idempotencia**: si el documento ya tiene una anulación `anulando`, `desconocida` o `anulada`, se devuelve ESA (`reutilizada: true`) sin llamar a Digifact (doble clic, dos pestañas, otro proceso o reinicio = una sola llamada).
5. **Documento**: `estado_fiscal = certificado` y operación **certificada en Digifact TEST** de la misma empresa (no simulada, no `SIM-`); receptor NIT/CF; fecha de emisión tal como se certificó (`AAAA-MM-DDThh:mm:ss`). Misma autorización de prueba que certificar (`CICLO-TEST` o la referencia certificada).
6. **Consulta previa de solo lectura** (`SHARED_GETDTEINFO`, y el reporte de acuses si la consulta no trae estatus): si Digifact ya lo muestra anulado, se registra `anulada` (fuente `consulta_previa`) **sin enviar**; si no se puede comprobar (error, ilegible, no encontrado en ambos), `PREVUELO` (503) sin escribir nada: **jamás se anula dos veces**.
7. **Escritura previa**: se guarda la anulación `anulando` y el documento pasa a `anulacion_solicitada` **antes** de llamar; si otro proceso ganó la carrera, no se envía.
8. **UNA llamada** a `POST /CancelFelGT`, sin reintentos. Resultado:
   - `anulado` (código `1`, HTTP 200, misma autorización) → `anulada` → documento **ANULADO**.
   - `rechazado_confirmado` → `rechazada` → vuelve a **certificado**, con el mensaje del rechazo en su historial; se puede pedir otra anulación (nueva operación).
   - rechazada antes de procesar (credenciales, permisos, solicitud inválida, cliente cerrado) → `no_enviada` → vuelve a certificado; nada salió.
   - **desconocido** (timeout, caída de red, 5xx, 429, 408, respuesta ilegible o sin código, código `500`, «éxito» con otra autorización, excepción del adaptador) → `desconocida`, documento **BLOQUEADO** (`anulacion_solicitada`) y **sin reintento automático**.
9. **Conciliación manual** (`fiscal.conciliar`): solo lectura. Digifact lo muestra anulado → se adopta (`anulada`, documento ANULADO); lo muestra vigente → vuelve a certificado, pero solo pasados `esperaAnulacionMs` (120 s por omisión; la solicitud podría seguir en proceso); sin certeza → sigue bloqueada y cuenta el intento. Una anulación `anulando` huérfana (proceso caído) pasa sola a `desconocida` al conciliar. **Conciliar nunca llama a `/CancelFelGT`.**
10. **Auditoría** de cada paso (`digifact_test.anulacion_{iniciada,anulada,rechazada,desconocida,no_enviada,reutilizada,adoptada,conciliada,conciliacion_sin_resultado}`), sin credenciales, tokens ni el texto del motivo (queda en la fila de la anulación).

Correcciones al cliente (`digifact_gt.ts`) halladas al auditar: al **anular**, el código `500` en el cuerpo y el HTTP 408 eran «rechazo confirmado» (ahora `desconocido`, como al certificar), el código `401` en el cuerpo ahora es «no procesado» (error), y una respuesta 3xx/2xx distinta de 200 ya no es rechazo ni éxito. Al **certificar**, HTTP 408 es `desconocido`. `consultarDte` devuelve además `anulado` (`true`/`false` solo si la fila trae `ESTATUS`; `null` si no: no se adivina).

## 3. Capa de datos (propuesta 32, NO aplicada)
`docs/migracion-32/20261126000100_fel_digifact_anulaciones.sql` (+ `reversion-32.sql`, que se niega si ya hay anulaciones). Aditiva: tabla `digifact_anulaciones`, disparador de guarda y dos funciones `fel_sys_digifact_anulacion_{iniciar,cerrar}` (solo el rol propietario; sin privilegios para `anon`, `authenticated`, `service_role`). Garantías **en la base**: una sola anulación que bloquea por documento, el documento sigue `certificado → anulacion_solicitada → anulado | certificado` por `fel__fiscal_cambiar`, identidad inmutable, nada se borra, una anulación cerrada ya no cambia, claves foráneas compuestas con `empresa_id`. Se prueba en memoria con `FEL_PROPUESTA_32=1` (`bd_memoria.ts`) y contra PostgreSQL real con `tools/test-demo-pg.sh` (la plantilla ahora aplica la 32 y la M-V1 que le faltaba). Respuesta a la pregunta abierta del 25/11: **hizo falta la migración 32** (la fila `certificada` de `digifact_operaciones` es inmutable por su disparador, así que no cabía un campo `anulacion` en su `resultado`).

## 4. API, interfaz y despliegue
- **API** (solo con el interruptor encendido; si no, 422 `anulacion_no_habilitada`; sin servicio, 503 como el resto de Digifact): `POST /api/documentos/:id/digifact/anular { motivo, confirmacion }`, `POST …/conciliar-anulacion { anulacionId }`, `GET …/digifact` (ahora con `anulaciones`), `GET …/digifact/consultar` (consulta de solo lectura por autorización). `GET /api/digifact/estado` informa `anulacion: "test" | "cerrada"`. La vía simulada `/api/documentos/:id/anular` sigue sin anular documentos de TEST (422). Las rutas nuevas son «sensibles» para NEXA CORE (`core_modulo.ts`: comprobación inmediata de la concesión).
- **Interfaz** (`web/js/digifact.js`, `anular.js`, `api.js`; sin rediseñar): en el panel «Digifact TEST», botón «Anular en TEST» solo si el servidor la habilita, el documento está certificado en TEST y la persona puede; diálogo de confirmación existente con el rótulo **«PRUEBA (TEST) · SIN VALOR FISCAL»** (no dice «simulación»), motivo + ANULAR; bloqueo visible y botón «Consultar a Digifact (anulación)» si es incierta. El PDF/ticket de un documento anulado en TEST lleva «ANULADO … (prueba TEST)».
- **Fábrica** (`digifact_entorno.ts`): `permitirAnulacion` y `anulacionHabilitada` solo con `FEL_DIGIFACT_ANULACION=test` (valor exacto), solo con Digifact TEST habilitado, solo para `FEL_DIGIFACT_TEST_EMPRESA`, solo con almacén de anulaciones persistente. Cualquier otro valor (`produccion`, `habilitado`, `si`, `TEST`, ` test`…) la deja apagada.
- **Flujo manual** `anular-test`: ver §1; la salida solo dice el resultado (códigos y mensajes del certificador con los dígitos largos ocultos); nunca credenciales, NIT, nombres ni el motivo. Receptor y fecha salen de la consulta a Digifact, no de lo que se escriba. El `motivo` es una entrada visible de la ejecución: texto no sensible.

## 5. Pruebas (todas locales y simuladas; ninguna toca la red)
| Qué | Archivo |
|---|---|
| Servicio: éxito (con escritura previa comprobada DENTRO de la llamada), rechazo, 11 resultados inciertos (timeout aplicado y no aplicado, corte, 500, 503, 429, 408, ilegible, sin código, código 500, otra autorización), excepción del adaptador, doble clic (6 a la vez y dos procesos), permisos, empresa ajena, confirmación y motivo, documento no certificado / ya anulado / simulado / receptor no admitido, autorización de prueba, consulta previa, conciliación en ambos sentidos, proceso caído y reinicio, sin almacén, interruptor apagado, producción bloqueada, consulta de documento e integridad | `proveedores/pruebas/anulacion_servicio_test.ts` |
| Todos los códigos × estados HTTP al certificar y al anular; timeout y corte; 401 | `proveedores/pruebas/errores_certificador_test.ts` |
| Paso manual `anular-test` (entradas, consulta previa, una llamada, salida sin datos sensibles) | `proveedores/pruebas/anulacion_prueba_test.ts` |
| API real + PostgreSQL (PGlite o real): apagada por omisión, permisos, empresa, confirmación, éxito, doble clic concurrente, rechazo (historial), desconocido y conciliación, consulta previa, guardas de la base, auditoría y PDF | `demo-facturacion/tests/anulacion_digifact_api_test.ts` |
| Fábrica de despliegue: interruptor, valores no válidos, solo la empresa, producción | `demo-facturacion/tests/digifact_entorno_anulacion_test.ts` |
| Navegador (360, 390 y 1100 px): rótulo, confirmación reforzada, cancelar no envía, anulado, desconocido y conciliación, apagado, sin permiso, 40 px táctiles, sin desborde | `demo-facturacion/tests/e2e_anulacion_digifact.cjs` |

Mutaciones manuales (se aplica una, se corren las pruebas, se restaura el archivo): hechas sobre una COPIA del árbol (los archivos reales no se tocaron), 10 de 10 detectadas.
| Mutación | Resultado |
|---|---|
| M1 no escribir antes de llamar (la escritura previa no se hace) | detectada (21 fallos: escritura previa, doble clic, conciliación…) |
| M2 reintento automático tras «desconocida» | detectada (12 fallos) |
| M3 anular sin confirmación literal | detectada (confirmación y motivo) |
| M4 aceptar producción en el cliente (`crearDigifactGt`) | detectada (3 fallos en proveedores); la fábrica de la demo nunca pide producción, por eso allí no cambia nada |
| M4b la fábrica pasa «producción» por variable (el cliente debe bloquear) | detectada (la fábrica se queda sin servicio; todo sigue yendo solo a `testnucgt.digifact.com`) |
| M5 interruptor encendido por omisión | detectada |
| M6 sin consulta previa (se anula aunque ya esté anulado en Digifact) | detectada |
| M7 permiso equivocado (basta `fiscal.ver`) | detectada |
| M8 la conciliación reenvía la anulación | detectada (6 fallos) |
| M9 un resultado incierto se trata como éxito | detectada (11 fallos) |
Primera versión de M8 no compilaba (mutación inválida): se reescribió y se volvió a correr.

## 6. AUDITORÍA de brechas (lista pedida el 26/11)
| Capacidad | Estado antes | Cobertura / qué se hizo |
|---|---|---|
| Consulta de documentos | Cliente sí (`consultarDte`, reporte); **servicio no** | **Cerrada**: `ServicioFelGt.consultarDocumento` + `GET …/digifact/consultar` (solo lectura, sin nombres ni importes); prueba en `anulacion_servicio_test.ts`. Cliente: `digifact_gt_test.ts` |
| Recuperación de PDF y XML por autorización | Ya implementada y probada (`descargar` pide a Digifact, valida y guarda una vez) | `felgt_servicio_test.ts` («artefactos inválidos NO se guardan…»); script `descargar` |
| Validación del NIT | Ya implementada | `felgt_servicio_test.ts` (consulta de NIT), `receptor_nit_*_test.ts`, paso `consultar-nit-privado` |
| Identificación de receptores (NIT, CUI, CF) | Ya implementada | `receptor_cui_api_test.ts`, `digifact_gt_test.ts` (consultarCui), `e2e_receptor.cjs` |
| Errores del certificador (todos los códigos) | **Parcial**: sin tabla de códigos; anular trataba `500` y 408 como rechazo | **Cerrada** en invariantes: `errores_certificador_test.ts` (más de 1 000 combinaciones código × HTTP; solo `1`/200 es éxito; dudoso = desconocido; 401/403 = no procesado) y correcciones del cliente (§2). **No se inventó un catálogo de significados**: la documentación pública no lo publica; cualquier código distinto se muestra como rechazo con el mensaje del certificador |
| Tiempo agotado | Certificar sí | Anular y certificar en la misma tabla; anulación en `anulacion_servicio_test.ts` |
| Reintentos seguros | Sí (login y un 401 una vez; nada más) | `digifact_gt_test.ts` (401), `errores_certificador_test.ts`; **cero reintentos tras enviar** (también anulación) |
| Prevención de doble certificación | Sí | `felgt_servicio_test.ts` (150, 593), `digifact_api_test.ts`; doble anulación: `anulacion_servicio_test.ts` y API |
| Conciliación de operaciones pendientes | Certificar sí; **anular no** | **Cerrada** para anulación (ambos sentidos, espera mínima, huérfanas) |
| Recuperación ante pérdida de conexión | Certificar sí (desconocida + conciliación) | Anulación: corte a mitad, proceso caído y **reinicio con el mismo almacén** probados |
| Integridad de los documentos fiscales (hash XML/PDF guardado vs recuperado) | **Parcial**: SHA-256 al guardar y al servir; no se comparaba con lo que Digifact entrega hoy | **Cerrada**: `ServicioFelGt.verificarIntegridad` (solo lectura; si difiere avisa y audita, **nunca reemplaza** lo guardado). Servicio, sin ruta ni botón todavía |

## 7. Limitaciones y decisiones pendientes (honestas)
1. **No hay evidencia contra Digifact real** de la forma exacta de la respuesta de `/CancelFelGT` ni del estatus en `SHARED_GETDTEINFO`: el simulador sigue el contrato del cliente existente (código `1`, `Autorizacion`, `Mensaje`; `ESTATUS` = «ANULADO» en el reporte de acuses, tal como ya lo lee el cliente desde la integración de la conciliación; no se ha visto un documento anulado en el reporte real). Si la consulta del DTE no trae estatus, la consulta previa y la conciliación dependen del reporte de acuses (que filtra por fecha de certificación y solo existe en TEST).
2. **Plazo y reglas SAT de anulación**: sin verificar (ver `fiscal-d1a-reglas.md`); esta etapa no los aplica ni los inventa. Tampoco se bloquea por notas de crédito vigentes (NCRE en TEST es otra decisión).
   **Actualización 29/11/2026**: ya hay fuente oficial leída (SAT «Reglas y Validaciones» v2.2) y el plazo SE APLICA en el servidor (código estable `anulacion_fuera_de_plazo`, parámetros de plataforma, hora de Guatemala): ver `anulacion-normativa-sat.md`. Lo confirmado y lo inferido (día exacto de vencimiento del IVA) están allí; sigue abierta la Resolución SAT-DSI-1793-2026 y la nota de crédito asociada no se verifica en local.
3. La espera mínima de 120 s antes de concluir «no se anuló» es una política nuestra; se puede ajustar (`esperaAnulacionMs`).
4. La anulación depende de que la propuesta 32 esté aplicada: sin ella el interruptor, aunque esté encendido, deja la anulación apagada (el servicio no tiene almacén). No se aplicó ninguna migración.
5. `tools/test-demo-pg.sh` estaba desactualizado (la plantilla no tenía la M-V1 y las pruebas de Digifact con PostgreSQL real fallaban con `fel_sys_doc_fel does not exist`, incluida `certificar_desde_app_test.ts`); se le agregó la M-V1 y la propuesta 32. El resto de las pruebas de esa suite no se re-ejecutó contra PostgreSQL real.
