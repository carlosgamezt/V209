# Correo de facturas · logotipo por empresa, personalización, envío de punta a punta y gestión de destinatarios

Estado: **implementado y probado en local/simulado (29-nov-2026). Nada aplicado en ningún proyecto real, sin envíos reales, sin Resend activo, sin commit.** Complementa `CORREO-DESTINATARIOS-TEST-Y-PRODUCCION.md` (regla TEST/producción, proveedor por empresa) y `CORREO-PROVEEDORES-EVALUACION.md`. Lo que **no** se pudo verificar sin hospedaje está en la sección 11.

## 1. Qué se entrega
| Pendiente que dejó el trabajo previo | Estado |
|---|---|
| Logotipo por empresa (almacén, administración, lectura, pantalla) | **Hecho** (M-Z + `src/logotipo.ts` + `src/api_logotipo.ts` + `web/js/logotipo.js`) |
| Logotipo en el correo | **Hecho**: imagen en línea (CID) leída de la base una vez por hash |
| `fel_sys_doc_correo` sin certificador → «Certificado por Digifact» | **Hecho** (M-V1 ampliada; el rótulo dice «(simulación)» si la certificación fue simulada) |
| Webhook de Resend sin ruta pública | **Hecho**: ruta `POST /api/correo/webhook/resend` en **`nexa-sys`** (firma Svix), no en la función de usuarios |
| `fel_sys_correo_contexto` / `fel_sys_correo_dest_permite` fuera de la lista de nexa-sys | **Ya estaban** en `SYS_CON_SESION` y por tanto en `FN_DELEGABLES` (se derivan de ella); ahora hay una prueba que lo exige, junto con `logotipo_meta` y `logotipo_contenido` |
| Gestión de destinatarios TEST (importar varios, historial, mensajes, permisos) | **Hecho** (M-X ampliada, API y pantalla) |
| Migraciones y script local en orden | **Hecho**: `tools/test-correo-m-x-m-z.sh` |

## 2. Logotipo de la empresa
### 2.1 Almacenamiento (M-Z, `docs/multiempresa/propuesta/M-Z_logotipo_empresa.sql`)
- **Una fila por empresa** (`empresa_logotipo`, clave = `empresa_id`) con el binario (`bytea`), su **SHA-256**, la **versión**, tipo, dimensiones, tamaño y quién/cuándo. No hay historial de binarios ni copias: reemplazar sobrescribe y sube la versión; el rastro (quién subió, reemplazó o quitó, con huella corta de 16 caracteres) queda en la **auditoría, nunca el contenido**. Los artefactos fiscales siguen en `artefactos_documento` (no existe «almacén de archivos» más allá de la base: ver sección 11.5).
- **RLS por empresa**: `select` solo de metadatos (sin `contenido` ni quién lo subió) y solo con `empresa.ver` de **esa** empresa; nadie escribe por tabla (sin `insert/update/delete` para `authenticated`). Guardia de tabla: el contenido solo cambia subiendo la versión de uno en uno.
- **Permiso nuevo `empresa.logotipo`** → propietario y administrador. Leer el logotipo exige `empresa.ver` (todos los roles).
- Funciones `SECURITY DEFINER` con `search_path` vacío: `fel_op_logotipo_{meta,leer,guardar,quitar}` (persona; el permiso se verifica **dentro**) y `fel_sys_logotipo_{meta,contenido}` (sistema, solo `nexa_sys`; M-I, M-K y M-N generan `fel_ses_*`, `fel_ses_sys_*` y `api.logotipo_*`; **subir y quitar exigen aal2**).
- **Defensa en profundidad en la base** (`fel_logotipo_valido`, usada en la restricción de la tabla y en la función): tipo permitido (png/jpeg/webp), firma binaria, tamaño ≤ 256 KB, 32–2000 px, dimensiones de PNG = las del IHDR, hash coincidente y **ausencia de marcado activo** (`<script`, `<svg`, `<html`, `<iframe`, `<object`, `<embed`, `<?xml`, `<!doctype`, `javascript:`), aunque el que llame sea un servidor comprometido.
- Reversión `reversion-M-Z.sql` (se **niega** si hay un logotipo guardado), prueba `prueba-logotipo.sql`.

