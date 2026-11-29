# Correo de facturas · evaluación de proveedores y guion de prueba controlada

> ## DECISIÓN OFICIAL (29-nov-2026): proveedor A (Digifact) único; B (Resend) futuro y DESACTIVADO; C (híbrido) descartado por ahora
> Ver la sección «Decisión oficial vigente» de `CORREO-DESTINATARIOS-TEST-Y-PRODUCCION.md` (puerto del envío posterior, bloque único de correo, reglas y pruebas). La recomendación C de abajo queda **archivada**: no se desarrolló el enrutador multi-proveedor ni el remitente centralizado. Corrección importante a este comparativo: la celda «solo al certificar; no se puede reenviar por API» (respuesta de soporte, 19/11/2026) está **en revisión**: el propietario comprobó en el portal Digifact TEST que sí se puede enviar una factura ya certificada; el servicio oficial se está investigando (`digifact/REENVIO-Y-CORRECCION-DE-CORREO.md`) y mientras tanto la interfaz muestra «Envío posterior pendiente de habilitar con Digifact».


Complementa `CORREO-DESTINATARIOS-TEST-Y-PRODUCCION.md`. **Las cifras de costo no están respaldadas por ningún documento del repositorio: se marcan «a verificar» y no se inventan.** Lo que sí consta (decisiones y hechos) viene de `docs/CORREO-POR-DIGIFACT.md`, `docs/CORREO-FACTURAS.md`, `docs/CORREO-PRIMERA-PRUEBA-REAL.md` y `docs/digifact/*`.

## 1. Comparativo
| Criterio | A · Digifact | B · Resend (módulo propio) | C · Híbrido por empresa |
|---|---|---|---|
| Quién envía | Digifact, al certificar, con su plantilla (se elige en su portal) | NEXA FEL por la API de Resend | La empresa elige: `digifact` \| `resend` \| `ninguno` (\| `ambos` confirmado) |
| Costo | Incluido en el servicio de certificación según lo hablado; personalización a medida: **a verificar** (consulta enviada, sin respuesta registrada: `digifact/borrador-consulta-plantilla-correo.md`) | **a verificar** (plan, límites diarios/mensuales y precio de Resend: no hay cifras en el repo; el repo solo dice «plan gratuito basta para pruebas») | Suma de los dos según uso; **a verificar** |
| Límites | Al certificar (implementado); envío posterior/reenvío: **en revisión** (el portal TEST sí lo permite; servicio oficial por documentar); no se cambian asunto ni remitente (respuesta de soporte del 19/11/2026, a reconfirmar) | Tope propio: 30/min por empresa, 10/min por persona, tope diario configurable (50 por defecto con envío real), 5 reenvíos/factura/24 h; los de Resend: **a verificar** | Los de cada uno |
| Personalización | Casi nula: la plantilla de Digifact (el 21/11 el correo llegó con el nombre del emisor TEST y, según lo observado, con logotipo ajeno: asunto pendiente con Digifact) | Total: plantilla NEXA (nombre comercial, **logotipo de la empresa como imagen en línea**, datos de la factura, «Certificado por Digifact», rótulo de prueba, reply-to por empresa; ver `CORREO-LOGOTIPO-Y-PERSONALIZACION.md`) | Por empresa |
| Reenvío / corrección de destinatario | No | Sí (con permiso y confirmación; el correo del envío no toca el DTE) | Sí, solo con `resend`/`ambos` |
| Estado de entrega | **Nunca** confirma (NEXA muestra «solicitado») | `entregado`/`rebotado` solo con el webhook firmado (pendiente de conectar en hospedado) | Cada camino con su verdad |
| Seguridad | Destinatario en el NUC (regla estricta de 50 caracteres), atado a la preparación con `correo_ref`; nada de claves de correo | Clave de Resend como secreto del servidor, remitente en dominio verificado, adjuntos íntegros por hash, nada se copia | Aislamiento por empresa; un proveedor por factura |
| Entregabilidad | Remitente `eface@digifact.com.gt` (dominio de Digifact con su reputación): entregó en Gmail el 21/11 | Depende de SPF/DKIM/DMARC del dominio del propietario y su reputación: **a verificar** con la prueba controlada (§5) | Mixta |
| Consumo Supabase/Edge/Egress | **Cero** (no pasan adjuntos por NEXA) | PDF+XML se leen de la base y se envían en base64 desde la función (por envío, ≈ decenas de KB; ver `TAMANO_MAXIMO_ADJUNTOS`); el historial devuelve solo metadatos | Solo donde se use B |
| Ventajas | Sin infraestructura ni costo de correo propio; ya probado | Identidad NEXA, reenvío, reply-to, seguimiento | Cada empresa usa lo que le conviene; migración gradual |
| Riesgos | Sin reenvío ni control; plantilla de otra marca; sin confirmación de entrega | DNS/dominio/reputación, secreto, soporte del correo | Duplicados si se configura mal (mitigado por la exclusión mutua) |

**Recomendación (a validar por el propietario):** **C** con valor inicial `ninguno` y activar por empresa: **Digifact** para quien solo necesita el correo de la certificación (cero infraestructura) y **Resend** para quien necesite reenvío, reply-to y seguimiento, **una vez** verificados dominio y entregabilidad en la prueba controlada. «Ambos» solo bajo confirmación expresa. Esta es una recomendación técnica con datos del repositorio, no una decisión de costos (**a verificar** antes de contratar nada).

