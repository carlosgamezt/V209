# Correo de facturas · dónde se va el tiempo y consentimiento en el formulario (TEST)

Alcance: solo el correo de la factura enviado por **Digifact** al certificar (Resend sigue apagado). Todo lo de abajo se verificó en **local/simulado**; las cifras reales de `nexa-fel-test` las mide la corrida hospedada (ver «Cómo medirlo»).

## 1. Etapas y a quién pertenece cada una
| Etapa de «Certificar con correo» | Dónde corre | Quién | Cómo se mide hoy |
|---|---|---|---|
| Enviar la petición (red del teléfono → Cloudflare Pages → intermediario → `nexa-api`) | red + Cloudflare + arranque en frío de la función | Cloudflare / Supabase (Edge) | tiempo total del navegador − `fn` |
| Habilitación y validación del destinatario (`contexto` + `estado`) | `nexa-api` → `nexa-sys` → PostgreSQL | NEXA + Supabase | `correo_validar` (Server-Timing) |
| Reserva de los topes del día (TEST) | idem | NEXA + Supabase | `correo_reservar` |
| Preparar el documento (NUC) | `nexa-api` (+ base) | NEXA | `preparar` |
| Autenticación con Digifact (token) | `nexa-api` → Digifact | Digifact (y red) | `dfx_token` |
| Certificación (la llamada que además PIDE el correo) | `nexa-api` → Digifact | Digifact | `dfx_envio`, `dfx_total`, `prevuelo` |
| Guardar el resultado y recuperar XML/PDF (vienen en la misma respuesta de la certificación) | `nexa-api` (+ base) | NEXA + Supabase | `certificar_svc` − `dfx_total` |
| Cierre de la reserva y lectura del documento | `nexa-api` → base | NEXA + Supabase | `correo_cerrar` (en paralelo con la lectura) |
| **Entrega del correo al buzón** | Digifact → servidores de correo del destinatario | Digifact + proveedor del buzón | **NO es medible desde NEXA** |

Cada petición devuelve la cabecera `Server-Timing` (solo números). Si se pidió correo, queda además la auditoría `correo.tiempos` con `prevuelo_ms`, `digifact_ms`, `estado` y `entrega: "sin_confirmacion"`, **sin ninguna dirección**.

## 2. Qué es del correo y qué no
- Digifact solo confirma que la **solicitud** de envío fue aceptada en la misma respuesta de la certificación. La entrega al buzón ocurre después, en sus servidores y en los del destinatario, y **ningún dato vuelve a NEXA**. Por eso la pantalla dice «Solicitado a Digifact» y nunca «Entregado».
- La interfaz muestra el resultado fiscal en cuanto Digifact confirma: no espera nada del correo. Tras la respuesta ya no hay pasos posteriores secuenciales (el cierre de la reserva y la lectura del documento van a la vez).
- Una espera larga **antes** de Digifact (validación, reserva, preparación) es de NEXA/Supabase; una espera larga **dentro** de `dfx_*` es de Digifact; un correo que tarda **después** de ver «Certificada» es de Digifact o del buzón.

## 3. Lo que se cambió para ganar tiempo (sin tocar controles)
- **El contexto de la empresa se lee una vez por petición** (antes: tres lecturas seguidas: habilitación, validación y reserva). En el modo hospedado cada lectura `fel_sys_*` es un viaje a `nexa-sys`, así que esto ahorra viajes completos. Además hay una caché corta (10 s en modo hospedado, apagada en local; `FEL_CORREO_CACHE_CONTEXTO_MS`) que se olvida al guardar la configuración de correo. Los fallos nunca se guardan.
- **Reserva y preparación a la vez** en «certificar-todo»: la preparación no envía nada a Digifact; Digifact solo se llama con la reserva concedida y, si la reserva se rechaza, la operación queda «preparada» como tras cualquier reintento.
- **Cierre de la reserva y lectura del documento a la vez** (antes seguidos).
- **Estado del correo de una factura certificada** (`GET …/digifact/correo`): sus cinco lecturas a la base iban una tras otra; ahora van a la vez.
- **El estado del destinatario se consulta al escribir el correo** (con espera de 400 ms y caché de la sesión), no durante la certificación.
- **El panel de Digifact** pide el estado y el documento a la vez.

## 4. Consentimiento en el formulario (solo TEST; producción intacta)
- Al escribir el destinatario, el formulario consulta **una vez** `POST /api/correo/destinatarios-prueba/estado` (solo lectura; la dirección viaja en el cuerpo, nunca en la URL; 90 consultas por minuto y persona; solo quien puede certificar; sin datos de otras empresas).
  - **Vigente** → se reutiliza sin ventanas ni más consultas (la respuesta incluye el vencimiento).
  - **Nuevo, vencido o dado de baja** → la confirmación aparece en el propio formulario, junto al campo. «Certificar» queda bloqueado con una explicación corta («Confirma abajo al destinatario para poder certificar (vale 30 días)») y **no se guarda ni se envía nada** hasta confirmar. Confirmar no certifica por sí solo: después se pulsa «Certificar».
  - **Producción** → no se consulta nada, no existe el texto ni la caja (se comprueba que no hay llamadas a las tablas de consentimiento).
- El servidor sigue siendo la autoridad: ante cualquier carrera responde `409 consentimiento_requerido` y la pantalla muestra la caja y continúa tras confirmar (defensa en profundidad). Se conservan la vigencia de 30 días, los topes de 3 por destinatario y 20 por empresa al día, las bajas, la auditoría con direcciones enmascaradas y el aislamiento por empresa.
- El mismo control se usa en el panel de Digifact de una factura ya guardada y en el envío posterior.

## 5. Cómo medirlo (para el propietario)
1. **NEXA y Digifact por separado (real, en `nexa-fel-test`)**: en el navegador, F12 → Network → la petición `certificar-todo` → *Timing* → `Server-Timing`: `fn` (todo dentro de la función), `db` (consultas), `correo_validar`, `correo_reservar`, `preparar`, `dfx_token`, `dfx_envio`, `dfx_total`, `correo_cerrar`. Lo que reste del tiempo total del navegador es red, Cloudflare y arranque en frío. La consola del navegador también imprime «Certificación (ms)».
2. **Entrega al buzón**: apunta la hora que muestra NEXA al certificar (tarjeta del documento) y la hora de recepción del correo (cabecera «Date» o la hora de la bandeja). La diferencia es de Digifact y del buzón; NEXA no puede verla ni acelerarla.
3. Si el retraso fuera casi todo `dfx_envio`, la consulta correcta es a Digifact (ya incluida en `CONSULTA-DESTINATARIOS-EXTERNOS-TEST.md`).