### 2.2 Validación y limpieza en el servidor (`src/logotipo.ts`)
Nada de lo que sube una persona se acepta por su extensión ni por el `Content-Type`:
- **SVG rechazado** (XSS) en todas sus formas: declarado como SVG/XML/HTML, con BOM, con espacios, con prólogo XML, declarado como PNG, etc. (`415 svg_no_permitido`).
- **Firma binaria** (magic bytes) que debe **coincidir exactamente** con el tipo declarado (`image/png|jpeg|webp`); GIF, PDF, ejecutables y texto → `415`.
- **Estructura completa**: PNG (bloques con **CRC**, orden, paleta, y el **IDAT se descomprime** y debe medir exactamente lo que dicen las dimensiones: un «PNG» con carga oculta o una bomba de descompresión se rechaza; sin PNG entrelazado), JPEG (marcadores, termina en EOI; sin CMYK ni compresión aritmética), WebP (RIFF coherente; sin WebP animado).
- **Limpieza**: la imagen se **reconstruye solo con lo necesario**; se descartan EXIF/GPS, XMP, ICC, comentarios, texto PNG (`tEXt/iTXt/zTXt`), miniaturas y **todo dato añadido tras el final** (políglotas). Lo que se guarda es lo reconstruido; la pantalla informa qué se quitó. Limpiar algo ya limpio no cambia nada (mismo hash).
- **Tamaño ≤ 256 KB** (se comprueba antes de analizar, y por tramos si el cuerpo no trae `Content-Length`), **32–2000 px por lado** (se comprueba al leer el encabezado, **antes** de descomprimir) y relación ≤ 8:1.

