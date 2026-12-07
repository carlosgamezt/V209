# WhatsApp de facturas (Cloud API de Meta) — estado

Rama: `claude/project-thread-jtr884`. **Apagado por defecto. Nada publicado.**

## Qué hace
- Envía el **PDF certificado** (íntegro, mismo hash) al WhatsApp del cliente desde el número de la empresa.
- Dos formas: casilla «Enviar factura por WhatsApp» al certificar (sale en segundo plano DESPUÉS de certificar; nunca demora ni bloquea la certificación) y tarjeta «WhatsApp» en la factura certificada (enviar / reenviar, pasos Enviado → Entregado → Leído, historial).
- Estados por webhook de Meta (firmado `X-Hub-Signature-256`); la pantalla no sondea (solo «Actualizar»).
- Sin duplicados: fila en `envios_whatsapp` ANTES de llamar a Meta, clave de idempotencia, índice único por (documento, teléfono), reenvío explícito con tope de 5/día y tope diario por empresa (`FEL_WHATSAPP_TOPE_DIARIO`, 50).
- Teléfono enmascarado en auditoría; el token nunca se registra ni se devuelve.

## Archivos
- Migración (propuesta): `docs/migracion-whatsapp/20261207000100_fel_whatsapp_envios.sql` + `reversion-whatsapp.sql`.
- Servidor: `demo-facturacion/src/whatsapp/{proveedor,servicio,entorno,webhook_meta}.ts`, `src/api_whatsapp.ts`; enganches en `api.ts`, `api_practico.ts`, `api_digifact.ts` (`alCertificar`), `sistema.ts`, `nube/funcion.ts`, `nube/sistema.ts`, `servidor.ts`, `bd_memoria.ts` (demo local con `FEL_WHATSAPP`).
- Pantalla: `web/js/whatsapp.js`, `factura.js`, `proceso.js`, `api.js`, `css/demo.css`.
- Pruebas: `tests/whatsapp_test.ts` (7). Con correo y cierre R3: 24 pasan.

## Variables
`FEL_WHATSAPP` (habilitado|simulado), `FEL_WHATSAPP_TOKEN` (secreto), `FEL_WHATSAPP_NUMERO_ID`, `FEL_WHATSAPP_AMBIENTE` (PRUEBAS por omisión), `FEL_WHATSAPP_TELEFONOS` (obligatoria en PRUEBAS), `FEL_WHATSAPP_PLANTILLA`, `FEL_WHATSAPP_IDIOMA` (es), `FEL_WHATSAPP_TOPE_DIARIO`, `FEL_WHATSAPP_AUTOMATICO`. Webhook en nexa-sys: `FEL_WHATSAPP_APP_SECRET`, `FEL_WHATSAPP_VERIFICAR`.

Demo local: `FEL_WHATSAPP=simulado FEL_WHATSAPP_AUTOMATICO=habilitado FEL_WHATSAPP_TELEFONOS=<8 dígitos> deno task demo`.

## Pendiente (requiere autorización de Carlos)
1. Token permanente de usuario del sistema (Meta Business) guardado SOLO como secreto.
2. Plantilla `factura_emitida` (Utilidad, español, encabezado documento, 5 datos: cliente, emisor, serie, número, total). Sin plantilla: solo funciona dentro de 24 h después de que el cliente escriba al número.
3. TEST alojado: igual que el correo, falta el cableado `fel_ses_*` / permisos de `nexa_app` sobre `envios_whatsapp`, aplicar la migración en nexa-fel-test, secretos y despliegue.
4. Costo Guatemala (desde 1-oct-2026): Utilidad USD 0.0113 por mensaje.
