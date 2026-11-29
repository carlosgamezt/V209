# Digifact Guatemala · envío y reenvío de un DTE ya certificado por correo; cambio de destinatario

Consulta del **29/11/2026** (ampliada el mismo día con el dato nuevo del propietario). Alcance: (a) enviar o reenviar por correo un DTE ya certificado; (b) corregir o cambiar el destinatario sin recertificar. No se modificó código ni otros archivos; no se envió nada a Digifact; no se usó ningún endpoint no documentado.

Niveles de certeza: **CONFIRMADO** (documentación oficial de Digifact), **REPORTADO** (fuente indirecta: el propietario, soporte según este repositorio, o un resultado de búsqueda no abierto), **NO ENCONTRADO** (no aparece en lo consultado; no equivale a «no existe»).

## 0. Dato nuevo que prevalece y nueva hipótesis

**REPORTADO por el propietario:** en la interfaz web de Digifact TEST (portal del emisor) sí se puede **enviar por correo una factura ya emitida y certificada**. No se pudo verificar desde esta sesión (no hay acceso al portal).

Consecuencias:

- Se **retira** la conclusión anterior de que «Digifact solo envía al certificar». Esa afirmación venía de la respuesta de soporte del 19/11/2026 (citada en `docs/CORREO-POR-DIGIFACT.md`, correo original no incluido en el repositorio) y queda **contradicha** por lo que ve el propietario. Cómo se concilian ambas cosas es desconocido: puede que soporte se refiriera solo a la API pública, o que el portal use un servicio que la documentación pública no publica.
- **Hipótesis de trabajo (NO confirmada):** existe un servicio de Digifact que envía por correo un DTE ya certificado y el portal lo usa. Podría ser un servicio compartido `SHARED_*` no publicado, otro endpoint, o una función interna del portal sin API para integradores.
- **Precedente en el repositorio que hace verosímil la hipótesis:** `SHARED_GETINFOCUI` (consulta por CUI) **no figura en la documentación pública**, pero Digifact la confirmó por escrito (correo de su soporte, 17/11/2026, según `proveedores/src/digifact_gt.ts`). Es decir, Digifact entrega por escrito servicios documentados solo a petición. Un servicio de envío podría seguir ese camino, pero eso es una **inferencia, no un hallazgo**.
- **Regla:** no se implementa ni se propone ningún endpoint obtenido de la observación del portal. Solo se usa lo que Digifact documente o autorice por escrito.

## 1. Resumen de lo encontrado en documentación oficial (29/11/2026)

1. **API pública: NO ENCONTRADO un servicio de envío o reenvío.** `api.md` lista 9 operaciones (token, certificar, anular, consultar DTE, consultar NIT, obtener documento, nota de crédito total, endoso, consultar endoso). Los términos enviar (en sentido de correo), SendEmail, EmailDTE, correo, reenvío, notificación y «servicios compartidos» **no aparecen**.
2. **Servicios `SHARED_*` publicados (solo estos):** `SHARED_GETDTEINFO` y `SHARED_GETINFONITcom` en `api.md`; `SHARED_GETREPORTDAILYCONTINGENCIA`, `SHARED_GETREPORTDAILYACUSES` y `SHARED_GETREPORTDAILYRESUMEN` en la guía de reportes diarios (solo TEST por ahora). Ninguno envía correo. Ninguna página dice que existan otros ni que se entreguen a petición. Los nombres que usa NEXA y que **no** están publicados: `SHARED_GETINFOCUI` (confirmado por soporte).
3. **Catálogos (13), novedades (última entrada 20/11/2026: Endoso, solo TEST), conceptos, ejemplos, guías (hay una sola) y MCP de la documentación (17 herramientas):** ninguno trata correo ni reenvío. El documento de SAT «Reglas y Validaciones FEL V2.2» (160 páginas, texto extraído y revisado) solo menciona correo para respuestas de anulación y para avisos de contingencia a SAT; **no define** cómo el emisor o el certificador entrega el DTE al receptor.
4. **`AdditionalDocumentInfo.DocTemplate` existe** en el esquema JSON oficial («Plantilla del documento», cadena o nulo, sin límites). La documentación en prosa y los ejemplos no lo explican. No se sabe qué plantilla elige. No enviarlo hasta confirmación.
5. **`GetDocument` (CONFIRMADO)** entrega XML, HTML, PDF o JSON de un DTE certificado: base para un envío por canal propio si Digifact no ofrece un servicio de envío.
6. **Esquema y documentación sobre `Email` del receptor:** se contradicen en la cantidad (prosa: una; esquema: arreglo sin máximo). Sin respuesta oficial.
7. **Sitios no accesibles desde esta sesión** (red del entorno): `www.digifact.com.gt` y `portal.sat.gob.gt`. La ayuda comercial y el manual de SAT sobre notificaciones a correo no se pudieron revisar.

