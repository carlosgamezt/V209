# Correo de AUTENTICACIÓN (Supabase Auth): evaluación de Brevo y diseño del «código por correo»

Consulta de fuentes: **30-nov-2026** (búsqueda web; las páginas oficiales se citan por URL, pero no todas se pudieron abrir completas). **Solo evaluación y diseño: no se contrató ni se activó nada, no se tocó ningún flujo.**
Alcance: este documento trata el correo de **autenticación** (código de acceso, recuperación, invitación) enviado por Supabase Auth. El correo de **facturación** (PDF/XML de la factura) sigue siendo **exclusivamente de Digifact** y no se ve afectado.
Marcas: ✅ confirmado en una fuente consultada · ⚠️ no confirmado / de terceros / a verificar en el panel o en la página oficial antes de decidir.

## 1. Situación actual (ya medida en `nexa-fel-test`)
- Servicio de correo **integrado** de Supabase: ✅ 2 correos por hora y por proyecto, y solo entrega a direcciones del equipo de la organización (<https://supabase.com/docs/guides/auth/rate-limits>, <https://supabase.com/docs/guides/auth/auth-smtp>, <https://developers.brevo.com/docs/supabase-smtp-integration>). Cualquier persona que no sea del equipo **no recibiría** el código ni la recuperación.
- En el plan Free con el correo integrado, Supabase **rechaza** editar plantillas (HTTP 400, comprobado en `nexa-fel-test`). Con SMTP propio se habilitan las plantillas (⚠️ confirmar en el panel tras configurarlo).

## 2. Brevo como SMTP de autenticación
| Tema | Dato |
|---|---|
| Plan gratuito | ✅ SMTP relay con tope de **300 correos por día** (≈ 9 000 al mes; el mensual es cálculo de terceros ⚠️). El cupo diario se reinicia cada día y no se acumula (<https://www.brevo.com/free-smtp-server>, <https://help.brevo.com/hc/en-us/articles/208580669>). |
| Marca en el correo | ✅ el plan gratuito añade el pie «Sent with Brevo» en los correos que se envían desde sus plantillas/campañas ⚠️ (no está claro si aplica al relay SMTP transaccional: verificar con una prueba). |
| Precio de pago | ⚠️ planes desde ≈ USD 9/mes (las fuentes de terceros discrepan en el volumen incluido: 5 000 o 20 000). Verificar en <https://www.brevo.com/pricing/>. **No se necesita para este uso**: 300/día cubren una operación de pocos administradores. |
| Conexión | ✅ host `smtp-relay.brevo.com`, puerto **587** (STARTTLS) o 465 (SSL/TLS). La credencial es una **clave SMTP** de Brevo (la clave de API **no** sirve para SMTP). |
| Remitente | ✅ Brevo pide que el remitente sea uno **autenticado** en la cuenta; la guía de Supabase usa un dominio verificado (`no-reply@mail.tudominio.com`). ⚠️ SPF/DKIM/DMARC: las fuentes consultadas no fijan el requisito exacto; autenticar el dominio es lo recomendable para que el código no caiga en spam. Sin dominio propio, Brevo permite verificar **una dirección** de remitente, con peor entregabilidad ⚠️. |
| Integración con Supabase | ✅ guía oficial de Brevo para Supabase (<https://developers.brevo.com/docs/supabase-smtp-integration>) y de Supabase (<https://supabase.com/docs/guides/auth/auth-smtp>). |
| Límite de tasa de Auth | ✅ al activar SMTP propio, Supabase impone al inicio un tope bajo (**30 mensajes por hora**) para proteger la reputación del remitente nuevo, ajustable en Authentication → Rate Limits (o `rate_limit_email_sent` en la API de gestión). ⚠️ valor exacto y ajustes por defecto: confirmar en el panel. |
| Cuenta / validación | ⚠️ Brevo puede pedir validar la cuenta (identidad, sitio web, uso previsto) antes de habilitar envíos; no se pudo confirmar el detalle. |

**Riesgos:** reputación de un dominio nuevo (spam), retrasos de entrega que vuelven inútil un código de 5-10 min, correos de un remitente no autenticado que Gmail/Outlook mandan a spam, tope diario compartido por todos los usos de la cuenta (no mezclar con campañas), cambio de condiciones del plan gratuito. **Mitigaciones:** dominio propio autenticado (SPF + DKIM + DMARC `p=none` al inicio), asunto y texto sobrios, vida del código de 10 min, botón «reenviar» con espera, aviso claro de revisar spam, y la alternativa de TOTP siempre disponible.

## 3. Comparación breve
| | Brevo (gratis) | Gmail SMTP + contraseña de aplicación | Amazon SES |
|---|---|---|---|
| Costo | USD 0 hasta 300/día | USD 0 | ✅ ≈ USD 0.10 por 1 000 (modelo a la carta; además existen planes agrupados más caros) <https://aws.amazon.com/ses/pricing/> |
| Entregabilidad | buena con dominio autenticado | aceptable, pero el remitente es una cuenta personal | muy buena con dominio verificado |
| Configuración | cuenta + remitente/dominio + clave SMTP | exige verificación en dos pasos de la cuenta Google y contraseña de aplicación ⚠️ | cuenta AWS, dominio verificado, **salir del «sandbox»** (✅ al inicio: solo destinatarios verificados, 200 por 24 h, 1 por segundo; ⚠️ la revisión para producción puede tardar días) |
| Límite | 300/día | ⚠️ ≈ 500/día en cuentas personales (no confirmado en esta consulta; las condiciones pueden cambiar y no es un uso previsto para aplicaciones) | altos tras salir del sandbox |
| Recomendación | **Primera opción** (simple y gratis) | Solo para pruebas internas | Opción de crecimiento (centavos) |

## 4. Pasos EXACTOS y mínimos para el propietario (solo si decide activarlo)
1. **Brevo:** crear la cuenta gratuita; verificar un **remitente** (preferible un dominio propio con SPF/DKIM que Brevo indica; si no hay dominio, una dirección verificada); en *SMTP & API → SMTP* generar una **clave SMTP** (no la de API). Anotar: usuario SMTP (login de Brevo), la clave SMTP y el remitente verificado.
2. **No pegar nada en el chat.** Cargar en el entorno protegido `fel-test` de GitHub estos secretos: `FEL_TEST_SMTP_HOST` (`smtp-relay.brevo.com`), `FEL_TEST_SMTP_PORT` (`587`), `FEL_TEST_SMTP_USER`, `FEL_TEST_SMTP_PASS`, `FEL_TEST_SMTP_ADMIN_EMAIL` (remitente verificado) y, opcional, `FEL_TEST_SMTP_SENDER_NAME` (por ejemplo «NEXA FEL»).
3. Ejecutar la fase propuesta `smtp` de `fel-hospedado.yml` (ver §5). Equivale a, en la API de gestión (`PATCH /v1/projects/<ref>/config/auth`): `smtp_host`, `smtp_port`, `smtp_user`, `smtp_pass`, `smtp_admin_email`, `smtp_sender_name` y `rate_limit_email_sent` (empezar con 30 y subirlo con prudencia).
4. Probar con **un** correo al propietario (recuperación o código) y revisar bandeja y spam. Solo entonces habilitar las plantillas propias.
Costo: **USD 0** con el plan gratuito; no cambiar de plan.

## 5. Diseño de la automatización (NO implementado)
- Secretos `FEL_TEST_SMTP_*` en `fel-test`; **apagado por defecto**: la fase `smtp` es manual, exige `confirmar=ENSAYAR-EN-NEXA-FEL-TEST` y una entrada `smtp=habilitado`; sin ella los secretos **no se cargan** en el trabajo (misma técnica que Digifact).
- El guion arma el cuerpo JSON en memoria, hace el `PATCH` y verifica con un `GET` comparando solo **nombres y banderas** (host, puerto, usuario enmascarado, `smtp_pass` presente sí/no); nunca imprime valores. El mensaje de error de la API de gestión se muestra saneado (ya existe esa rutina).
- Reversión: `PATCH` con `smtp_host=null` (vuelve al servicio integrado) y `rate_limit_email_sent` al valor previo (se guarda en el registro de la fase).
- Preflight: comprobar que, si `smtp=habilitado`, estén los cinco secretos y que el puerto sea 587 o 465.

## 6. Diseño del flujo «código por correo» (NO implementado)
**Objetivo:** un segundo paso, **adicional** y **distinto de `aal2`**, para (a) iniciar sesión desde un **dispositivo nuevo** y (b) **operaciones sensibles de administración**. Es un mecanismo del **servicio de autenticación común** (BFF + base), no de cada módulo.

1. **Envío:** `POST /auth/v1/otp` con `{email, create_user:false}` (equivale a `signInWithOtp`). Con `create_user:false` no se crean cuentas nuevas por esta vía. ✅ <https://supabase.com/docs/guides/auth/auth-email-passwordless>.
2. **Plantilla:** la plantilla de «Magic Link» debe usar `{{ .Token }}` (no `{{ .ConfirmationURL }}`) para que el correo lleve un **código** y no un enlace ✅ (el contenido lo decide la plantilla). Longitud: ⚠️ proyectos recientes pueden traer 8 dígitos por omisión; el ajuste de longitud (6 a 10) y la vida del código se fijan en Authentication → Email (la vida >1 día no se recomienda ✅). Objetivo: **6 dígitos y 10 minutos**, a confirmar en el panel. **Requiere SMTP propio** (el servicio integrado ni llega a terceros ni permite plantilla propia).
3. **Verificación:** `POST /auth/v1/verify` con `{type:"email", email, token}` (equivale a `verifyOtp`) ✅; devuelve una sesión **nueva**.
4. **Qué queda en el JWT:** ✅ `amr` es una lista de objetos `{method, timestamp}`; el esquema de Supabase conoce los métodos `password`, `otp`, `totp`, entre otros (<https://supabase.com/docs/guides/auth/jwt-fields>, ⚠️ lista completa no verificada). La sesión creada por el código de correo queda con `aal1` y método `otp`. **No es `aal2`**: Supabase sube a `aal2` solo tras verificar un **factor MFA** (TOTP o teléfono). Por eso este mecanismo se llama «**verificación reforzada**», nunca `aal2`, y **no sustituye** al TOTP del administrador maestro.
5. **Cómo lo usa la base (sin debilitar RLS):** una función `fel__reforzada(p_minutos)` que sea verdadera si `aal2` real **o** si el JWT trae `amr` con método `otp` y marca de tiempo dentro de la ventana (p. ej. 10 min) **y** la sesión sigue viva (`fel__sesion_viva()`), de modo que revocar la sesión la invalida al instante. Las operaciones que hoy exigen `fel__exigir_aal2()` se clasifican en: *fiscal de emisor* (solo sesión viva), *administración* (reforzada o `aal2`) y *plataforma/credenciales* (siempre `aal2` real).
6. **Dispositivo nuevo:** tabla propia con la **huella** (hash) de un identificador aleatorio de dispositivo, por persona, con RLS y expiración; el identificador viaja en una cookie `HttpOnly` y **no sustituye** la autenticación: solo evita pedir el código en cada ingreso desde un dispositivo ya verificado. Ante un dispositivo desconocido el BFF exige el código de correo antes de entregar la sesión; la administración puede **listar y revocar** dispositivos y sesiones.
7. **Límites y anti-enumeración:** respuesta genérica exista o no la cuenta (el BFF ya lo hace en recuperación); límite por correo y por IP en el BFF (ya existen `limites.recuperarCorreo` y `recuperarIp`; se añaden equivalentes para el código) y los propios de Supabase (⚠️ tasas de OTP y de verificación por IP: confirmar en <https://supabase.com/docs/guides/auth/rate-limits>); intentos fallidos limitados y bloqueo temporal; el código no se registra en la auditoría.
8. **Integración con el BFF existente:** `src/auth_supabase.ts` gana en `crearClienteGoTrue` dos llamadas (`enviarCodigo`, `verificarCodigo`); `src/auth_cuentas.ts` gana rutas `POST /api/auth/codigo/enviar` y `/codigo/verificar` con la misma estructura de `restablecer` (límites, auditoría con eventos ya permitidos o una migración mínima que añada el evento, mensajes genéricos).
9. **Sin duplicar autenticación por módulo:** CORE, HOTEL, POS, COLEGIOS y OPERACIONES comparten **un solo** contrato: identidad (JWT de Supabase Auth), nivel (`aal`) y la señal de verificación reforzada (`amr` + marca de tiempo) que la base ya sabe leer. Cada módulo solo declara qué operaciones requieren *reforzada* o *aal2*; no implementa códigos ni dispositivos propios. Las sesiones de CORE seguirán siendo `aal1` hasta que CORE entregue `aal`/`amr`.

## 7. Costos (USD) y decisiones
- Brevo gratis: **0**. Supabase Free: **0** (SMTP propio no cuesta en Supabase; solo se ajustan los límites). SES (si se prefiere): ≈ 0.10 por 1 000 correos. Nada de esto está contratado.
- Decisiones del propietario: (1) ¿Brevo como SMTP de autenticación, con **dominio propio** (recomendado) o una sola dirección verificada? (2) ¿Quién crea la cuenta y la clave SMTP? (3) ¿Vida del código de 10 min y 6 dígitos? (4) ¿Mensajes de aviso al correo cuando se registre un dispositivo nuevo? (5) ¿Qué operaciones de administración exigen *reforzada* y cuáles `aal2` real?

## Fuentes (consultadas 30-nov-2026)
- Supabase: <https://supabase.com/docs/guides/auth/rate-limits> · <https://supabase.com/docs/guides/auth/auth-smtp> · <https://supabase.com/docs/guides/auth/auth-email-passwordless> · <https://supabase.com/docs/guides/auth/jwt-fields>
- Brevo: <https://www.brevo.com/free-smtp-server> · <https://help.brevo.com/hc/en-us/articles/208580669> · <https://developers.brevo.com/docs/supabase-smtp-integration> · <https://www.brevo.com/pricing/>
- Amazon SES: <https://aws.amazon.com/ses/pricing/>