### 2.3 API (`src/api_logotipo.ts`; empresa y persona siempre de la sesión)
| Ruta | Qué hace |
|---|---|
| `GET /api/empresa/logotipo/estado` | metadatos (existe, hash, versión, tamaño, `puede_administrar`) — `empresa.ver` |
| `GET /api/empresa/logotipo` | la imagen con **ETag = SHA-256**; con `If-None-Match` vigente responde **304 sin leer el binario de la base** (solo los metadatos). `Cache-Control: private, max-age=0, must-revalidate`; con `?v=<hash vigente>` pasa a `private, max-age=31536000, immutable` (la dirección con el hash no cambia de contenido). `X-Content-Type-Options: nosniff`, CSP `default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, tipo exacto validado. |
| `POST /api/empresa/logotipo` | subir/reemplazar (cuerpo en **bruto**, no JSON/base64: el intermediario de la nube limita el cuerpo a 300 KB). Permiso `empresa.logotipo`, cabecera `x-demo: 1` (anti-CSRF), **límite de 6 cambios/min por persona** (por instancia de la función, como los demás límites de la API; 429 con `retry-after`; cuenta también los intentos inválidos). Sin permiso se responde 403 **antes de leer el cuerpo**. |
| `POST /api/empresa/logotipo/quitar` / `DELETE /api/empresa/logotipo` | quitar (el intermediario solo deja pasar GET y POST) |
- **Intermediario de Cloudflare** (`nube/proxy.ts`, edición puntual): fuerza `Cache-Control: no-store` a todo; ahora conserva el de la función **solo** para `GET /api/empresa/logotipo` con 200/304 y uno de los dos valores exactos de arriba (`private`, nunca compartible). Cualquier otro valor, ruta o método sigue en `no-store` (probado).
- Memoria en la función (por hash, 8 imágenes): una instancia nueva empieza vacía; es optimización, no dato.

### 2.4 Pantalla (Configuración → Empresa → «Logotipo de la empresa»; PC y móvil)
Vista previa del archivo elegido **antes de guardar** (URL `data:`: la CSP de la aplicación no admite `blob:` y no se aflojó), tamaño, «Guardar / Cancelar», «Reemplazar», «Quitar» con confirmación, mensajes en español (SVG, demasiado grande, tipo, y los del servidor), aviso de lo que se quitó de la imagen y solo lectura (sin botones ni selector de archivo) para quien no administra. Botones táctiles ≥ 44 px, sin desborde a 390 px.

### 2.5 Dónde se usa (y dónde no)
- **Vista previa del documento (hoja carta)**: ya existía un **espacio de marca** (el recuadro «N» de 48 px). Si la empresa tiene logotipo se muestra ahí (decorativo: el nombre de la empresa va al lado); si no, la «N» de siempre. Sin rediseño.
- **Ticket de 80 mm y PDF de demostración**: **no hay espacio de marca** en el diseño aprobado y el escritor de PDF es mínimo (solo texto); incrustar una imagen exigiría rediseñar o añadir un decodificador de imágenes. **No se hizo** (decisión consciente, pendiente de que el propietario lo pida). El PDF/XML certificados jamás se tocan.
- **Correo de NEXA (Resend)**: sí (sección 3). **Correo de Digifact**: usa su propia plantilla (el logotipo lo decide su portal; consulta pendiente, `docs/digifact/borrador-consulta-plantilla-correo.md`); NEXA no puede cambiarlo.

## 3. Personalización del correo (`src/correo/plantilla.ts`, `servicio.ts`)
- **Nombre comercial** (o razón social) como encabezado (`<h1>`), **logotipo** (`<img src="cid:logo-<hash16>" width height alt="Logotipo de …">`, tamaño acotado a 200×56 conservando proporción), **datos de la factura**, identidad **NEXA FEL**, **rótulo «DOCUMENTO DE PRUEBA — SIN VALIDEZ FISCAL» y `[PRUEBA]` en TEST** (nada en producción), **«Certificado por Digifact»** cuando `fel_sys_doc_correo` informa el certificador (proveedor y ambiente de la operación confirmada; «Digifact (simulación)» si fue simulada; nada para otros proveedores o sin dato) y **dirección de respuesta por empresa** (`Reply-To`; con ella el pie invita a responder, sin ella dice «no respondas»).
- **Logotipo sin URL externa**: se envía como **imagen en línea (CID)** adjunta al mensaje, leída de la base; el HTML nunca lleva `http(s)://`, `data:` ni `url()`. El CID se valida (`[A-Za-z0-9_.-]{1,60}`; si no cumple, se ignora). Se descartó la «URL interna firmada»: un cliente de correo no puede autenticarse y una URL pública firmada habría abierto un acceso nuevo.
- **Sin descargas redundantes**: cada envío pregunta solo los **metadatos** (`fel_sys_logotipo_meta`, decenas de bytes); el binario se baja **solo si ese hash no está en memoria** (`fel_sys_logotipo_contenido`, solo si el hash es el vigente). Un fallo al leer el logotipo **no impide** enviar la factura (sale sin imagen).
- **Escape y cabeceras**: todo dato variable se escapa; el asunto y los campos de una línea se limpian de saltos, controles y marcas bidireccionales; `cabecerasSeguras` (en ambos proveedores) **rechaza** un mensaje con saltos o controles en `de/para/asunto/nombres de archivo/CID` o con más de un destinatario (`rechazado: cabecera_invalida`, sin llamar a la red).
- **Texto plano** completo (todos los datos, sin marcado). **Accesibilidad**: `lang="es"`, `<title>`, un solo `<h1>`, tablas de maquetación `role="presentation"`, `alt` en toda imagen, texto ≥ 13 px, contraste AA comprobado por cálculo (4,5:1 en texto normal; ≥ 3:1 en el total, texto grande).

