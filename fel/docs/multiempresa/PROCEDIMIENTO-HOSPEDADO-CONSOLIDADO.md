# Procedimiento hospedado CONSOLIDADO · `nexa-fel-test` (mínimo de pasos manuales)

Estado: **todo preparado y probado en LOCAL/SIMULADO; nada se ejecutó en ningún proyecto real** (ni `nexa-fel-test`, ni `nexa-demo`, ni CORE, ni Digifact, ni Resend). Reglas: solo `nexa-fel-test` (Free, USD 0), datos simulados, ningún secreto en archivos, commits, registros ni chat, nada contra producción ni CORE sin autorización expresa del propietario.
Automatización: `.github/workflows/fel-hospedado.yml` → `fel/tools/hospedado.sh <fase>` (probado con `bash fel/tools/test-hospedado.sh`: PostgreSQL local + API de gestión falsa, sin red). Sustituye en la práctica a `ensayo-1e.yml`, que sigue existiendo (entorno `ensayo-1e`) y usa la misma cadena.

## 00. Camino corto a la PRUEBA REAL con Digifact TEST (lista manual única, en orden)
Objetivo: un enlace (Android y PC) para iniciar sesión, crear una factura de PRUEBA, escribir el correo del destinatario, certificar en Digifact TEST y recibir el correo con PDF y XML. **Preparado y probado SOLO en local/simulado**; nada de esto se ha ejecutado (ni `nexa-fel-test`, ni Digifact real desde la aplicación, ni Cloudflare). No hay Resend, ni dominio propio, ni documentos con valor fiscal, ni lista de destinatarios, ni secreto por correo: el destinatario se escribe en la pantalla y rige el consentimiento TEST (M-X2).
| # | Qué haces (manual) | Dónde | Tiempo |
|---|---|---|---|
| 1 | Crear el proyecto `nexa-fel-test` (Free) y copiar tres valores (§0.1) | supabase.com | 5–8 min |
| 2 | Crear el entorno `fel-test` (revisor: tú; ramas: solo `fel-finalizacion-20261129`) y cargar sus secretos (§0.2): `FEL_TEST_REF`, `FEL_TEST_URL_ADMIN`, `FEL_TEST_ACCESS_TOKEN`, `FEL_TEST_SEMILLA` | GitHub → Settings → Environments | 5 min |
| 3 | En el MISMO entorno `fel-test`, copiar los cinco secretos de Digifact TEST (mismos valores que ya existen en `demo-privada`; nombres nuevos): `FEL_TEST_DIGIFACT_USERNAME`, `FEL_TEST_DIGIFACT_PASSWORD`, `FEL_TEST_DIGIFACT_NIT`, `FEL_TEST_DIGIFACT_EMISOR` (el JSON de `DEMO_DIGIFACT_TEST_EMISOR`), `FEL_TEST_DIGIFACT_HUELLA` | GitHub | 5 min |
| 4 | Cloudflare (cuenta gratuita que ya usas): crear un token con el ÚNICO permiso «Cloudflare Pages: Edit» y copiar el Account ID; guardarlos como `FEL_TEST_CF_API_TOKEN` y `FEL_TEST_CF_ACCOUNT_ID` en `fel-test`. El proyecto de Pages (`nexa-fel-test-web`) lo crea el flujo; no toca `nexa-fel-demo` ni `nexacorp` | Cloudflare / GitHub | 5 min |
| 5 | Crear TU cuenta de acceso: Supabase → Authentication → Users → Add user → Create new user (correo y contraseña de 12+ caracteres, «Auto Confirm User») | Supabase | 2 min |
| 6 | Ejecutar **Actions → «NEXA FEL · hospedado (nexa-fel-test)» → Run workflow**: `fase = preflight`, `digifact = habilitado`, `digifact_correo = habilitado`, `con_pagina = si`, `cuenta_correo = <tu correo>`. Es solo lectura: te dice, en UN mensaje, qué falta. Aprobar en `fel-test` | GitHub | 3 min |
| 7 | Misma ejecución con `fase = todo` y `confirmar = ENSAYAR-EN-NEXA-FEL-TEST` (mismas entradas). Una sola aprobación hace: migraciones (incluye M-X y M-X2) → proyecto de Pages → Auth con su dirección → despliegue de `nexa-api`/`nexa-sys` con Digifact → verificación contra Digifact TEST → publicación de la página → pruebas → vincular tu cuenta. Termina con la dirección: `https://nexa-fel-test-web.pages.dev` (o con sufijo si el nombre estaba ocupado) | GitHub | 10–15 min |
| 8 | Abrir esa dirección (Android o PC), iniciar sesión, inscribir TOTP (primer ingreso) | navegador | 5 min |
| 9 | Recorrido real: crear factura → escribir el correo → confirmar el consentimiento TEST → certificar → consultar el estado de la solicitud de envío → descargar PDF/XML → revisar el buzón (Digifact no confirma la entrega) | navegador | 10 min |
| 10 | Al terminar: `fase = retirar` con `confirmar = RETIRAR-NEXA-FEL-TEST` (borra funciones, secretos de Digifact y la página); quitar la rama de las reglas de `fel-test`; borrar el token de Cloudflare y el de Supabase | GitHub | 5 min |
**Qué NO puede automatizarse:** crear el proyecto de Supabase y el entorno de GitHub con sus secretos (requiere tu cuenta), crear tu usuario de Auth (la contraseña es tuya) y comprobar el buzón. **Qué sigue sin respuesta de Digifact:** si en TEST entrega a destinatarios externos y si ofrece un servicio de «envío posterior» (preguntas en `docs/digifact/`); hasta entonces, usar destinatarios cuyo titular haya aceptado.
**Cambios de código que hacen posible esto (verificados en local):** (a) la función `nexa-api` ahora descuenta su propio nombre de la ruta (antes solo el de la demostración: hospedada como `nexa-api` habría respondido 404 a todo); (b) fase `digifact` (verificación en seco con las mismas reglas que aplica la función: huella aprobada, NIT, empresa; un inicio de sesión de solo lectura en Digifact TEST; la función cerrada para quien no pase por el intermediario); (c) fase `pagina` y `nube/construir_pagina_test.ts` (interfaz sin cambios visuales + intermediario; el navegador solo habla con el mismo sitio); (d) fase `cuenta`; (e) `retirar` quita también los secretos de Digifact y la página; (f) los secretos de Digifact solo viajan con `digifact=habilitado`, solo van a `nexa-api` y el control de construcción vigila que `nexa-sys` no los nombre. **Alternativa evaluada:** servir la interfaz desde la propia función de Supabase no sirve (Supabase entrega el HTML como texto plano), por eso se usa Cloudflare Pages gratuito.
**Reversión:** `fase = retirar` (funciones, secretos de Digifact, página y roles); la `digifact = apagado` en cualquier despliegue posterior retira los secretos de Digifact de la función sin tocar lo demás; las migraciones M-X y M-X2 tienen su reversión SQL probada en local (`cadena-migraciones.sh todo`).

