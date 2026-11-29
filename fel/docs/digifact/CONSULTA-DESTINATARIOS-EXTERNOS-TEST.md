# Consulta a Digifact · destinatarios externos de correo en TEST, volumen y condiciones

Estado: **borrador listo para copiar y enviar al soporte de Digifact. No se ha enviado nada.** Redactado el 29/11/2026 para el caso de NEXA FEL (integrador con varios NIT emisores; emisor de pruebas TEST GENS, NIT 5888492). Complementa `REENVIO-Y-CORRECCION-DE-CORREO.md` (preguntas sobre el servicio de envío posterior) y `borrador-consulta-plantilla-correo.md` (plantilla y logotipo).

## 1. Por qué se pregunta
NEXA FEL solicita a Digifact el correo de la factura al certificar (`Buyer.Contact.EmailList`). En el ambiente de PRUEBAS, quien factura declara al emitir que el titular del destinatario aceptó recibir un documento de PRUEBA (consentimiento declarado, 30 días), con topes de 3 envíos por día por destinatario y 20 por empresa. Antes de abrir pruebas con **varios destinatarios externos** (clientes reales de los pilotos, direcciones de otras organizaciones) necesitamos saber qué permite y qué espera Digifact, para no perjudicar la reputación del remitente de Digifact ni la de NEXA.

## 2. Texto para soporte de Digifact (listo para copiar)
> Asunto: Correo de DTE en TEST hacia destinatarios externos: condiciones, límites y comportamiento
>
> Somos NEXA FEL, integrador de Digifact Guatemala. En TEST (emisor TEST GENS, NIT 5888492) solicitamos el correo con el DTE en el campo `Buyer.Contact.EmailList.Email` del NUC. Queremos probar con direcciones de **personas y organizaciones distintas del integrador** y necesitamos confirmar por escrito:
>
> **A. Destinatarios externos en TEST**
> 1. En el ambiente de PRUEBAS, ¿el correo del DTE se envía a **cualquier dirección** indicada en `Buyer.Contact`, o solo a direcciones del emisor/integrador o a una lista autorizada? Si hay restricción, ¿cómo se autoriza un destinatario (por NIT emisor, por usuario, por dominio) y quién lo hace?
> 2. ¿Qué respuesta devuelve el servicio si el destinatario no está permitido (error en la certificación, certificación sin correo, rebote posterior)?
> 3. ¿Los correos de TEST llevan un rótulo o aviso de «prueba / sin valor fiscal» generado por Digifact? ¿Podemos agregar el nuestro (sin alterar el DTE)?
>
> **B. Volumen y límites**
> 4. ¿Hay un máximo de correos en TEST por documento, por minuto, por día, por NIT emisor o por cuenta de integrador? ¿Qué sucede al excederlo (se descarta, se encola, se bloquea la cuenta)?
> 5. Nuestro plan interno es **3 correos por día por destinatario y 20 por día por empresa** en TEST. ¿Es razonable o recomiendan otro tope?
>
> **C. Remitente y reputación**
> 6. Vemos que el remitente es `eface@digifact.com.gt`. ¿Es el mismo remitente en TEST y en producción? ¿Digifact autentica ese dominio (SPF, DKIM, DMARC)? ¿Qué reputación/lista de supresión aplica y quién la administra?
> 7. ¿Se puede personalizar el remitente visible (nombre del emisor, dirección de respuesta `Reply-To`) por NIT emisor? ¿Con qué condiciones?
> 8. Si un correo de TEST se marca como spam o rebota, ¿afecta la entregabilidad de otros emisores o del ambiente de producción?
>
> **D. Consentimiento y avisos**
> 9. ¿Digifact exige o recomienda que el integrador tenga el consentimiento del titular del correo antes de solicitar el envío (en TEST y en producción)? ¿Debe constar en algún registro? ¿Debe el correo incluir un enlace o aviso de baja (opt-out)?
> 10. Si un destinatario pide dejar de recibir correos, ¿Digifact mantiene una lista de bajas o debemos evitar solicitar el envío desde nuestro lado? ¿Hay un mecanismo para registrar la baja en Digifact?
>
> **E. Bloqueos, rebotes y entrega**
> 11. ¿Hay dominios bloqueados o filtrados (por ejemplo dominios gratuitos, temporales o de países concretos) en TEST o producción?
> 12. ¿Cómo informa Digifact un rebote (inexistente, buzón lleno, rechazado)? ¿Por reporte, consulta, webhook, correo al emisor o no informa? ¿A qué dirección llega el aviso de rebote?
> 13. ¿Hay reintentos automáticos de entrega? ¿Durante cuánto tiempo?
>
> **F. Plantilla y logotipo en TEST**
> 14. En TEST el correo mostró el logotipo de otro emisor (AGRIPACK). ¿La plantilla/logotipo de TEST es fija para todo el ambiente? ¿Cómo se configura por NIT emisor y existe equivalente en producción?
>
> **G. Diferencias TEST y producción**
> 15. Resuman las diferencias de comportamiento del correo entre TEST y producción: remitente, plantilla, límites, destinatarios permitidos, rebotes, tiempos, costo (incluido o por correo), contrato o habilitación adicional.
> 16. ¿Qué documento oficial (versión y fecha) describe estas condiciones? Si no existe, pedimos confirmación por escrito.
>
> Les agradeceremos respuesta por escrito. Gracias.
> NEXA FEL