## 4. Envío y reenvío de punta a punta (proveedores simulados)
`tests/correo_integral_test.ts` usa una **«API de Resend» simulada** (fetch falso con idempotencia por clave, mensajes, pérdida de respuesta y fallos) detrás del proveedor real `ResendCorreo`, el servicio real y la base real en memoria. Resultados en la sección 8. Lo comprobado:
- **Matriz de destinatarios** (Gmail `persona.uno@gmail.com`, Outlook `persona_dos@outlook.com`, Yahoo `persona-tres@yahoo.com`, dominio empresarial `…@mi-empresa-ejemplo.com.gt`, subdirección `persona+facturas@gmail.com`): en **TEST** salen solo si están en la lista de la empresa (o el `@dominio`, que no cubre subdominios); los demás → 403 sin llamar al proveedor; **PRODUCCIÓN simulada**: salen todos y otros correos válidos sin lista y sin rótulo; los formatos inválidos (CRLF, varios destinatarios, IDN) se rechazan en ambos.
- **Automático por empresa** (solo con proveedor NEXA y el interruptor de **esa** empresa; Digifact/ninguno no; otra empresa no se afecta), **manual** desde el detalle, **historial**, **reenvío con confirmación** (permiso + `REENVIAR` + envío previo aceptado), **corrección del destinatario sin tocar el documento fiscal** (documento, operaciones, artefactos, cliente y eventos idénticos fila por fila).
- **Adjuntos del almacén sin re-descargas**: los artefactos (solo inserción) se guardan en memoria por (empresa, operación, tipo) con su hash; cinco destinatarios del mismo documento = **una** lectura de artefactos (el XML también queda en memoria); invalidación explícita (`invalidarAdjuntos`), por vigencia (10 min), por tope (16 MB), por operación nueva (otra clave) y al detectar un archivo que no coincide con su huella (409 `adjunto_alterado`, no se envía, no se guarda en memoria).
- **Estados**: `solicitado` (visible mientras el proveedor responde) → `aceptado` → `entregado | rebotado` (solo webhook firmado; idempotente; sin retroceso); `rechazado` (dominio no verificado, sin reenviar el texto del proveedor); `fallido`. El proveedor simulado nunca se confirma por webhook.
- **Reintentos seguros**: un envío fallido se **retoma con la misma clave** del proveedor aunque la respuesta se haya perdido (el mensaje ya existía): **un solo mensaje real**, una sola fila de historial. No hay reintento automático en segundo plano (manual, desde la pantalla).
- **Un error del proveedor jamás cambia el estado fiscal** (500, 429, 401, 403, red, 200 sin identificador, 422: documento, operaciones y artefactos idénticos).
- **Exclusión mutua por empresa** (digifact/ninguno bloquean a NEXA; resend sí; «ambos» exige confirmación; una empresa no afecta a la otra; el lado Digifact lo cubren `digifact_correo_test.ts` y `correo_destinatarios_test.ts`), **idempotencia** (misma clave, clave usada para otro destinatario, 8 envíos simultáneos = un mensaje).

