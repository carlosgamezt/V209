# Anulación de DTE (FEL Guatemala): normativa SAT, fuentes y qué hace NEXA FEL · 29/11/2026

Consulta hecha el **29/11/2026**. Todos los documentos de NEXA FEL siguen siendo de **PRUEBA (TEST) / SIMULADOS · SIN VALOR FISCAL**; nada de esto se aplicó a documentos reales ni a Digifact real. Este informe no es asesoría fiscal: lo que figura como INFERIDO o NO ENCONTRADO lo debe confirmar el contador o asesor fiscal del propietario (sección 6).

## 1. Resumen

1. **Hay una fuente oficial leída en las secciones que importan**: «Reglas y Validaciones» de la SAT (v2.2, pie «Abril 2026»; se leyeron todas las menciones de anulación, no las 177 páginas), sección 2.12 (validaciones de la transacción de anulación), 2.13 (anulación extemporánea), 2.15 y 2.16 (reversión y validaciones exclusivas de la SAT) y 2.20 (condiciones de la operación). Más tres archivos oficiales que el proyecto ya tenía versionados (mensajes FEL, XSD de anulación, catálogo de frases). Detalle en la sección 2.
2. **Quién anula**: solo el **emisor** (con su firma electrónica y la del certificador). No hay aceptación previa del receptor; el emisor debe **notificarle** la anulación. El receptor tiene su propia vía para reportar una anulación hecha sin su consentimiento (72 horas, según el portal de la SAT, solo por resumen de buscador).
3. **Plazo** (CONFIRMADO): receptor distinto de CF → la fecha de anulación no puede pasar del **vencimiento de la declaración mensual del IVA del período de la fecha de EMISIÓN**; receptor CF (11 tipos de DTE) → solo el **día de la emisión y el día siguiente**. Fuera de plazo la SAT no «rechaza»: el documento va al módulo de **anulación extemporánea**, queda «pendiente de autorización» y solo la SAT lo aprueba.
4. **Lo que NO está en ninguna fuente leída** (INFERIDO, por eso es parámetro): el **día exacto** de vencimiento del IVA (¿último día hábil o último día calendario del mes siguiente? ¿qué pasa con feriados?), el trato de un receptor CF con un tipo de DTE que la SAT no lista, y el efecto contable de anular.
5. **Riesgo principal**: la **Resolución SAT-DSI-1793-2026** (publicada el 11/11/2026, vigente desde el 12/11/2026) es **posterior** a la última revisión del documento leído (27/08/2026) y **no se pudo leer**. Una firma de consultoría (Vesco) afirma que no fija plazo para anular ni exige avisar al receptor; la prensa (Publinews, solo titular y resumen de buscador) dice que actualiza las reglas para «emitir y anular» y que la anulación es una transacción firmada por el emisor. Hasta confirmarlo con la SAT o el contador, el plazo se aplica con valores conservadores y se puede apagar por configuración (`anulacion_plazo_aplicar`).
6. **Anulación vs nota de crédito**: son caminos excluyentes. La SAT rechaza anular un DTE que tenga una **nota de crédito/débito vigente asociada**; y una nota de crédito emitida **más de dos meses después** de la factura no se reconoce como crédito fiscal (art. 17 de la Ley del IVA, según el catálogo oficial de frases). La nota solo puede referenciar una factura (FACT o FCAM).
7. **Implementado** (solo con lo CONFIRMADO; lo inferido va como parámetro): validación del plazo en el servidor para Digifact TEST y para el documento simulado, con código estable, hora de Guatemala, emisión (no certificación) y sugerencia de nota de crédito; la pantalla muestra el plazo. Sección 5.
8. **No se pudo abrir** `sat.gob.gt`, el texto de la Ley del IVA ni el Código Tributario: la red de la sesión los bloquea. Qué quedó sin leer, en la sección 2.2.

## 2. Fuentes consultadas y alcance

Niveles de certeza usados en todo el informe:
- **CONFIRMADO**: texto leído en un documento oficial de la SAT (F1 a F4) o en la documentación oficial del certificador (F5).
- **REPORTADO**: lo dice un resumen de buscador sobre una página oficial que **no se pudo abrir** (F6). Sirve de pista, no de base para bloquear.
- **INFERIDO**: deducción propia o fuente secundaria (F7).
- **NO ENCONTRADO**: no figura en lo leído.