## 0. Lo ÚNICO manual del propietario (≈ 25 min una sola vez)
### 0.1 Crear el proyecto de Supabase (≈ 5 min)
1. supabase.com → **New project** → organización con plan **Free** (si pide pago o muestra un cargo: **detente y avisa**).
2. Nombre **exacto** `nexa-fel-test`; contraseña de base **nueva** (guárdala en tu gestor; no la pegues en el chat); región la más cercana a Guatemala que ofrezca (anótala); *Enable Data API* activado; no actives integraciones, webhooks ni tareas programadas.
3. Cuando esté «Healthy»: **Project Settings → General → Reference ID** (20 caracteres) → ese es `FEL_TEST_REF`.
4. **Connect → Session pooler** → copia la cadena (`postgres://postgres.<ref>:[YOUR-PASSWORD]@<host>.pooler.supabase.com:5432/postgres`), sustituye `[YOUR-PASSWORD]` por la contraseña del paso 2 → será `FEL_TEST_URL_ADMIN`.
5. Cuenta (avatar) → **Account → Access Tokens → Generate new token** (nombre «nexa-fel-test»; sin vencimiento largo: 30 días basta) → será `FEL_TEST_ACCESS_TOKEN`. **Aviso:** el token es de TU CUENTA (llega a todos tus proyectos); los guiones solo tocan el `ref` fijo y se niegan si el nombre del proyecto no es `nexa-fel-test` o si es `nexa-demo`/uno prohibido. Si puedes, créalo desde una cuenta/organización que no contenga producción ni CORE.
6. (Solo si lo conoces) anota la referencia del proyecto de CORE/producción: se carga como variable `FEL_TEST_REFS_PROHIBIDOS` (paso 0.2) y el flujo se niega a tocarla aunque alguien la ponga por error.
### 0.2 Crear el entorno de GitHub y cargar los secretos (≈ 10 min)
Repositorio → **Settings → Environments → New environment** → nombre exacto **`fel-test`** → *Required reviewers*: tu usuario → *Deployment branches*: **Selected branches** → solo `fel-finalizacion-20261129` (si la rama cambia, cambiar también la guarda `github.ref` de `fel-hospedado.yml` y `secreto_sistema_test.ts`).
**Environment secrets** (nombres exactos; valores solo ahí):
| Secreto | Para qué sirve | Dónde se obtiene |
|---|---|---|
| `FEL_TEST_REF` | destino FIJO del flujo | 0.1 paso 3 |
| `FEL_TEST_URL_ADMIN` | migraciones, W0, pruebas, sondas (session pooler 5432, usuario `postgres.<ref>`) | 0.1 paso 4 |
| `FEL_TEST_ACCESS_TOKEN` | API de gestión (Auth, llaves, esquemas) y CLI para desplegar | 0.1 paso 5 |
| `FEL_TEST_SEMILLA` | de ella se DERIVAN (HMAC-SHA256) las claves de `nexa_app` y `nexa_sys` y el secreto de `/tick`: **no hay que crear más secretos** | la generas: ≥ 32 caracteres aleatorios (p. ej. `openssl rand -base64 48`) |
| `FEL_TEST_DIGIFACT_USERNAME`, `_PASSWORD`, `_NIT`, `_EMISOR`, `_HUELLA` *(solo para Digifact TEST)* | credenciales de TEST, datos del emisor y huella aprobada (los mismos de `digifact-test.yml`); solo llegan al paso con `digifact = habilitado` y solo se fijan en `nexa-api` | los de `demo-privada` (`DEMO_DIGIFACT_TEST_*`) |
| `FEL_TEST_CF_API_TOKEN`, `FEL_TEST_CF_ACCOUNT_ID` *(solo para la página)* | publicar la interfaz en Cloudflare Pages (proyecto `nexa-fel-test-web`) | Cloudflare → token con «Cloudflare Pages: Edit» únicamente |
| `FEL_TEST_PROXY_SECRETO` *(opcional)* | mismo valor que el secreto del intermediario de Cloudflare Pages; sin él se deriva de la semilla | tú, solo si ya tienes el Pages de pruebas |
**Environment variables** (no secretas, opcionales): `FEL_TEST_DIGIFACT_EMPRESA` (UUID de la empresa que usa Digifact; por omisión la «Empresa A» simulada `10000000-…-00000000000a`), `FEL_TEST_REFS_PROHIBIDOS` (refs de producción/CORE, separadas por comas), `FEL_TEST_APP_URL` (https de la página de pruebas; fija `site_url` y URLs permitidas de Auth), `FEL_TEST_HOSTS`, `FEL_TEST_URL_PAGINA` (para medir rendimiento).
### 0.3 Aprobar ejecuciones
Actions → «NEXA FEL · hospedado (nexa-fel-test)» → Run workflow (rama fija) → fase → (si escribe) `confirmar = ENSAYAR-EN-NEXA-FEL-TEST` → **Review deployments → Approve** (una aprobación por ejecución). Con `todo` basta UNA aprobación para las fases 1 a 5.