## 5. Webhook de Resend (frontera de confianza)
- **Dónde vive**: en **`nexa-sys`** (`nube/sistema.ts` → `crearManejadorSistema({ correoWebhook })`, ruta anclada `POST /api/correo/webhook/resend`, con o sin el prefijo `/functions/v1/nexa-sys`). `fel_sys_correo_entrega` la ejecuta solo `nexa_sys`; **la función de usuarios no tiene esa credencial ni el secreto de firma `RESEND_WEBHOOK_SECRET`** (guarda estática ampliada en `tests/secreto_sistema_test.ts`: ningún archivo de su grafo puede nombrarlo ni importar `manejarWebhookResend`).
- **Autenticación**: la **firma Svix** (HMAC-SHA256 de `id.timestamp.cuerpo` con `whsec_…`, tolerancia 5 min, comparación en tiempo constante). No usa el secreto de sistema (`x-nexa-sys-secreto` sin firma válida no entra; la firma válida no lo necesita). Sin `RESEND_WEBHOOK_SECRET` la ruta **no existe**.
- **Lo único que toca la base**: `fel_sys_correo_entrega` (idempotente, sin retroceso de estados finales, ignora al proveedor simulado). Cuerpo máximo 64 KB, identificador validado antes de la base, errores sin detalles.
- **Lista de funciones aceptadas por nexa-sys** (`FN_DELEGABLES`, derivada de `SYS_CON_SESION`): incluye `correo_contexto`, `correo_dest_permite`, `doc_correo`, `artefactos_op`, `auditoria_contar`, `op_certificada`, `logotipo_meta` y `logotipo_contenido`; **no** incluye `correo_entrega` (solo el webhook firmado) ni las funciones que cambian datos (`logotipo_guardar/quitar`, destinatarios, configuración): probado.

## 6. Gestión de destinatarios de prueba (TEST)
Faltaba (y se agregó): **importar varios** (texto pegado: uno por línea o separados por coma/punto y coma/tabulador; acepta «Nombre <correo>»; hasta 100 por vez; cada elemento se valida y se agrega por separado con su auditoría; uno inválido o repetido no impide los demás; resultado por elemento con su motivo; el tope de 50 activos sigue rigiendo), **historial visible** («Movimientos recientes»: quién agregó y quién quitó qué y cuándo, incluso lo quitado; el nombre es el de la persona o, si aún no tiene perfil, su correo de acceso; solo para quien administra) y mensajes claros. Permisos: `correos.destinatarios_prueba` (propietario y administrador) en servidor y base; emisor y lector no ven ni importan; otra empresa no ve nada y su id no existe. Límite de cambios 20/min por persona. API: `POST /api/correo/destinatarios-prueba/importar` y `GET …/historial`; SQL: `fel_op_correo_destinatarios_importar/historial` (en M-X; `importar` exige aal2).

## 7. Migraciones y orden de aplicación
**El orden vigente de TODA la cadena (con M-X y M-Z incluidas, dependencias y reversiones) es `CADENA-DE-MIGRACIONES.md` / `tools/cadena-migraciones.lista`; este apartado resume solo lo del correo.** `tools/test-correo-m-x-m-z.sh` aplica un orden equivalente (M-X justo después de M-D; la cadena oficial la pone después de M-H: M-X solo necesita M-D y el historial de envíos) y se mantiene como prueba rápida y específica.

**Ninguna está aplicada en ningún proyecto.** Orden real (el historial de envíos va antes que M-X, que agrega a `envios_correo` el estado `rebotado` y `entrega_en` solo si la tabla ya existe):

| Paso | Archivo | Notas |
|---|---|---|
| 0 | migraciones 1-30 + `docs/migracion-correo/20261121000100_fel_correo_envios.sql` | base y historial de envíos |
| 1 | `M-D_permisos` | |
| 2 | **`M-X_correo_destinatarios_prueba`** (ampliada: importar, historial, nombre con respaldo de correo) | `reversion-M-X.sql` |
| 3 | **`M-Z_logotipo_empresa`** (nueva) | debe ir **después de M-X y antes de M-I** (M-I/M-K/M-N generan los envoltorios y `api.*` por catálogo); `reversion-M-Z.sql` |
| 4 | M-A … M-U | sin cambios, salvo `M-N` (lista aal2: `+correo_destinatarios_importar, logotipo_guardar, logotipo_quitar`) |
| 5 | **`M-V1_lecturas_de_sistema`** (ampliada: `fel_sys_doc_correo` devuelve `certificador` y `certificador_ambiente`) | `create or replace`; las claves antiguas siguen |
| 6 | M-V, M-E | sin cambios |
- **M-X, M-N y M-V1 se ampliaron en sitio** porque **ninguna está aplicada** (decisión: una migración coherente en vez de parches). Si alguna ya se hubiera aplicado en un proyecto, hace falta un delta equivalente (no se preparó).
- **Script local**: `bash tools/test-correo-m-x-m-z.sh` (PostgreSQL temporal; no toca Supabase): cadena completa + M-E, idempotencia de M-X, M-Z y M-V1, envoltorios `fel_ses_*`/`fel_ses_sys_*`/`api.*` generados, pruebas funcionales (`prueba-correo-destinatarios.sql`, `prueba-logotipo.sql`, `prueba-correo-certificador.sql`), `nexa_app` sin acceso a `fel_sys_logotipo_*`/`fel_sys_correo_entrega`, reversión de M-Z (se niega con logotipo; limpia no deja nada y deja M-X intacta) y reaplicación. `tools/test-correo-destinatarios.sh` (solo M-X) sigue pasando.