## 3. Qué hace NEXA mientras no haya respuesta (mitigaciones ya implementadas)
| Riesgo | Mitigación en NEXA (solo TEST) | Dónde |
|---|---|---|
| Enviar a alguien que no lo espera | **Consentimiento declarado**: quien certifica confirma, en la pantalla y por destinatario, que el titular aceptó recibir un documento de PRUEBA; vigencia de 30 días; 409 `consentimiento_requerido` si falta | `src/correo/destinatarios.ts`, M-X2, `web/js/consentimiento.js` |
| Volumen / reputación del remitente | **Topes por día** (3 por destinatario, 20 por empresa; día de Guatemala; sobre solicitudes aceptadas), reserva atómica (concurrencia), 429 con mensaje claro y auditoría; se conservan los límites por minuto y persona | `fel_sys_correo_test_reservar` |
| Destinatario que pide no recibir más | **Baja** (Configuración → Quitar, con motivo opcional): bloqueada en TEST aunque haya consentimiento o su `@dominio` esté autorizado; solo se reactiva con una confirmación explícita nueva | `fel_op_correo_destinatario_baja` |
| Confusión con un documento real | **Rótulo de prueba** en la confirmación («DOCUMENTO de PRUEBA de Digifact, sin valor fiscal») y en la interfaz (banner «SIMULADO / TEST · sin valor fiscal»); el correo lo compone Digifact con su plantilla (no se promete que lleve nuestro rótulo: es la pregunta 3) | UI y `digifact/borrador-consulta-plantilla-correo.md` |
| Datos personales | La dirección completa no aparece en respuestas de error, auditoría ni contadores (máscara `u***@dominio` y huella SHA-256); en M-X2 se guarda en claro solo en la tabla de consentimientos (visible únicamente a quien administra la lista de su empresa, con RLS por empresa) | M-X / M-X2 |
| Duplicados | Una sola solicitud por documento + destinatario; reenvío solo con `REENVIAR`; un fallo nunca recertifica | `src/api_digifact.ts` |
| Producción | Sin consentimiento, sin contadores, sin confirmación: la regla acepta por formato solamente (decisión oficial: cualquier correo válido) | `ReglaDestinatarios` |

## 4. Qué decidiremos con la respuesta
- Si Digifact **permite externos en TEST sin restricciones**: se mantienen los topes y el consentimiento declarado como política NEXA de TEST.
- Si Digifact **restringe** destinatarios (lista, dominio): se documenta la autorización en el procedimiento del piloto; la pantalla seguirá pidiendo el consentimiento pero se advertirá que Digifact puede no entregar.
- Si Digifact **exige** consentimiento o aviso de baja: se agrega el texto/enlace que indique (el campo `texto_version` del consentimiento permite versionarlo sin migrar).
- Si Digifact fija **otro volumen**: se ajustan `FEL_CORREO_TEST_TOPE_DESTINATARIO_DIA` y `FEL_CORREO_TEST_TOPE_EMPRESA_DIA` (sin redespliegue de código).
- Hasta tener la respuesta, el piloto con externos se limita a destinatarios cuyo titular haya aceptado y a los topes actuales.