### 2.1 Leído
| Id | Fuente | Qué es | Consulta |
|---|---|---|---|
| F1 | SAT, **«Reglas y Validaciones»** (portada «Versión 2.1», pie «Versión 2.2 · Abril 2026», 177 páginas PDF; el historial llega a «2.2 · 27/08/2026, anexo tabla de países»; la última página lleva las firmas de la Unidad de Recaudación de la SAT). Copia alojada por el certificador Digifact: <https://documentacion.digifact.com/gt/documentos/100?dl=1> (listado como «FEL_Reglas_y_validaciones VF.pdf», tipo «Normativa», «Más reciente»). SHA-256 del archivo leído: `185ca90a335b96146e016550a7d0ae70bf77ffcc73ac8e049bc01acd330f3109` | Documento oficial de la SAT. **No se pudo contrastar con `sat.gob.gt`** (bloqueado); la portada, el pie y el historial no coinciden entre sí (2.1 / 2.2 / abril / agosto): confirmar cuál es la versión vigente. | 29/11/2026 |
| F2 | Catálogo oficial de **mensajes FEL** 0.3.0 (cabecera «Última actualización 02/12/2024»), repositorio público de la SAT `notificacioneselectfel/Catalogo-FEL`, commit `025144527e33116c65d4138c48865b8ac99e0c08` (2026-10-14). Ya versionado en `fel/fiscal/recursos/sat-fel/Catalogos/catalogoMensajes-0.3.0.json` | Oficial. Más antiguo que F1 (por eso F1 manda cuando difieren: F2 no trae la regla de nota asociada, F1 sí) | descargado 12/11/2026; releído 29/11/2026 |
| F3 | XSD oficial `GT_AnulacionDocumento-0.1.0.xsd` (mismo repositorio, `fel/fiscal/recursos/sat-fel/XSD/`) | Estructura de la transacción de anulación | 29/11/2026 |
| F4 | Catálogo oficial de **frases** 0.6.0 (cabecera «25/03/2025»), mismo repositorio | Texto obligatorio de las notas emitidas tarde | 29/11/2026 |
| F5 | Documentación de Digifact Guatemala: `/gt/api` (anular `CancelFelGT` y nota de crédito total `ncredtotal`), `/gt/novedades`, `/gt/catalogos`, `/gt/conceptos`, `/gt/documentos` en <https://documentacion.digifact.com/gt> | Oficial del certificador. **No documenta plazos ni reglas de anulación ni errores** | 29/11/2026 |
| F8 | Documentos del propio repositorio (`anulacion-digifact-test.md`, `matriz-estados.md`, `fiscal-d1a-reglas.md` V12, `saas-proveedores-digifact-investigacion.md`, `fecha-emision.md`, `digifact/integracion-pendiente.md`) | Lo ya recopilado; no se repite aquí salvo para corregirlo | 29/11/2026 |

### 2.2 No leído (y por qué)
- **Bloqueados por la red de la sesión (403 o sin resolución DNS)**: `portal.sat.gob.gt`, `www.sat.gob.gt`, `felcloud.sat.gob.gt`, `www.congreso.gob.gt`, `www.tse.org.gt`, `www.icnl.org`, `guatemala.justia.com`, `www.termometrofiscal.com`, `www.publinews.gt`, `gosocket.net`. Para leerlos hay que permitirlos en la red de la sesión.
- **F6 (REPORTADO)**: preguntas frecuentes de cumplimiento tributario del portal de la SAT, <https://portal.sat.gob.gt/portal/preguntas-frecuentes/cumplimiento-tributario/>. El buscador devolvió resúmenes (con una antigüedad de «unos 108 días» al 29/11/2026) y el portal lista además un manual «para solicitar reversión de anulación de DTE» y uno de «rechazo de DTE», cuyo contenido no apareció.
- **F7 (INFERIDO, solo contraste)**: Concilia, Soy502, Vesco Consultores, Prensa Libre, Codigonext, Granados AI, Termómetro Fiscal, Diamante Contador, Indrese, Living in Guatemala, Kintsugi, Publinews (20/11/2026) y GoSocket. Ninguna se usó para implementar nada.
- **Textos legales y normativos NO leídos (NO ENCONTRADO)**: Ley del IVA (Decreto 27-92: arts. 3, 17, 29, 40), Código Tributario (prescripción y cómputo de plazos), Decreto 20-2006, Acuerdo de Directorio 13-2018, Decreto 31-2024, el comunicado de la SAT de 2023 que vincula la anulación al vencimiento de la declaración del IVA, **la Resolución SAT-DSI-1793-2026** y los manuales de la SAT de reversión y de rechazo.

## 3. Reglas, con fuente y certeza

