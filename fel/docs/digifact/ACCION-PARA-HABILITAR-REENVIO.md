# Qué falta para habilitar el reenvío de facturas por correo (Digifact)

**Estado (1-dic-2026): Digifact NO tiene una operación de reenvío/envío posterior documentada ni autorizada para NEXA.** Evidencia revisada en el repositorio (`docs/digifact/REENVIO-Y-CORRECCION-DE-CORREO.md`, consulta del 29/11/2026 a la documentación oficial):
- `api.md` lista 9 operaciones (token, certificar, anular, consultar DTE, consultar NIT, obtener documento, nota de crédito total, endoso, consultar endoso): ninguna envía correo.
- Los únicos servicios `SHARED_*` publicados son `SHARED_GETDTEINFO`, `SHARED_GETINFONITcom` y tres reportes diarios; ninguno envía correo. Existe un precedente de servicio no publicado entregado por soporte (`SHARED_GETINFOCUI`), pero no hay indicio de uno de correo.
- El correo SOLO sale hoy al certificar (`Buyer.Contact.EmailList.Email`, comprobado con PDF y XML). Soporte indicó (19/11/2026) que no se puede reenviar por API; el propietario ve la función en el portal web de Digifact TEST, y NEXA **no** usa el portal ni endpoints no documentados.

## Qué hace NEXA hoy (sin esperar a Digifact)
En Facturas emitidas, «Correo» / «Enviar por correo» abre una ventana compacta: destinatario anterior, mantener o cambiar, envío, estado de la solicitud y consentimiento TEST integrado. Mientras el proveedor no declare la capacidad `envioPosterior`, la ventana dice exactamente «Envío posterior pendiente de habilitar con Digifact», **no envía nada, no simula éxito y no recertifica**. Cuando Digifact confirme la operación, solo hay que implementar el adaptador del puerto `PuertoCorreoDigifact` (`proveedores/src/correo_digifact_posterior.ts`) y activarlo con configuración; el resto (permisos, formato, consentimiento TEST, anti-duplicados, límites, auditoría y pantalla) ya está probado con un adaptador simulado.

## Texto para soporte de Digifact (8 preguntas)
> Para nuestro emisor en TEST (y después producción) necesitamos reenviar por correo, sin volver a certificar, el PDF y el XML de un DTE ya certificado.
> 1. ¿Existe un servicio de la API (o `SHARED_*`) que envíe por correo un DTE ya certificado? ¿Cuál es el endpoint, método y parámetros (p. ej. `AUTHNUMBER`, correo destino)?
> 2. ¿Con qué credenciales/permisos se autentica (el mismo token de `get_token`)? ¿Hay que habilitarlo para nuestro usuario?
> 3. ¿Permite indicar un destinatario distinto del que se envió al certificar? ¿Uno o varios, y con qué límite de longitud?
> 4. ¿Adjunta PDF y XML (y cuál plantilla/logotipo usa)?
> 5. ¿Qué responde (código y cuerpo) y cómo sabemos que la solicitud se aceptó? ¿Existe algún estado de entrega o rebote?
> 6. ¿Hay límites (por documento, por minuto, por día) y está disponible en TEST y en producción?
> 7. ¿Tiene costo adicional o requiere contrato?
> 8. ¿Podemos reintentar de forma segura (idempotencia) si no recibimos respuesta?