## 1–5. Fases automatizadas (cada una se detiene al primer fallo; ninguna imprime valores)
| Fase (`fase=`) | Qué hace | Criterio de salida | Reversión |
|---|---|---|---|
| **preflight** | Solo PRESENCIA y forma de secretos/variables (reporta TODO lo que falta); ref ≠ `nexa-demo` ni prohibidos; usuario `postgres.<ref>` y session pooler; nombre del proyecto = `nexa-fel-test` (un GET) | «PREFLIGHT OK» | — (no escribe) |
| **w0** (fase 1) | Lista W0 §C de `SECUENCIA-Y-LISTAS`: JWKS asimétrico (ES256/RS256, rechaza HS256), config de Auth legible, Data API expone **solo `api`**, `auth.sessions` (id, user_id, aal), `auth.mfa_factors` (TOTP), rol puede crear roles, `gen_random_uuid`/`sha256`. Marca PENDIENTE lo que exige el sistema en marcha: `auth.jwt()` claims, cierre de sesión borra fila, cabecera de origen, ruta real de la función, latencia | «W0 OK»; un FALLO detiene todo (HS256 ⇒ migrar a llaves asimétricas en Auth → JWT Signing Keys, **manual**, y repetir) | — |
| **migraciones** (fase 2) | `cadena-migraciones.sh remoto`: la MISMA lista que la cadena local (35 pasos: base, correo, mig31, M-D…M-V, plazo de anulación, M-E, mig32…), una transacción cada uno, registro en `zz_cadena_registro`, auditoría `SECURITY DEFINER` tras cada paso, `verificacion.sql`; claves de `nexa_app`/`nexa_sys` derivadas; datos SIMULADOS (fixture). **M-P y M-W NO se aplican** salvo `FEL_CADENA_REMOTO_CORTES=1` (M-W además `FEL_CADENA_REMOTO_RESPALDO=confirmado`) | «CADENA REMOTA OK»; idempotente (reejecutar salta lo registrado) | `retirar` / recrear el proyecto vacío (no hay datos reales); reversiones SQL probadas en local (`cadena-migraciones.sh todo`) |
| **auth** (fase 3) | PATCH de Auth por API: TOTP (inscripción y verificación), alta pública cerrada, rotación de refresh tokens, *reuse interval* 10 s, contraseña ≥ 12 con minúsculas/mayúsculas/dígitos, reautenticación al cambiar contraseña, `jwt_exp` 3600, sin autoconfirmar; `site_url`/`uri_allow_list` si hay `FEL_TEST_APP_URL`; luego verifica | «AUTH OK» | volver a los valores previos desde el panel |
| **desplegar** (fase 4) | Construye **dos** funciones (`nube/construir_hospedado.ts`): `nexa-api` (control: su código no nombra `FEL_SYS_*`, el webhook de Resend ni nada de sistema) y `nexa-sys`; fija los secretos y despliega ambas con `--no-verify-jwt` (la protegen: secreto del intermediario, JWT de la persona, firma del agente, firma Svix) | ambas «desplegada» | `retirar` |
| **validar** (fase 5) | `ensayo-1e.sh probar`: conexión como `nexa_app` (sin super/BYPASSRLS), `prueba-rol-app`, sesión, administración, envoltorios, `nexa_sys`, RLS de sesión viva, identidad/lecturas/parámetros/documentos, R3, **mig32 y plazo**, sonda R2; y `POST /functions/v1/nexa-sys/tick` (solo conteos) + ruta ajena = 404 | todo «OK» | — |
| **sondas** | R1/R2/R3 (ver §9) | criterios de «cerrado» | — |
| **rendimiento** | si hay `FEL_TEST_URL_PAGINA` y `FEL_TEST_CLAVES`: `nube/medir_rendimiento.ts`; si no, PENDIENTE (ver §5.2) | cifras en `RESULTADOS-RENDIMIENTO-NEXA-FEL-TEST.md` | — |
| **retirar** (fase 10) | `retirar` + `RETIRAR-NEXA-FEL-TEST`: roles sin inicio de sesión, registro retirado, funciones borradas | «roles sin inicio de sesión» | — |
### 5.1 Validaciones que exigen una persona (no automatizables sin cuentas de prueba)
Invitar/crear 2 cuentas de prueba (con y sin TOTP, empresas A y B, plataforma) con la pantalla «Usuarios»; recorrido: login → TOTP (`auth.sessions.aal` pasa a `aal2`) → factura → certificación simulada → cerrar sesión (replay del access token → 401) → W6/W6B (alta de TOTP, cambio y recuperación de contraseña **requieren SMTP o plantillas: ver §3.1**). Criterio: lista W6 de `SECUENCIA-Y-LISTAS` §E.
### 5.2 Comparación de rendimiento #55 (`COMPARACION-RENDIMIENTO-55.md`)
Las herramientas `nube/medir_*` inician sesión con la cookie de demostración; con `FEL_AUTH=supabase` hay que medir con la configuración A (sin Auth: función sin `FEL_AUTH`) o adaptarlas al login con TOTP — **no adaptado todavía**. Criterios sin cambio: B ≤ A + 10 % p50 y + 20 % p95 (mínimo 50 ms), ≥ 5 rondas alternadas, 2 días.
### 3.1 Auth: lo que NO se puede por API (manual, ≈ 5 min)
Panel Auth → **Email Templates**: recuperación `{{ .RedirectTo }}#/recuperar?token_hash={{ .TokenHash }}&type=recovery` e invitación `…#/invitacion?token_hash={{ .TokenHash }}&type=invite`; **SMTP propio** (ver §7: Resend). Sin SMTP, recuperación e invitación no envían nada (declarado).