## 2. Exclusión mutua (implementada y probada)
Interruptor por empresa en `correo_config_empresa` (M-X). Con `digifact`: NEXA responde `409 proveedor_no_habilitado`. Con `resend`: Digifact responde `403 correo_no_habilitado` («desde NEXA»). Sin configuración: reglas antiguas + guardia `lo_envia_digifact`. `ambos`: confirmación registrada (quién/cuándo) y envío de NEXA solo como reenvío confirmado. Concurrencia: 8 envíos simultáneos con `digifact` → 0 correos; con `resend` → 1.

## 3. Seguimiento (estados)
`solicitado → aceptado (por el proveedor) → entregado | rebotado`; `rechazado`; `fallido` (se reintenta con la misma clave; el proveedor deduplica). Digifact: solo «solicitado». Webhook de Resend: ver `CORREO-DESTINATARIOS-TEST-Y-PRODUCCION.md` §7 y §9.3.

## 4. Remitente y DNS (no verificable desde aquí)
Registros que el propietario debe crear (los **valores exactos** los entrega el panel de Resend en *Domains → tu dominio*; no se inventan aquí). Usar un **subdominio** dedicado (p. ej. `facturas.tu-dominio.com`):
| Tipo | Nombre | Para qué | Valor |
|---|---|---|---|
| TXT | subdominio de retorno (Resend suele indicar `send`) | SPF | el que muestra Resend (empieza con `v=spf1`) |
| MX | subdominio de retorno | rebotes | el que muestra Resend (prioridad incluida) |
| TXT (o CNAME) | `<selector>._domainkey` (Resend suele indicar `resend`) | DKIM | el que muestra Resend |
| TXT | `_dmarc` | DMARC | `v=DMARC1; p=none; rua=mailto:<buzón-tuyo>` para empezar en observación |
Pasos: (1) crear la cuenta de Resend y *Add Domain*; (2) crear los registros en el DNS; (3) pulsar *Verify*; (4) comprobar de solo lectura: `tools/verificar-dns-correo.sh facturas.tu-dominio.com` (no se ejecutó contra ningún dominio; imprime OK/FALTA/AVISO); (5) crear una API key «Sending access» limitada a ese dominio y entregarla por el mecanismo de secretos (nunca en el chat); (6) definir `FEL_CORREO_REMITENTE=NEXA FEL <facturas@facturas.tu-dominio.com>`. **El remitente `onboarding@resend.dev` no sirve para clientes** (solo entrega al titular de la cuenta; `403 validation_error`: NEXA lo muestra como «El dominio remitente no está verificado»).

## 5. Procedimiento y guion de prueba controlada (cuando el propietario lo autorice; NO ejecutado)
**No se crea un flujo de GitHub** para esto: sería un acceso nuevo a producción/TEST con secretos (CLAUDE.md §5); si el propietario lo quiere, se diseña aparte al estilo de `digifact-test.yml` (entorno protegido, aprobación manual, doble confirmación, secretos solo por entorno).
Requisitos: M-X aplicada en `nexa-fel-test` (autorizada), dominio verificado, clave y remitente configurados, `FEL_CORREO=habilitado`, y 3 buzones **del propietario**: Gmail, Outlook/Hotmail, y uno corporativo.
1. En NEXA, **Configuración → Correo de facturas**: proveedor `NEXA (Resend)`; **Destinatarios de prueba**: agregar los 3 buzones (o `@dominio` propio). Confirmar que **un cuarto correo ajeno es rechazado** con el mensaje de TEST.
2. Con una factura certificada en TEST (con PDF y XML guardados): enviar a cada buzón. Esperado por buzón: asunto `[PRUEBA] Factura …`, rótulo **DOCUMENTO DE PRUEBA — SIN VALIDEZ FISCAL**, emisor, receptor, serie/número, fecha, total en quetzales, **PDF (y XML si se marcó) idénticos** a los descargables de NEXA (comparar SHA-256), reply-to (si se configuró) al responder, no cae en spam, se ve bien en el teléfono.
3. En NEXA: historial con destinatario, fecha, **proveedor Resend** y estado «Aceptado por el proveedor»; con el webhook conectado, pasa a «Entregado» (o «Rebotado» si se prueba una dirección inexistente del dominio propio).
4. Controles: repetir el envío al mismo buzón → «ya se envió», **no** llega otro; **Reenviar** → exige `REENVIAR` y llega el segundo; quitar el buzón de la lista y reintentar con una factura nueva → rechazado; cambiar a proveedor `Digifact` → el envío manual se rechaza.
5. Camino Digifact (otra empresa o tras cambiar el proveedor): certificar con «Enviar factura por correo» a un buzón autorizado → NEXA muestra «solicitado» (nunca «entregado»); comprobar en el buzón y que **no** llegue un segundo correo de NEXA.
6. Criterios de **parada** (apagar poniendo el proveedor en `ninguno` o quitando `FEL_CORREO`): correo a un destinatario no autorizado, adjuntos distintos, rótulo ausente, duplicado inesperado, error de dominio no verificado.
7. Registrar el resultado (sin direcciones completas ni claves) en `docs/CORREO-PRIMERA-PRUEBA-REAL.md`.