| # | Regla | Fuente | Certeza | En NEXA FEL |
|---|---|---|---|---|
| A1 | **Solo el emisor** solicita la anulación y debe firmarla; la anulación lleva además la firma del certificador; aplica **solo a DTE del régimen FEL**; antes de autorizarla el certificador debe validar que el DTE tenga acuse de recibo de la SAT, aunque lo haya certificado otro | F1 §2.20.1 a), c), d), e) | CONFIRMADO | El permiso `fiscal.anular` es de la empresa emisora. No hay flujo del receptor. El reporte de acuses de Digifact ya se usa en la consulta previa |
| A2 | **No se exige aceptación previa del receptor.** F1 no contiene ninguna condición de acuerdo, confirmación o plazo de espera del receptor para anular | F1 §2.12, §2.20 (ausencia) | CONFIRMADO en F1 (ausencia) | Sin pantalla de aceptación. **Corrige** la hipótesis de `matriz-estados.md` (Deloitte: «confirmación del receptor ~72 h») |
| A3 | El receptor puede **reportar** una anulación hecha sin su consentimiento dentro de **72 horas**, con el enlace del correo de la SAT o desde «documentos recibidos → reportar anulación» (Agencia Virtual y App FEL). Es una vía del receptor, no un requisito previo del emisor | F6 | REPORTADO | Nada |
| A4 | El **emisor debe notificar al receptor** la anulación «por los medios que tenga a su disposición»; la SAT pone a disposición del receptor una consulta de los DTE anulados | F1 §2.20 | CONFIRMADO | **NEXA FEL no notifica al receptor** (pendiente; pregunta 9) |
| A5 | **Plazo, receptor distinto de CF**: la «fecha de anulación» no puede exceder el **vencimiento de la declaración mensual del IVA del período impositivo al que corresponde el documento (fecha de emisión del DTE a anular)** | F1 §2.12.6 n.º 1 y §2.13 n.º 1; F2 `FEL_ANU375` | CONFIRMADO | `evaluarPlazoAnulacion`, regla «iva» |
| A6 | **Fecha exacta de vencimiento del IVA**: no consta en F1 ni F2. Fuentes secundarias discrepan («último día hábil del mes siguiente» frente a «dentro del mes calendario siguiente»). El portal (F6) resume el plazo como «el mes de emisión y como máximo hasta el vencimiento de la declaración mensual del IVA» | F7, F6 | **INFERIDO** / NO ENCONTRADO | **Parámetro** `anulacion_iva_modo` (1 = último día hábil, por omisión; 2 = último día calendario; 0 = fin del mes de emisión), `anulacion_margen_dias` y feriados (`FEL_ANULACION_FERIADOS`) |
| A7 | **Plazo, receptor CF** y tipo de DTE FACT, FCAM, FPEQ, FCAP, FEPE, FESP, FARP, FCRP, FPEC, FCPC o FACP: solo el **día de la emisión y el día posterior** | F1 §2.12.6 n.º 1 y §2.13 n.º 2 | CONFIRMADO | Regla «cf»; parámetro `anulacion_cf_dias` (1) |
| A8 | **CF con un tipo de DTE que la SAT no lista** (FACA, FCCA, FAPE, FCPE, FAAE, FCAE, NCRE, NDEB, RECI, …): la tabla no dice qué regla aplica | F1 §2.12.6 (ausencia) | NO ENCONTRADO | Se aplica la regla CF (la más estricta) **con advertencia** |
| A9 | El plazo se mide con la **fecha de EMISIÓN**, no con la de certificación, y **por día** («se desprecian horas, minutos y segundos»; las reglas de fecha «consideran únicamente día, mes y año») | F1 §2.12.6, historial 1.3; F2 `FEL_ANU378` | CONFIRMADO | La fecha de certificación solo se muestra |
| A10 | La fecha de anulación **no puede ser anterior** a la de emisión | F2 `FEL_ANU376` | CONFIRMADO | Plazo «no verificable» si la emisión es posterior a hoy |
| A11 | La fecha de **emisión** puede ser hasta **5 días** anterior a la de certificación (se cuenta desde el día siguiente) y **no** puede ser posterior al último día del mes de la certificación. Un DTE emitido el 30/oct y certificado el 2/nov pertenece al **período de octubre** | F1 §2.2.1 n.º 1 y 2 | CONFIRMADO | **Confirma** la regla de cinco días de `fecha-emision.md` (que figuraba «pendiente»); es la razón de medir por emisión |
| A12 | **Anulación extemporánea**: si se excede el plazo (A5 o A7) el certificador y la SAT envían la transacción al **módulo de anulación y reversión extemporánea**, con estado «IP» (inactivo pendiente de anular); mensaje: «Su transacción de anulación se encuentra pendiente de autorización por parte de la Administración Tributaria. La respuesta le estará llegando a su correo electrónico.» La aprueba la SAT | F1 §2.12.6, §2.13; F2 `FEL_ANU001`, `FEL_ANU462` | CONFIRMADO | Se **bloquea antes de enviar**. Si aun así Digifact devolviera ese texto, la anulación queda «desconocida» (no «rechazada») y se concilia |
| A13 | Requisitos y plazo de respuesta de la **anulación extemporánea** | — | NO ENCONTRADO (el portal dice que se solicita «para casos justificados» y la SAT la analiza: REPORTADO, F6) | Nada |
| A14 | **No se puede anular** un DTE de un **período mensual del IVA ya prescrito** | F1 §2.20.1 b) | CONFIRMADO (cuántos años prescribe: NO ENCONTRADO) | Cubierto en la práctica por A5 |
| A15 | **Condiciones que verifica la SAT y rechazan la anulación**: el DTE **no existe o no está vigente**; ya está «inactivo» (anulado); ya hay una anulación «IP» pendiente; tiene una **nota de débito o crédito vigente asociada**; tiene una constancia CIVA o CAIS vigente; tiene **retención de IVA o de ISR** en Retenciones Web; fue incluido en el Asiste Libros, el LET, la Planilla del IVA FEL o el formulario 0611; tiene garantía mobiliaria (RGM), DUCA definitiva, traspaso de vehículo finalizado o registro RGAE | F1 §2.12.1 n.º 1–5, §2.16.1 n.º 1–11; F2 `FEL_ANU451`, `455`, `456`, `457`, `458`, `461`, `462`, `464`, `145`, `147` | CONFIRMADO | No verificables desde NEXA (las comprueba la SAT): el rechazo llega como mensaje del certificador y el documento sigue certificado. El historial de F1 (1.6) dice que la nota asociada se agregó como impedimento en 2020 |
| A16 | **Motivo obligatorio**: texto de 1 a 255 caracteres (`MotivoAnulacion`). F1 trae además un «catálogo de motivos o conceptos» 001 a 009 (error en descripción, precio o total; no cancelación del bien o servicio; cancelación de la operación; devolución; moneda incorrecta; datos incorrectos del receptor; otros) sin decir si es obligatorio usarlo | F3; F1 §2.12 | CONFIRMADO (obligatoriedad del catálogo: NO ENCONTRADO) | Motivo libre de 3 a 200 caracteres en TEST (dentro del máximo de la SAT). La pantalla de la anulación simulada permite hasta 300: excede 255 (no afecta a la SAT, solo a la simulación) |
| A17 | **Efecto de anular**: «dejar sin efecto un DTE»; los efectos son «tributarios y contables». Anular un CIVA/CAIS exige desvincularlo del documento origen. **Revertir** una anulación requiere **autorización de la SAT** (transacción distinta) | F1 §2.20, §2.14, §2.15, §2.21 | CONFIRMADO | La anulación es definitiva en NEXA (`anulado` no tiene salida). No hay reversión |
| A18 | **Efecto en el IVA y en el libro de ventas** (qué se declara, en qué mes) | — | NO ENCONTRADO (solo se reportó: el DTE **rechazado** por el receptor se declara como débito fiscal en el mes de emisión: F6) | Pregunta 6 |
| A19 | **Nota de crédito**: documento para «devoluciones, anulaciones o descuentos sobre operaciones ya facturadas» (Ley del IVA, art. 29 literal d). Referencia **un solo** DTE, que debe estar **vigente** y ser **FACT o FCAM**; la fecha del origen no puede ser posterior a la de la nota; mismo receptor y moneda | F1 §1.2 n.º 11, §3.8.1 a 3.8.2, nota 10 | CONFIRMADO | Sugerencia solo si el documento puede ser origen (FACT/FCAM). La nota de crédito en Digifact sigue **cerrada** en NEXA |
| A20 | Una nota emitida **más de dos meses después** de la factura origen debe llevar la frase «Documento emitido posterior a los dos meses de la factura, no se reconoce como crédito fiscal, según Art. 17 Ley del IVA» (tipo 9, escenario 22) | F4 | CONFIRMADO | Se advierte en la sugerencia |
| A21 | **Anulación y nota de crédito se excluyen**: no se puede anular un DTE con una nota vigente asociada (A15), y no se puede emitir una nota sobre un DTE ya anulado (§3.8.1 n.º 8: «El número de Autorización del Documento Origen se encuentra anulado») | F1 §2.12.1 n.º 2, §3.8.1 n.º 8 | CONFIRMADO | — |
| A22 | **Tipos que se pueden anular**: F1 no excluye ninguno; la regla de plazo CF lista 11 tipos (A7). El endoso electrónico (cesión de FCAM/FCAP/FCPC/FCRP) tiene su propia anulación (`GT_AnulacionEndoso`; Digifact `POST api/Endoso`, novedad del 20/11/2026) | F1 §2.20.1 d); F3; F5 | CONFIRMADO (no hay lista de exclusiones leída) | Fuera de alcance: solo la anulación del DTE |
| A23 | **Zona horaria**: toda fecha de la transacción lleva desfase `-06:00` (`aaaa-mm-ddThh:mm:ss.000-06:00`). Que Guatemala no tiene horario de verano no consta en F1 (es conocimiento general, ya usado en `fecha_emision.ts`) | F3 | CONFIRMADO el desfase; INFERIDO que sea fijo todo el año | Se mide en UTC−6 fijo |
| A24 | **Digifact**: `POST /CancelFelGT` con `Taxid`, `Autorizacion` (UUID), `IdReceptor` (NIT o `CF`), `FechaEmisionDocumentoAnular`, `MotivoAnulacion`, `Username`. Respuesta de éxito `Codigo "1"`, «Anulación Exitosa», más el DTE de anulación en XML, HTML y PDF (`ResponseDATA1..3`). **El cuerpo no lleva fecha de anulación** (se infiere que la estampa el certificador al recibirla) y la página **no menciona plazos, reglas, la ruta extemporánea ni ejemplos de error** | F5 `/gt/api` | CONFIRMADO | Ver §4 |
| A25 | **Modelo especial de venta a Consumidor Final**: el comprador puede pedir al sitio del emisor, **hasta 5 días calendario** después de la emisión, que el DTE a CF se anule y se emita otro con su NIT y nombre; el emisor debe hacer ambas cosas de forma automática. Parece **chocar** con A7 (CF solo hasta el día siguiente) | F1 (procedimiento «Ventas a Consumidor Final», pág. 157) | CONFIRMADO el procedimiento; cómo se concilia con A7: NO ENCONTRADO | NEXA FEL **no** implementa este modelo. Pregunta 3 |
| A26 | **Resolución SAT-DSI-1793-2026** (publicada el 11/11/2026, vigente desde el 12/11/2026): «procedimientos y requisitos para emitir, validar, entregar y conservar DTE» | F7 (ya citada en `fecha-emision.md`); Vesco afirma que no fija plazo para anular ni exige avisar al receptor | **NO ENCONTRADO** el texto | Pregunta 1 (la más importante) |