## 6. Digifact TEST real (flujo `digifact-test.yml`, entorno `demo-privada`; aprobación por paso)
Orden: `credenciales-presentes` → `autenticar` → `validar-nuc` → `datos-emisor` (muestra huella y factura exacta) → `certificar-test` (`CERTIFICAR-TEST`, referencia y huella) → `consulta-posterior` → `descargar` → `anular-test` (`ANULAR-TEST`, `autorizacion`, `motivo`; **dentro del plazo normativo**: Consumidor Final = día de emisión y el siguiente; resto = vencimiento del IVA del período, `anulacion-normativa-sat.md`; el servidor rechaza `anulacion_fuera_de_plazo`) → `consulta-posterior` (debe verse anulado). Para anular desde la aplicación: `FEL_DIGIFACT_ANULACION=test` + mig32 (en la cadena) — la escritura va **delegada a `nexa-sys`** (`FN_DELEGABLES`). Criterio: evidencia (códigos, sin NIT ni nombres) de que Digifact responde como supone el contrato (§7 de `anulacion-digifact-test.md`).
## 7. Correo comercial (Resend; solo después de 1–5)
1. Cuenta de Resend (Free). 2. *Domains → Add Domain* con un **subdominio** (`facturas.tu-dominio.com`). 3. En tu DNS crea EXACTAMENTE los registros que Resend muestre (SPF TXT y MX de retorno, DKIM, y DMARC `v=DMARC1; p=none; rua=mailto:<tu buzón>`); *Verify*. 4. `bash fel/tools/verificar-dns-correo.sh facturas.tu-dominio.com` (solo lectura). 5. API key «Sending access» limitada al dominio y **secreto del webhook** (`whsec_…`; webhook a `…/functions/v1/nexa-sys/api/correo/webhook/resend`, eventos `email.delivered`, `email.bounced`) → cargar `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `FEL_CORREO=habilitado`, `FEL_CORREO_REMITENTE` por el mecanismo de secretos (hoy NO automatizado en `desplegar`: añadirlos al paso solo cuando se autorice). 6. Prueba controlada de `CORREO-PROVEEDORES-EVALUACION.md` §5 con 3 buzones tuyos (Gmail, Outlook, corporativo): asunto `[PRUEBA]`, rótulo, adjuntos idénticos (SHA-256), no spam, «Aceptado» → «Entregado», duplicado = «ya se envió». 7. Exclusión mutua: por empresa `digifact` **o** `resend`, nunca ambos (probado). Producción: **bloqueada** hasta decisión expresa (regla única de destinatarios; ver `CORREO-DESTINATARIOS-TEST-Y-PRODUCCION.md`).
## 8. Integración REAL con CORE — **CORE es producción: nada de esto se automatiza ni se ejecuta sin autorización expresa del propietario**
(a) Registrar la clave **pública** del módulo `fel` en CORE (`api.pla_modulo_clave_registrar('fel', kid, pública)`) y activar el módulo desde el panel maestro de CORE — acción en producción de CORE, **requiere autorización expresa**; (b) la clave privada (`FEL_CORE_CLAVE_PRIVADA`, Ed25519) solo como secreto del proyecto de pruebas (no en el repositorio) con `FEL_CORE=1`, `FEL_CORE_URL`, `FEL_CORE_KID`; (c) aprovisionamiento (`tick` de `nexa-sys`), primer pase, revocación (`api.pla_modulo_clave_revocar`) y apagado (`FEL_CORE_APAGAR=1`) según `INTEGRACION-CORE.md` §5–§7; (d) verificar: reloj ±60 s, latencia, 429, concesión real; medir latencia de revocación. Mientras no haya autorización, CORE queda apagado (por defecto).
## 9. Cierre de R1, R2 y R3 (evidencia exacta; `fase=sondas`)
| Riesgo | Se declara CERRADO cuando… | Evidencia |
|---|---|---|
| **R1** (fabricar sesión) | M-W aplicada (`FEL_CADENA_REMOTO_CORTES=1` con respaldo) **y** login solo por Auth (W6 validado en §5.1) **y** la sonda dice «rechazada» para la sesión fabricada y no existen `demo_sesiones`/`demo_credenciales` | salida `R1 CERRADO` de las sondas |
| **R2** (suplantación por actor/empresa) | `FEL_R2_ESPERADO=cerrado` pasa («SONDA R2 OK»; C1..C5 cerradas) tras M-P (corte del agente a `nexa-sys`, ruta del agente ya verificada) | «R2: la sonda coincide … (cerrado)» |
| **R3** (lecturas con identidad de persona) | `prueba-cierre-r3` en verde, inventario regenerado idéntico/justificado en `RIESGO-RESIDUAL-R3.md`, y medición de §5.2 sin regresión | «R3: …» + `RESULTADOS-RENDIMIENTO…` |
Ninguno autoriza clientes reales por sí solo; R1/R2/R3 siguen **abiertos** hasta esa evidencia hospedada.
## 10. Limpieza, retiro y respaldo
Antes: respaldo lógico si se quiere conservar evidencia (`pg_dump` del esquema con la cadena administradora; el procedimiento de `PROCEDIMIENTO-RESPALDO-Y-RECUPERACION.md`; el guion `respaldo-nexa-demo.sh` es de nexa-demo y no se usa). `fase=retirar` (roles, registro, funciones). Después: **pausar o eliminar** el proyecto desde el panel; revocar el token de acceso y borrar los secretos/entorno `fel-test`.

## Tabla: acción manual → quién → cuánto tarda → qué desbloquea
| # | Acción manual | Quién | Tiempo | Desbloquea |
|---|---|---|---|---|
| 1 | Crear `nexa-fel-test` (Free) y copiar ref, cadena del pooler y token | Propietario | 5–8 min | todo lo hospedado |
| 2 | Crear entorno `fel-test` + 4 secretos (+ variables opcionales) | Propietario | 10 min | las fases automáticas |
| 3 | Run workflow `todo` + aprobar (1 aprobación) | Propietario | 2 min + ≈ 10 min de ejecución | fases 1–5 (W0, cadena, Auth, funciones, validación, sondas) |
| 4 | Plantillas de correo de Auth y SMTP (solo si se prueban recuperación/invitación) | Propietario | 5–10 min | W6B hospedado |
| 5 | Crear 2–3 cuentas de prueba y recorrer login+TOTP | Propietario | 20 min | cierre de R1 (con M-W) |
| 6 | Pasos de `digifact-test.yml` (ya existen; 1 aprobación por paso) | Propietario | 5 aprobaciones ≈ 15 min | evidencia real de Digifact TEST, anulación |
| 7 | Resend: cuenta, dominio, DNS, API key, webhook, buzones | Propietario | 30–60 min + propagación DNS | correo comercial (TEST) |
| 8 | CORE real: registrar clave pública, activar módulo | Propietario, **con autorización expresa** | 15 min | integración real |
| 9 | Pausar/eliminar el proyecto y revocar el token | Propietario | 3 min | limpieza |
**Mínimo para quedar con TODO lo automatizable validado: 3 intervenciones (filas 1–3, ≈ 25 min).** Las demás son opcionales y por fase.

## Optimización de recursos (medida)
Medición local y simulada (`deno run -A tests/medir_consultas_flujo.ts`; cuenta **peticiones** a la Data API y a Auth, no milisegundos ni egress de Supabase): flujo login+TOTP → estado de «Nueva factura» → guardar → leer → lista.
| Paso | Antes | Después |
|---|---|---|
| login + TOTP | 8 | 8 |
| `/api/estado` | **5** (`empresa_contexto` ×3) | **3** |
| guardar documento | 8 | 8 |
| leer documento | 3 | 3 |
| lista | 2 | 2 |
| **Total** | **26** | **24** |
Decisión: **UNA mejora justificada** — `empresa_contexto` se pide una sola vez por petición (memo por contexto de petición en `puerto_datos.ts`; una escritura de la misma petición la invalida; rutas sensibles siguen comprobando la sesión viva al inicio). Sin desperdicio justificable: `mi_persona` (1 por petición con Auth, por diseño de revocación inmediata; 5 de 24), la delegación a `nexa-sys` (una consulta de empresa por paso con `ttlEmpresaMs=0`, ya probado con caché opcional), la verificación de concesión de CORE y el arrendamiento (probados con 0 consultas redundantes en ráfaga; `core_modulo_test`). Cifras de latencia: solo en hospedado.

## Hallazgos de esta preparación (resueltos o declarados)
1. **mig32** va DESPUÉS de M-E (ahora lo exige `requiere`); `nexa_sys` ejecuta `fel_sys_digifact_anulacion_{iniciar,cerrar}`, `nexa_app` solo LEE la tabla; `prueba-32.sql` (3 mutaciones detectadas); delegable con actor del `sub` del JWT.
2. **Defecto real encontrado y corregido**: `fel_sys_digifact_aplicar` (certificar) se llamaba por SQL directo y `nexa_app` NO lo ejecuta (M-K/M-E) ⇒ en hospedado la certificación fallaría al aplicar; ahora va por `rpc` (delegado a `nexa-sys`).
3. **Plazo de anulación** entra en la cadena tras M-R (parámetros internos; `prueba-parametros` los admite).
4. **Declarado, sin cambio**: `nexa_sys` tiene privilegios de tabla (M-V1) pero SIN política RLS ⇒ vería 0 filas; hoy no los usa (todo por funciones DEFINER). Supabase guarda los secretos de funciones **por proyecto** y inyecta `SUPABASE_SERVICE_ROLE_KEY` a toda función: la separación `nexa-api`/`nexa-sys` es de código y de rol de base, no de almacén de secretos (riesgo residual a revisar en W5). La auditoría de Digifact por `fel_auditar` en modo con token guarda `datos` como cadena JSON (la prueba PG real `certificar_desde_app_test` ya fallaba antes; no afecta a Auth, que audita con JWT).
5. `ensayo-1e.sh` ahora usa la cadena vigente; `prueba-rol-app` y `prueba-rls-sesion-viva` se ajustaron para el estado final de la cadena (M-Y/M-CORE añaden funciones y tablas cerradas).