## 8. Pruebas y resultados REALES (locales, simulados; ejecutadas el 29-nov-2026)
| Qué | Resultado |
|---|---|
| `deno check servidor.ts src/*.ts tests/*.ts nube/*.ts` | 0 errores |
| Nuevas Deno: `tests/logotipo_test.ts` (8), `tests/logotipo_api_test.ts` (6), `tests/correo_integral_test.ts` (17) | **31 pasan, 0 fallan** |
| Existentes de correo y frontera (`correo_test`, `digifact_correo_test`, `correo_destinatarios_test`, `identidad_sesion_test`, `puerto_datos_test`, `delegacion_sistema_test`, `secreto_sistema_test`, `proxy_region_test`) | 72 pasan, 0 fallan, 1 omitida (la de PostgreSQL real) |
| Suite Deno completa `deno test -A tests/` del árbol compartido (incluye pruebas de otros frentes) | 261 pasan, 1 falla, 10 omitidas. La que falló, `core_servidor_test.ts` (CORE, otro frente), expiró al arrancar su servidor mientras otras suites corrían en la misma máquina; **ejecutada sola pasa (4/4)** |
| e2e Playwright (Chromium): `e2e_correo_marca.cjs` (nuevo; 390 y 1100 px), `e2e_correo_destinatarios.cjs`, `e2e_correo.cjs`, `e2e_digifact_correo.cjs`, `e2e_emitido.cjs`, `e2e_vistas.cjs`, `e2e_movil.cjs`, `e2e_rediseno.cjs`, `e2e_practico.cjs`, `e2e_tipos.cjs`, `e2e.cjs` | **11 de 11 OK** (`e2e.cjs` exigía exactamente 2 tarjetas en Configuración → Empresa; ahora son 3 con la del logotipo: se actualizó esa cuenta). Solo Chromium (no hay Firefox ni WebKit instalados aquí) |
| Cadena oficial `tools/cadena-migraciones.sh` (sin pruebas intermedias) con M-Z incluida: aplicar, revertir en orden inverso y reaplicar | OK (la reversión de M-Z está declarada `final` en la lista, no `estricta`: cuando se revierte, `M-A…M-J` ya se retiraron antes, de modo que la huella intermedia no es comparable) |
| SQL en PostgreSQL local: `tools/test-correo-m-x-m-z.sh`, `tools/test-correo-destinatarios.sh`, y de regresión `tools/test-rol-app.sh`, `tools/test-multiempresa.sh` | todos OK |
| Mutaciones manuales de lo crítico (`tools/mutaciones-correo.sh`) | **27 de 27 detectadas** (ver sección 9) |
Archivos nuevos: `src/logotipo.ts`, `src/api_logotipo.ts`, `web/js/logotipo.js`, `tests/logotipo_test.ts` (imágenes de `tests/fixtures_logotipo.ts`, generadas con Pillow: PNG/JPEG/WebP limpios y con EXIF, texto con script, animado, CMYK…), `tests/logotipo_api_test.ts`, `tests/correo_integral_test.ts`, `tests/e2e_correo_marca.cjs`, `tools/test-correo-m-x-m-z.sh`, `tools/mutaciones-correo.sh`, `docs/multiempresa/propuesta/{M-Z_logotipo_empresa,reversion-M-Z,prueba-logotipo,prueba-correo-certificador}.sql`. Ediciones puntuales: `tests/e2e.cjs` (cuenta de tarjetas), `src/{api,api_practico,api_correo,identidad_sesion,bd_memoria,sistema}.ts`, `src/correo/{plantilla,proveedor,servicio}.ts`, `nube/{proxy,sistema}.ts`, `web/js/{api,config,vista_previa,correo_destinatarios}.js`, `web/css/demo.css` (al final), `tests/{secreto_sistema_test.ts,ayudas_receptor.ts}`, y las propuestas SQL `M-X`, `M-N` (lista aal2), `M-V1`, `reversion-M-X`, `prueba-correo-destinatarios`.