## 4. Cómo se refleja en Digifact y en el repositorio

- Digifact **solo expone la operación**; los plazos y condiciones los aplican el certificador y la SAT: F1 dice que el certificador aplica las validaciones antes de certificar (§1.4), que la anulación «requiere de Acuse de Recibo» de la SAT y que esta «podrá rechazar la anulación» por sus validaciones exclusivas (§2.12, §2.16); y su tabla de la ruta extemporánea (§2.13) pone el envío al módulo extemporáneo tanto en la columna del certificador como en la de la SAT. La documentación pública de Digifact **no dice** qué devuelve `CancelFelGT` cuando la SAT manda la anulación a extemporánea ni publica un catálogo de errores (ya anotado en `anulacion-digifact-test.md` §6).
- El cliente de NEXA (`proveedores/src/digifact_gt.ts`) interpreta cualquier código distinto de `1` como «rechazo confirmado» y lo deja como tal, con el mensaje del certificador. Riesgo cerrado en esta tarea: una respuesta «pendiente de autorización» **no** es un rechazo (la anulación existe en la SAT con estado «IP»); `ServicioFelGt` la deja ahora como «desconocida», con el documento bloqueado y sin reintento, para conciliarla por consulta.
- `matriz-estados.md` y `anulacion-digifact-test.md` seguían diciendo «plazo sin verificar»; se les añadió una línea que remite a este informe. El `reglas_normativas` versionado de la base (`anulacion_dte`, solo `sin_plazo` o `dias_calendario`) **no** puede expresar «vencimiento del IVA del período de emisión»: por eso el plazo vive en código y en `plataforma_parametros`, no en esa tabla (que sigue sembrada «sin verificar» y no se modificó).

