# WhatsApp de facturas (Cloud API de Meta) — estado

Rama: `claude/project-thread-jtr884` (también en `fel-finalizacion-20261129`). **7-dic: publicado en nexa-fel-test con WhatsApp APAGADO** (migración paso 52 aplicada; fases pagina, arranque y validar OK). Producción: nada.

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

## TEST alojado (nexa-fel-test) — cableado listo
- La tabla está CERRADA a la Data API; nexa-api no la toca: todo pasa por `fel_sys_whatsapp_*` delegadas a nexa-sys con el JWT (como la anulación de Digifact). `whatsapp_registrar` lleva el actor del JWT verificado.
- Cadena de migraciones: paso 52 `whatsapp` (reversión estricta; se niega si hay envíos). Probada con `tools/cadena-migraciones.sh todo` y `tools/test-hospedado.sh` (OK).
- Flujo `fel-hospedado.yml`: entrada `whatsapp` (apagado/habilitado) y fase `whatsapp`. Secretos del entorno `fel-test` (los crea Carlos): `FEL_TEST_WHATSAPP_TOKEN`, `FEL_TEST_WHATSAPP_APP_SECRET`, `FEL_TEST_WHATSAPP_TELEFONOS`, `FEL_TEST_WHATSAPP_PIN`. Identificadores (no secretos) en `tools/whatsapp-fel-test.ids`. Token de verificación derivado de la semilla. Variable opcional `FEL_TEST_WHATSAPP_PLANTILLA`. Apagado = sus secretos se retiran.
- Encender: (1) fase `pagina` con la configuración vigente + whatsapp=habilitado; (2) fase `whatsapp` (registra el número con el PIN, suscribe la app, configura el webhook, lista plantillas).
- Webhook para Meta: `https://<ref>.supabase.co/functions/v1/nexa-sys/api/whatsapp/webhook/meta`, token de verificación = `FEL_TEST_WHATSAPP_VERIFICAR`, campo `messages`.
- Configuración vigente de TEST (4-dic): fase `pagina` con digifact=habilitado, digifact_correo=habilitado, digifact_anulacion=test, con_pagina=si. Al redesplegar, repetirla y agregar whatsapp.

## Pendiente (requiere autorización de Carlos)
1. Token permanente de usuario del sistema (Meta Business) guardado SOLO como secreto.
2. Plantilla `factura_emitida` (Utilidad, español, encabezado documento, 5 datos: cliente, emisor, serie, número, total). Sin plantilla: solo funciona dentro de 24 h después de que el cliente escriba al número.
3. Número REAL (Carlos eligió ir directo a la API oficial; nombre visible «Nexa FEL»), token permanente y secretos en GitHub.
4. Costo Guatemala (desde 1-oct-2026): Utilidad USD 0.0113 por mensaje.