## 9. Mutaciones (lo crítico, hechas a mano en una COPIA del árbol; cada una debe hacer fallar una prueba)
`bash fel/tools/mutaciones-correo.sh [filtro]` copia el árbol a `/tmp`, aplica cada defecto, ejecuta la prueba que debe detectarlo, restaura y exige el fallo. Resultado: **27/27 detectadas**. Dos hallazgos del propio ejercicio: M27 (relajar el permiso **solo en la base**) «sobrevivía» porque el servidor lo detenía antes; se añadió a `logotipo_api_test.ts` la comprobación directa contra la base con emisora y lector. Dos mutaciones tenían mal escrito el texto a mutar y se corrigieron.
| # | Defecto introducido | Detectado por |
|---|---|---|
| M01 | se acepta un archivo cuyo tipo declarado no coincide con su firma binaria | `logotipo_test` |
| M02 | un archivo declarado como SVG ya no se rechaza como SVG | `logotipo_test` |
| M03 | el límite de 256 KB deja de aplicarse | `logotipo_test` |
| M04 | los metadatos/textos de un PNG (con `<script>`) se conservan | `logotipo_test` |
| M05 | el PNG se guarda tal cual llegó (sin limpiar políglotas ni metadatos) | `logotipo_test` |
| M06 | no se comprueba que el IDAT sea una imagen real (carga oculta / bomba) | `logotipo_test` |
| M07 | las dimensiones se revisan después de descomprimir | `logotipo_test` |
| M09 | el servidor deja de exigir `empresa.logotipo` (seguiría la base) | `logotipo_api_test` |
| M10 | la empresa del logotipo se toma de la URL en vez de la sesión | `logotipo_api_test` |
| M11 | no se responde 304 | `logotipo_api_test` |
| M12 | un hash viejo en la dirección se marca como inmutable | `logotipo_api_test` |
| M13 | se acepta subir/quitar sin la cabecera anti-CSRF | `logotipo_api_test` |
| M14 | sin límite de tasa en subir/quitar | `logotipo_api_test` |
| M15 | el intermediario deja de forzar `no-store` fuera del logotipo | `logotipo_api_test` |
| M16 | la plantilla deja de escapar `<` y `>` | `correo_integral_test` |
| M17 | el CID del logotipo no se valida | `correo_integral_test` |
| M18 | se admiten marcas bidireccionales (U+202E) en asunto y nombres | `correo_integral_test` |
| M19 | los adjuntos en memoria nunca vencen | `correo_integral_test` |
| M20 | se envía un adjunto que no coincide con su huella | `correo_integral_test` |
| M21 | el logotipo se vuelve a leer de la base en cada envío | `correo_integral_test` |
| M22 | el ambiente falla abierto (todo es producción) | `correo_integral_test` |
| M23 | el webhook acepta cualquier firma | `correo_integral_test` |
| M24 | la ruta del webhook deja de estar anclada | `correo_integral_test` |
| M25 | un asunto/destinatario con saltos de línea llega al proveedor | `correo_integral_test` |
| M26 | la importación deja pasar elementos sin validar | `correo_integral_test` |
| M27 | **la base** deja subir el logotipo con solo `empresa.ver` | `logotipo_api_test` |
| M28 | **la base** deja de rechazar marcado activo dentro de la imagen | `logotipo_api_test` |