## 5. Impacto en el sistema (qué se implementó)

Nada de lo siguiente se aplicó a producción ni a Digifact real; todo corre contra Digifact **simulado** y PostgreSQL local.

| Pieza | Cambio |
|---|---|
| `fel/proveedores/src/plazo_anulacion.ts` (nuevo) | La regla, pura. Una sola implementación para TEST y simulado. Hora de Guatemala (UTC−6 fijo); emisión (no certificación); por día; nunca lanza: lo no determinable es «no verificable» y **falla cerrado** |
| `fel/proveedores/src/felgt_servicio.ts` | `anular` mide el plazo **antes** de la consulta previa y de la escritura previa: fuera de plazo → `ANULACION_FUERA_DE_PLAZO` (422), no verificable → `PLAZO_NO_VERIFICABLE` (422); sin llamada a Digifact ni escritura. Nuevo `plazoAnulacion(ctx, doc)` (solo lectura, para la pantalla). `conciliarAnulacion` informa el plazo restante cuando el documento vuelve a «certificado». Parámetros leídos en **cada** petición. «Pendiente de autorización» → «desconocida» |
| `fel/proveedores/src/anulacion_prueba.ts` y `digifact_prueba.ts` | El paso manual `anular-test` mide el plazo con la fecha de emisión que informa Digifact (opcional: solo si el llamador da el reloj; el script real lo da) |
| `fel/demo-facturacion/src/anulacion_plazo.ts` (nuevo) | Lee los parámetros de `plataforma_parametros` (solo servidor) y los feriados de `FEL_ANULACION_FERIADOS` |
| `fel/demo-facturacion/src/digifact_entorno.ts` | Conecta esa lectura al servicio (TEST) en el despliegue |
| `fel/demo-facturacion/src/api_digifact.ts` | `GET …/digifact` devuelve `plazoAnulacion`; los errores llevan `detalle` (plazo y sugerencia) |
| `fel/demo-facturacion/src/api_practico.ts` | La anulación **simulada** aplica la misma regla (422 `anulacion_fuera_de_plazo`, antes de tocar nada) y el detalle del documento trae `plazoAnulacion` |
| `fel/demo-facturacion/web/js/anular.js`, `digifact.js`, `proceso.js` | Sin rediseñar: un aviso con «Plazo para anular» (hasta cuándo y cuántos días quedan, o «VENCIDO» con la sugerencia y el supuesto sin confirmar), repetido en el diálogo de confirmación; el botón se deshabilita si el servidor bloquearía. El servidor vuelve a medir al anular |
| `fel/docs/migracion-plazo-anulacion/` (propuesta, **no aplicada**) | Inserta las cinco claves en `plataforma_parametros` (idempotente, con reversión). Sin ella el servidor usa exactamente los mismos valores |