## 2. Tabla de capacidades

| Capacidad | Estado | Fuente | Certeza |
|---|---|---|---|
| Enviar por correo, desde la interfaz web de Digifact TEST (portal del emisor), una factura ya certificada | El propietario lo ve en su portal. Se ignora qué servicio usa, si adjunta PDF y XML, y si admite cambiar el destinatario | Propietario (29/11/2026); sin captura ni documento | **REPORTADO** |
| Servicio/endpoint oficial de envío o reenvío de DTE certificado (API o `SHARED_*`) | No aparece. Operaciones documentadas: `login/get_token`, `v2/transform/nuc_json` y `nuc`, `CancelFelGT`, `Shared` (`SHARED_GETDTEINFO`, `SHARED_GETINFONITcom`, 3 reportes diarios), `GetDocument`, `cert/ncredtotal`, `Endoso` (2) | [api.md](https://documentacion.digifact.com/gt/api.md), [guía de reportes](https://documentacion.digifact.com/gt/guias/reportes-diarios-contingencia-acuses-resumen.md), [catálogos](https://documentacion.digifact.com/gt/catalogos.md), [novedades](https://documentacion.digifact.com/gt/novedades.md), [MCP](https://documentacion.digifact.com/global/mcp), 29/11/2026 | **NO ENCONTRADO** |
| Existen servicios `SHARED_*` no publicados que Digifact entrega por escrito | `SHARED_GETINFOCUI` está en uso, confirmado por correo de soporte (17/11/2026) y ausente de la documentación pública | `proveedores/src/digifact_gt.ts`; `docs/AUTOLLENADO-RECEPTOR.md` | Precedente: **REPORTADO**. Que haya uno de correo: **NO ENCONTRADO** |
| Soporte dijo que no se puede reenviar por API y que el correo sale solo al certificar | Contradicha por el propietario respecto del portal; puede seguir vigente para la API pública | `docs/CORREO-POR-DIGIFACT.md`, `docs/CORREO-FACTURAS.md` (respuesta del 19/11/2026; original no está en el repositorio) | **REPORTADO** (en disputa) |
| Cambiar el destinatario después de certificar | Sin parámetro en la API pública (`GetDocument`: `AUTHNUMBER`, `TAXID`, `FORMAT`, `USERNAME`; `Shared`: `COUNTRY`, `TAXID`, `DATA1`, `DATA2`, `USERNAME`). En el portal: desconocido | [api.md](https://documentacion.digifact.com/gt/api.md) | API: **NO ENCONTRADO**. Portal: **desconocido** |
| Adjuntar PDF y XML en el envío posterior | Desconocido. Solo está confirmado (por nuestra prueba del 21/11/2026) que el correo enviado **al certificar** llevó PDF y XML | `docs/digifact/RESULTADO-PRUEBA-CORREO-DIGIFACT-TEST.md` | Envío posterior: **NO ENCONTRADO**. Al certificar: observado |
| Disponibilidad en TEST y en producción | TEST: el propietario lo ve en el portal. Producción: desconocido | Propietario | TEST: **REPORTADO**. Producción: **NO ENCONTRADO** |
| Incluido en el servicio contratado o con permiso o costo adicional | Sin información. La guía de reportes sí avisa que algunos servicios `SHARED_*` están «por ahora solo en TEST» | [guía de reportes](https://documentacion.digifact.com/gt/guias/reportes-diarios-contingencia-acuses-resumen.md) (solo para el patrón de disponibilidad) | **NO ENCONTRADO** |
| Correo al certificar con `Buyer.Contact.EmailList.Email` | Campo oficial: tipo L, 50 caracteres, «Email válido». El envío al certificar lo comprobó nuestra prueba (remitente `eface@digifact.com.gt`, PDF y XML) | [nuc/json.md](https://documentacion.digifact.com/gt/nuc/json.md); `docs/digifact/RESULTADO-PRUEBA-CORREO-DIGIFACT-TEST.md` | Campo: **CONFIRMADO**. Efecto: observado y **REPORTADO** por soporte |
| Varios correos por receptor | Prosa: una ocurrencia. Esquema: arreglo, `minItems: 1`, sin máximo | [nuc/json.md](https://documentacion.digifact.com/gt/nuc/json.md); `NUCSchema.gt.json` (copia local, 14/11/2026) | Contradicción **CONFIRMADA**; comportamiento **NO ENCONTRADO** |
| `Seller.Contact.EmailList` | «Correo válido del emisor»; efecto sobre destinatarios no descrito (NEXA lo envía si el emisor tiene correo) | [nuc/json.md](https://documentacion.digifact.com/gt/nuc/json.md) | Campo: **CONFIRMADO**. Efecto: **NO ENCONTRADO** |
| `AdditionalDocumentInfo.DocTemplate` | Existe en el esquema; función, valores y efecto sobre el correo no documentados | [NUCSchema.json](https://documentacion.digifact.com/schemas/gt/NUCSchema.json) y copia local (línea 1248) | Existencia: **CONFIRMADO**. Función: **NO ENCONTRADO** |
| Plantilla y logotipo por emisor (cómo se asignan; multiempresa; costo) | Soporte dijo que se elige en el portal. El correo de TEST (emisor TEST GENS) mostró el logotipo de AGRIPACK | `docs/CORREO-POR-DIGIFACT.md`; `RESULTADO-PRUEBA-CORREO-DIGIFACT-TEST.md` | Portal: **REPORTADO**. Alcance y costo: **NO ENCONTRADO** |
| Confirmación de entrega, rebote, webhooks | Sin endpoint ni evento publicado. Nuestra prueba solo pudo verificar la entrega a mano | api.md, novedades, MCP | **NO ENCONTRADO** |
| Descarga de XML y PDF de un DTE certificado | `GET /GetDocument`; probado en TEST el 15/11/2026 | [api.md](https://documentacion.digifact.com/gt/api.md) | **CONFIRMADO** |
| Recertificar para provocar otro correo | Genera otro DTE; la deduplicación por `VALIDAR_REFERENCIA_INTERNA` sigue sin confirmar | `docs/digifact/integracion-pendiente.md` | Descartada |
| Manual de SAT «Servicio de Notificaciones a Correo Electrónico» | Aparece en un listado de la página de emisores de SAT (resultado de búsqueda); no se pudo abrir ni saber qué notifica | Búsqueda sobre `portal.sat.gob.gt/portal/emisor-de-dte/` | **REPORTADO** (sin verificar) |

## 3. Qué NO se pudo confirmar

- Qué servicio, endpoint o función de portal usa el envío que ve el propietario, y si Digifact lo ofrece a integradores con documentación.
- Si ese envío adjunta PDF y XML, y si admite cambiar el destinatario o enviar a varios.
- Si existe en producción y si está incluido en el contrato, requiere permiso, usuario de portal o tiene costo.
- Por qué soporte respondió el 19/11/2026 que no se puede reenviar por API.
- El contenido del correo original de soporte (el repositorio solo guarda la cita).
- Qué hace `DocTemplate`, y cómo se asigna plantilla y logotipo por emisor (el caso AGRIPACK).
- Límites de volumen, remitente fijo, confirmación de entrega o rebote, y retención de documentos descargables.
- Ayuda comercial de Digifact y manual de SAT (sitios bloqueados en esta sesión; hay que autorizarlos en la red del entorno para repetir la búsqueda).
- Método: las páginas se leyeron con una herramienta que resume el contenido. `DocTemplate` se contrastó con la copia local del esquema y el texto del PDF de SAT se extrajo y buscó directamente. Las demás ausencias provienen de lecturas resumidas.

## 4. Procedimiento OPCIONAL para que el propietario capture evidencia en su sesión de TEST

**Para qué sirve:** solo para saber **qué preguntarle a Digifact** (nombre del servicio, forma de los parámetros). **No** se usará como integración. Ningún dato obtenido así autoriza a llamar a un servicio que Digifact no haya documentado o autorizado por escrito. Es opcional y lo hace él, en su propia sesión autorizada de **TEST**; la sesión de desarrollo no entra al portal.

**Condiciones:** solo TEST, solo una factura de prueba, solo a un correo propio. No hacerlo en producción. No repetir ni reproducir la solicitud fuera del portal (nada de `curl`, Postman ni scripts).

**Pasos (Chrome):**
1. Abrir el portal de Digifact TEST e iniciar sesión como siempre.
2. Abrir DevTools: `F12` (o `Ctrl+Shift+I`) y elegir la pestaña **Network**.
3. Marcar **Preserve log**. Opcional: filtrar por **Fetch/XHR**. Pulsar el icono de limpiar para empezar sin ruido.
4. En el portal, abrir una factura de prueba **ya certificada** y ejecutar «Enviar por correo» hacia un correo **propio**. Anotar si el portal permite escribir o cambiar el correo antes de enviar, si permite varios correos y si ofrece elegir PDF, XML o ambos.
5. En Network, buscar la solicitud nueva que aparece justo al enviar (suele ser POST; el estado normalmente es 200). Seleccionarla.
6. En **Headers → General**, anotar solo: **método**, **ruta** de la URL **sin los valores** de la cadena de consulta (por ejemplo `/api/…` y los **nombres** de los parámetros), y **código de estado**.
7. En **Payload** (o «Query String Parameters»), anotar solo los **nombres** de los campos y su forma (texto, lista, objeto), **sin valores**. Si hay un campo que nombra el servicio (por ejemplo uno llamado `DATA1` o similar), sí se puede copiar **ese** valor, porque es un nombre de servicio y no un dato.
8. En **Response**, anotar solo la **estructura** (nombres de las claves y el mensaje general de éxito o error), sin datos personales.
9. Opcional: una captura de pantalla de la ventana del portal donde se ve el formulario de envío, **sin** mostrar el correo completo, el NIT del cliente ni el token. Recortar o tapar esas partes.

**Qué copiar (y solo esto):** método HTTP; ruta sin valores; nombres de parámetros; nombre del servicio si aparece como valor fijo; código de estado; estructura de la respuesta; y las observaciones del paso 4.

**Qué NO pegar en el chat, el repositorio, un correo ni un documento:**
- Cabecera `Authorization`, tokens o JWT de Digifact (en TEST valen ≈ 30 días y dan acceso a la cuenta).
- `Cookie`, `Set-Cookie`, identificadores de sesión.
- Contraseñas o cualquier campo de inicio de sesión.
- Valores de `Username` o NIT de la cuenta, correos completos, UUID de autorización y contenidos de XML o PDF.
- **«Copy as cURL»** y **«Copy as fetch»**: incluyen la cabecera de autorización y las cookies.
- Un **HAR completo** sin limpiar. Si se decide exportar un HAR, **antes de compartirlo** abrirlo en un editor de texto y eliminar o vaciar todas las entradas `Authorization`, `Cookie`, `Set-Cookie`, `X-…Token`, los cuerpos con contraseñas, tokens o correos, y las demás solicitudes ajenas al envío. Si no se está seguro de haber limpiado todo, **no compartirlo**: bastan los datos de arriba.

**Después:** si el token o una cookie se pegaron por error en algún lado, cerrar la sesión del portal y cambiar la contraseña de la cuenta de TEST.

## 5. Preguntas exactas para soporte de Digifact (listas para copiar)

Destinatarios sugeridos: soporte de Digifact GT (+502 3357 7512; asunto recomendado por su documentación: `[NIT] Tipo_GENERAL`), con copia a Emmanuel Guerra y Jeimmy Jimenez.

**Asunto:** `[5888492] Tipo_GENERAL · Envío y reenvío de DTE ya certificado por correo: servicio oficial, destinatario, adjuntos, TEST y producción, costo y permisos`

> Buenos días. Somos NEXA FEL, integrador que certifica con Digifact mediante `nuc_json` para varias empresas emisoras. En el portal de TEST de Digifact se puede enviar por correo una factura ya certificada. Les pedimos respuesta por escrito. Solo queremos usar servicios documentados o autorizados por ustedes; no usaremos ningún servicio que no nos entreguen formalmente.
>
> **A. Servicio oficial de envío o reenvío de un DTE ya certificado**
> 1. ¿Qué servicio utiliza el portal para enviar por correo un DTE ya certificado? ¿Existe un endpoint o servicio compartido (`/api/Shared` con algún `DATA1 = SHARED_*`, u otro) para hacerlo por integración?
> 2. Si existe: nombre exacto del servicio, método y ruta en TEST y producción, parámetros (nombre, formato, obligatorio u opcional), encabezados, ejemplo de solicitud y de respuesta, y catálogo de códigos de respuesta.
> 3. Si existe pero no está publicado: ¿pueden entregarnos su documentación, como hicieron con `SHARED_GETINFOCUI`, y habilitarlo para nuestro usuario? ¿Qué trámite requiere?
> 4. Si solo existe en el portal y no para integradores: ¿pueden confirmarlo por escrito y decirnos si está previsto publicarlo y cuándo?
> 5. Su respuesta anterior (19/11/2026) indicó que no se puede reenviar por API y que el correo solo sale al certificar. ¿Sigue vigente solo para la API pública y no para el portal? Pedimos que lo aclaren.
>
> **B. Destinatarios**
> 6. En el envío posterior a la certificación, ¿se puede indicar o cambiar el destinatario sin recertificar? ¿Se permite más de un destinatario, con copia o copia oculta? ¿Cuál es el máximo y la longitud máxima de cada dirección?
> 7. ¿El correo del receptor del NUC (`Buyer.Contact.EmailList.Email`) queda guardado en Digifact? ¿El nuevo destinatario reemplaza al anterior o se suma, y queda algún registro?
> 8. En `Buyer.Contact.EmailList.Email`, la documentación indica una ocurrencia y el esquema JSON define un arreglo sin máximo. ¿Cuál es la regla real y a quiénes se envía?
>
> **C. Contenido del envío**
> 9. ¿El envío posterior adjunta el PDF y el XML certificados originales sin alteración? ¿Puede elegirse solo PDF, solo XML o ambos? ¿Tiene tamaño máximo de adjuntos?
> 10. ¿El asunto, el texto y el remitente (`eface@digifact.com.gt`) son fijos? ¿Se puede definir un `Reply-To` por emisor? ¿Qué efecto tiene `Seller.Contact.EmailList`?
>
> **D. Disponibilidad, contrato, permisos y costo**
> 11. ¿El servicio existe en TEST y en producción? Si solo está en TEST, ¿cuándo estará en producción?
> 12. ¿Está incluido en el servicio de certificación contratado o tiene costo (por correo, por documento, mensual) o requiere habilitación o contrato adicional? ¿Hay un monto o condición para integradores con varios NIT?
> 13. ¿Requiere permisos, roles o credenciales adicionales (usuario de portal, rol, otro usuario de API o parámetro `TAXID` distinto)? ¿Cómo se habilita para cada NIT emisor, y lo cubre la cuenta de integrador?
> 14. ¿Qué documentación técnica podemos solicitar formalmente (especificación del servicio, guía de errores, versión de la API en TEST y producción)?
>
> **E. Límites y control**
> 15. ¿Hay límite de envíos por documento, por minuto, por día o por cuenta? ¿Qué respuesta devuelve al excederlo?
> 16. ¿Un reenvío al mismo destinatario del mismo DTE se bloquea, se permite o se registra? ¿Se puede evitar duplicados con alguna clave de idempotencia?
> 17. ¿Cómo sabemos si el correo se entregó, rebotó o fue rechazado (consulta, reporte, webhook o aviso de rebote)? ¿A quién se notifica y a qué dirección?
> 18. En TEST, ¿el correo llega a la dirección real indicada? ¿Hay diferencias de comportamiento en producción?
>
> **F. Plantilla y logotipo por emisor**
> 19. En nuestra prueba de TEST (emisor TEST GENS, NIT 5888492) el correo llegó con el logotipo de AGRIPACK. ¿Por qué? ¿La plantilla y el logotipo se asignan por NIT emisor, por usuario, por integrador o de forma global?
> 20. Como integrador con muchos emisores: ¿cada NIT puede tener su propia plantilla y logotipo? ¿Quién la configura y dónde? ¿Puede un emisor mostrar el logotipo de otro?
> 21. ¿Qué es y qué hace `AdditionalDocumentInfo.DocTemplate` («Plantilla del documento» en el esquema JSON oficial)? ¿Cambia la plantilla del correo, la del PDF o ambas? ¿Cuáles son los valores válidos y cómo se obtienen? Si enviamos un valor inexistente, ¿se rechaza el NUC o se ignora?
> 22. ¿La personalización de plantilla o logotipo tiene costo, desarrollo a medida o plazo?
>
> **G. Si no hay servicio para integradores**
> 23. Confirmen por escrito que, en ese caso, el camino soportado es descargar el DTE con `GetDocument` y enviarlo nosotros por un canal propio, y que hacerlo no infringe condiciones del servicio ni de SAT (el DTE no se altera; solo se transmiten el XML y el PDF originales).
>
> **H. Destinatarios externos en TEST, volumen y consentimiento (pregunta separada)**
> 24. En TEST, ¿el correo del DTE se envía a cualquier dirección de `Buyer.Contact` (personas u organizaciones distintas del integrador) o solo a una lista autorizada? ¿Hay límites de volumen, reputación del remitente `eface@digifact.com.gt`, avisos de consentimiento o baja exigidos, dominios bloqueados, comportamiento ante rebotes y diferencias con producción? El detalle completo (16 preguntas) está en `CONSULTA-DESTINATARIOS-EXTERNOS-TEST.md`.
>
> Les agradeceremos respuesta por escrito y, de ser posible, una breve llamada. Gracias.
> NEXA FEL

## 6. Implicación para NEXA (sin decidir nada)

- La decisión vigente del repositorio («Digifact solo envía al certificar; no se puede reenviar») queda **en revisión** hasta que Digifact responda. No se ha cambiado ninguna documentación ni código.
- Mientras no haya respuesta escrita: no enviar `DocTemplate`, no enviar más de un correo en `Buyer.Contact.EmailList.Email`, no recertificar para provocar un correo, no usar servicios no documentados y mantener las exclusiones mutuas entre proveedores de correo para evitar duplicados.
- El correo propio de NEXA con artefactos descargados por `GetDocument` sigue siendo la única vía de reenvío y de corrección de destinatario que no depende de Digifact (apagado hoy).

## 7. Páginas consultadas el 29/11/2026

Leídas: `documentacion.digifact.com/gt/` (índice), `/gt/api` y `/gt/api.md`, `/gt/nuc.md`, `/gt/nuc/json.md`, `/gt/nuc/ejemplos.md`, `/gt/catalogos.md`, `/gt/conceptos.md`, `/gt/novedades.md`, `/gt/guias` y la guía de reportes diarios, `/gt/documentos` y `/gt/documentos/100` (PDF de SAT, texto extraído), `/schemas/gt/NUCSchema.json`, `/global/mcp`.
Repositorio: `proveedores/src/digifact_gt.ts`, `nuc_gt.ts`, `proveedores/digifact/` (esquema y 3 ejemplos), `docs/digifact/*`, `docs/CORREO-*.md`. No hay catálogo de servicios descargado más allá de lo anterior.
Búsquedas web: sin resultados oficiales de Digifact sobre envío o reenvío. Bloqueadas por la red de la sesión: `www.digifact.com.gt`, `portal.sat.gob.gt`.