## 10. Eficiencia (medida en local; no es egress de Supabase)
- 304 sin leer el binario (probado por contador de llamadas a `fel_op_logotipo_leer`); imagen ya leída = 0 lecturas del binario; el navegador no vuelve a pedirla con `?v=<hash>` (`immutable`).
- Correo: logotipo = 1 lectura del binario por hash (+ una lectura mínima de metadatos por envío); artefactos = 1 lectura por certificación mientras estén en memoria (9 correos del mismo documento → 1 lectura de artefactos).
- El tamaño del correo con logotipo crece por el logotipo en base64 (≤ 256 KB → ≈ 350 KB como máximo; típico < 10 KB): el tope de adjuntos (10 MB) lo cuenta.

## 11. Qué falta verificar en hospedado / decidir (nada de esto se hizo)
1. **Aplicar** M-X, M-Z y la M-V1 ampliada en `nexa-fel-test` (autorización del propietario) y repetir allí `tools/test-correo-m-x-m-z.sh`-equivalente y las pruebas con Data API/JWT reales (`api.logotipo_*` envía el binario por `application/json` base64: **no se probó contra PostgREST real** el tamaño de cuerpo de 350 KB).
2. **Resend**: `content_id`/`content_type` en `attachments` para imágenes en línea es lo que documenta Resend (recuerdo de su API): **confirmar con un envío real** a Gmail, Outlook y Yahoo que el logotipo se ve (algunos clientes lo muestran también como adjunto, y con imágenes bloqueadas se ve el texto alternativo). Dominio verificado, SPF/DKIM/DMARC, clave de API: ver `CORREO-PROVEEDORES-EVALUACION.md`.
3. **Webhook**: desplegar `nexa-sys` con `RESEND_WEBHOOK_SECRET` (secreto), **sin verificación de JWT de la pasarela** (Resend no envía el JWT de Supabase; la firma Svix es la autenticación), crear el webhook en Resend (`email.delivered`, `email.bounced`) apuntando a `…/functions/v1/nexa-sys/api/correo/webhook/resend`. Hasta entonces nada pasa de «aceptado».
4. **Intermediario de Cloudflare**: el cambio de `nube/proxy.ts` (conservar `Cache-Control` del logotipo) hay que **publicarlo** con el flujo de Pages para que el navegador guarde la imagen; sin él todo sigue funcionando (siempre `no-store`: se descarga en cada vista).
5. **Almacén**: el logotipo, como los PDF/XML, vive en la base (`bytea`); en hospedado cuenta como almacenamiento y egress de la base (≤ 256 KB por empresa, leído una vez por hash y servido con 304). Si más adelante hay un almacén de objetos, M-Z se migra cambiando la columna por una referencia.
6. **PDF y ticket con logotipo**: no implementado (sin espacio de marca; ver 2.5). Decisión del propietario.
7. **CI**: `e2e_correo_marca.cjs`, `e2e_correo_destinatarios.cjs`, `tools/test-correo-m-x-m-z.sh` y `tools/test-correo-destinatarios.sh` **no están en `.github/workflows/fel-tests.yml`** (no se modificó el flujo); las pruebas Deno sí corren con `deno test -A tests/`.
8. Reintento automático en segundo plano de envíos fallidos: no existe (se reintenta a mano; el reintento es seguro).
9. Digifact: el correo con su plantilla sigue igual (sin logotipo de la empresa; consulta pendiente a Digifact).