**Parámetros de plataforma** (numéricos, tabla `plataforma_parametros`; ausentes o no válidos = omisión, **el plazo siempre se aplica**):

| Clave | Omisión | Qué es | Certeza |
|---|---|---|---|
| `anulacion_plazo_aplicar` | 1 | 1 = rechaza fuera de plazo; 0 = solo informa (apagado de emergencia) | decisión de producto |
| `anulacion_iva_modo` | 1 | 1 último día hábil del mes siguiente · 2 último día calendario del mes siguiente · 0 fin del mes de emisión | **INFERIDO** (A6) |
| `anulacion_margen_dias` | 0 | días que se restan al límite del IVA | prudencia |
| `anulacion_margen_seg` | 30 | segundos antes de medianoche desde los que ya no se envía (el certificador estampa la fecha al recibir) | prudencia (A24) |
| `anulacion_cf_dias` | 1 | CF: días posteriores al de la emisión | CONFIRMADO (A7) |
| `FEL_ANULACION_FERIADOS` (variable del servidor) | vacía | feriados AAAA-MM-DD que no cuentan como día hábil | INFERIDO; no se inventó un calendario |

**Ejemplos del cálculo** (verificados por pruebas): emitido el 30/10/2026 con NIT → hasta el lunes 30/11/2026. Emitido el 15/09/2026 con NIT → viernes 30/10/2026 (último día hábil; el 31 es sábado) o sábado 31/10 con el modo 2. Emitido el 10/12/2026 → viernes 29/01/2027 (el 31 es domingo). CF emitido el viernes 27/11 → hasta el sábado 28/11 a las 23:59:29 (margen de 30 s).

**Lo que NO hace** (y por qué):
- No comprueba desde NEXA las condiciones de A15 (nota asociada, retenciones, Asiste Libros…): las verifica la SAT; el rechazo llega como mensaje del certificador. Comprobar la nota asociada en local requeriría una lectura del sistema que hoy no existe.
- No tramita la anulación extemporánea ni su seguimiento, ni la reversión de una anulación.
- No notifica al receptor (A4) ni implementa el modelo especial de CF a 5 días (A25).
- No verifica la prescripción (A14), ni el efecto contable (A18).
- Producción sigue **bloqueada** en el cliente de Digifact; nada de esto la habilita.

**Pruebas**: `proveedores/pruebas/plazo_anulacion_test.ts` (15, regla pura), `anulacion_plazo_servicio_test.ts` (12, servicio), una prueba nueva en `anulacion_prueba_test.ts` (paso manual `anular-test`), `demo-facturacion/tests/anulacion_plazo_api_test.ts` (5, API simulada y TEST, parámetros, feriados, propuesta SQL) y los dos recorridos en navegador `e2e_anulacion.cjs` y `e2e_anulacion_digifact.cjs` (ampliados). Resultados reales y mutaciones: sección 8.

## 6. Preguntas abiertas para el contador o asesor fiscal

1. **Resolución SAT-DSI-1793-2026 (vigente desde el 12/11/2026)**: ¿modifica o reemplaza el plazo de anulación de «Reglas y Validaciones»? ¿Qué versión de «Reglas y Validaciones» está vigente hoy (la leída es de abril/agosto de 2026)? Si el plazo ya no existe, basta poner `anulacion_plazo_aplicar` = 0.
2. **Vencimiento de la declaración mensual del IVA**: ¿es el último día hábil o el último día calendario del mes siguiente? Si cae en sábado, domingo o feriado, ¿se corre al día hábil anterior o al siguiente? ¿Es igual para régimen general, pequeño contribuyente y los regímenes de las facturas FAPE, FAAE, FARP, FPEC? Con la respuesta se fija `anulacion_iva_modo` y la lista de feriados (el 30 de junio, por ejemplo, podría contar).
3. **Consumidor Final**: ¿qué regla aplica la SAT a un CF con un tipo de DTE que no lista (FACA, FCCA, FAPE, FCPE, FAAE, FCAE, NCRE, NDEB, RECI)? Y el modelo especial de CF permite sustituir el documento hasta 5 días calendario después, pero la regla de anulación CF solo llega al día siguiente: ¿cómo se concilian?
4. **Anulación extemporánea**: requisitos, documentos, plazo de respuesta y quién la tramita. ¿Conviene que NEXA FEL ayude a darle seguimiento?
5. **Prescripción**: ¿cuántos años tiene el período del IVA a efectos de A14, y tiene alguna consecuencia práctica por encima del límite del vencimiento?
6. **Efecto contable y fiscal**: ¿cómo se registra una anulación en el libro de ventas y en la declaración? ¿Cuándo conviene anular y cuándo una nota de crédito (por ejemplo, devoluciones tardías)? ¿Qué pasa con una nota emitida pasados dos meses (art. 17)?
7. **Nota asociada**: si la factura ya tiene una nota de crédito vigente, ¿el camino es anular primero la nota y luego la factura? ¿Una nota de débito cuenta igual?
8. **Motivo**: ¿hay que usar el catálogo 001 a 009 de la SAT, o vale texto libre?
9. **Notificación al receptor**: ¿qué medio y qué evidencia debe guardar el emisor? ¿Debe NEXA FEL enviarla?
10. **Para Digifact** (no para el contador): ¿qué código y mensaje devuelve `CancelFelGT` cuando la SAT manda la anulación a extemporánea? ¿Cómo estampa la «fecha de anulación» (hora de su servidor) y qué hace cerca de medianoche? ¿Hay catálogo de errores de anulación?
11. **Textos legales no leídos**: Ley del IVA (arts. 3, 17, 29, 40), Código Tributario, Decreto 20-2006, Acuerdo de Directorio 13-2018 y Decreto 31-2024: ¿hay algo en ellos que cambie lo anterior?

## 7. Anexo: textos oficiales literales de F1 (para quien verifique)

- **§2.12.6, n.º 1**: «El ID del receptor del DTE es diferente de CF y La casilla “Fecha de anulación” excede la fecha de vencimiento de la declaración mensual del IVA del período impositivo al que corresponde el documento a anular (Fecha de Emisión del DTE a Anular) o El ID del receptor es CF y El tipo de DTE es FACT, FCAM, FPEQ, FCAP, FEPE, FESP, FARP, FCRP, FPEC, FCPC y FACP y la fecha de anulación respecto a la de emisión del DTE excede el día actual y el día posterior respecto a la fecha de emisión.» → certificador y SAT: «Se envía a módulo de anulación extemporánea para aprobación».
- **§2.12.1, n.º 2**: «El contenido de la presente casilla, corresponde a un DTE registrado en la SAT, el cual tiene asociado uno o más DTE del tipo “NDEB” o “NCRE” con estado Vigente.» → «Error. El DTE a anular, tiene asociada alguna Nota de Débito o Crédito.»
- **§2.20**: «Consiste en dejar sin efecto un DTE, siendo función y responsabilidad del Emisor, debiendo notificar al receptor del DTE sobre la anulación del mismo por los medios que tenga a su disposición, derivado de los efectos tributarios y contables que conlleva.»
- **§2.20.1**: «a) La anulación únicamente la puede solicitar el emisor del DTE y debe contar la firma electrónica del emisor. b) No se puede anular un DTE que corresponda a un período mensual del Impuesto al Valor Agregado ya prescrito. c) La anulación debe contar con firma del Certificador. d) La transacción de anulación aplica exclusivamente a los DTE emitidos dentro del régimen FEL. […]»
- **§2.2.1, n.º 1**: «El día, mes y año de la casilla “Fecha y hora de emisión” tiene una antigüedad mayor a cinco días con respecto al día, mes y año de la casilla “Fecha y hora de certificación” […] (Se cuenta a partir del siguiente día de la emisión).»
- **F2 `FEL_ANU375`**: «La fecha de anulación excede el plazo de vencimiento de la declaración mensual del IVA.» **`FEL_ANU376`**: «La fecha de anulación no puede ser inferior a la fecha de emisión del DTE a anular.»

Cómo reproducirlo: descargar el PDF de F1 de la dirección indicada y comprobar el SHA-256; los archivos F2 a F4 están en `fel/fiscal/recursos/sat-fel/` (su integridad la verifica `cargarRecursos()` con el manifiesto).

## 8. Verificación (resultados reales del 29/11/2026, todo local y simulado)

| Qué | Resultado |
|---|---|
| Proveedores: `deno test --allow-net=127.0.0.1 pruebas/` (como en CI) | **287 pasan, 0 fallan** (incluye las 28 nuevas del plazo y las de anulación existentes) |
| Demostración, API de anulación y pruebas existentes: `anulacion_test`, `anulacion_digifact_api_test`, `digifact_entorno_anulacion_test`, `practico_api_test`, `seguridad_api_test` | todas pasan |
| Demostración, resto de la carpeta `tests/` (excluidas las áreas de otros agentes: `core_*`, `auth_*`, `correo*`, `logotipo*`) | **121 pasan, 0 fallan, 5 ignoradas** (necesitan PostgreSQL real o un rol) |
| PostgreSQL 16 real (`tools/test-demo-pg.sh`: plazo, anulación TEST y simulada, práctico, seguridad) | **10 pasan, 0 fallan, 1 ignorada**; en este modo el servicio de TEST se arma con `crearDigifactParaBd` (el cableado real del despliegue) |
| `tools/test-rol-app.sh` (la base conectada como `nexa_app`, con la anulación en el recorrido) | todos los pasos OK |
| Navegador (Playwright, Chromium): `e2e_anulacion.cjs` y `e2e_anulacion_digifact.cjs` ampliados | **OK** (360, 390 y 1100 px; 320 a 430 px el diálogo) |
| `deno check` | los archivos tocados y las pruebas de anulación, sin errores. Quedan 2 errores en `servidor.ts:83`, que vienen del trabajo en curso de otro agente (firma de `core_modulo.ts`), no de este cambio |
| **No se pudo** | ejecutar la carpeta `tests/` completa en una sola corrida: `core_aprovisionar_test` y `core_modulo_test` fallan por el trabajo en curso de la integración CORE (columna `usuario`, función `fel_core_sesion_abrir`) y `core_servidor_test` se colgó (se detuvo la corrida) |

**Mutaciones manuales** (sobre una COPIA del árbol; se aplica una, se corren las pruebas, se restaura): **17 de 17 detectadas**.

| # | Mutación | Resultado |
|---|---|---|
| 1 | el instante límite deja de ser exclusivo (`<` pasa a `<=`) | proveedores: 4 fallos |
| 2 | «hoy» se mide en UTC en vez de en hora de Guatemala | proveedores: 4 fallos |
| 3 | el período del IVA se toma de la fecha de certificación | proveedores: 7 fallos |
| 4 | el servicio ya no rechaza fuera de plazo | proveedores: 7 fallos |
| 5 | el servicio ignora los parámetros de plataforma | proveedores: 2 fallos |
| 6 | la regla CF da un día de más | proveedores: 5 fallos |
| 7 | no se distingue a Consumidor Final | proveedores: 6 fallos |
| 8 | «pendiente de autorización» de la SAT se trata como rechazo | proveedores: 1 fallo |
| 9 | la anulación simulada ya no aplica el plazo | demostración: 1 fallo |
| 10 | la lectura de `plataforma_parametros` se desconecta | demostración: 4 fallos |
| 11 | la API del documento TEST no devuelve el plazo | demostración: 1 fallo |
| 12 | el detalle del rechazo (plazo y sugerencia) no llega a la pantalla | demostración: 1 fallo |
| 13 | pantalla: el botón no se deshabilita con el plazo vencido | navegador (e2e Digifact): falla |
| 14 | pantalla: no se muestra el bloque del plazo | navegador (e2e Digifact): falla |
| 15 | pantalla simulada: la tarjeta no recibe el plazo | navegador (e2e simulado): falla |
| 16 | la anulación simulada trata a todos como receptores con NIT | demostración: 1 fallo |
| 17 | el servicio mide el plazo después de la consulta previa | proveedores: 7 fallos |

Dos mutaciones se corrigieron al revisarlas: la primera versión de la 9 «se detectaba» solo por un error de tipos (se reescribió para que fallara por comportamiento) y la primera de la 16 era equivalente (el NIT del cliente CF de la demostración es «CF»), así que sobrevivía; se cambió por otra real.

