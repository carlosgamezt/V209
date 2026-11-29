# NEXA FEL · demostración EN EL NAVEGADOR (simulada, sin servidor y sin Supabase)

Abre en Chrome (Android o PC) con un enlace de Cloudflare Pages. **Todo corre dentro de la pestaña**: la API real de la demostración (`src/api.ts`, orquestador, proveedor simulado, correo simulado, logotipo, PDF…) sobre **PostgreSQL real en WebAssembly (PGlite 0.2.17, la misma versión que el servidor Deno)** dentro de un Web Worker. La interfaz de `web/` es la misma, sin cambios de diseño.
Todo es **SIMULADO – SIN VALOR FISCAL**: no hay SAT, ni certificador, ni correo real, ni credenciales.

```
bash fel/tools/construir-demo-navegador.sh            # construye fel/dist-navegador/
bash fel/tools/construir-demo-navegador.sh --probar   # además ejecuta la prueba de navegador (≈ 6 min)
python3 fel/demo-facturacion/navegador/servir_estatico.py fel/dist-navegador 8899   # servidor estático SIN backend (aplica _headers)
```

## Cómo funciona

| Pieza | Archivo | Qué hace |
|---|---|---|
| Web Worker | `worker.ts` → `assets/worker-HASH.js` | Equivale a `servidor.ts` (modo local con login) sin `Deno.serve`: crea la base, siembra, registra las cuentas de demostración y atiende peticiones por `postMessage` **una a una (cola)**. |
| Base de datos | `bd_navegador.ts` | Igual que `src/bd_memoria.ts` pero con las migraciones **embebidas como cadenas** (`virtual:sql-embebido`). |
| Puente | `puente.js` | Script clásico que se carga antes de los módulos: arranca el worker, **reemplaza `window.fetch` solo para `/api/*`**, guarda la cookie lógica y rechaza cualquier fetch a otro origen. |
| Service Worker | `sw.js` | (1) releva a la página las peticiones `/api/*` que no son `fetch()` (p. ej. `<img src="/api/empresa/logotipo">`); (2) caché de lo estático (reabre sin descargar y sin conexión); (3) nunca guarda `/api/*`. |
| Construcción | `build.mjs` (esbuild) | Empaqueta, embebe SQL, copia `web/` y `app/` sin tocarlos, adapta una **copia** de `index.html`, aplica controles (tamaños, secretos, referencias externas). |

El worker usa **solo lo imprescindible de la plataforma**; nada de Deno/Node queda sin sustituir (esbuild falla si aparece otro `node:*`).

## Decisiones (a–g)

**(a) APIs de Deno/Node.** `node:async_hooks` → `shims/async_hooks.js`; `Deno.env` → `shims/deno.js` (entorno fijo, **sin secretos**: `FEL_CORREO=simulado`); `Buffer` → paquete `buffer` 6.0.3 (inyectado por esbuild); `node:url` → `shims/url.js`; `npm:postgres` → `shims/postgres.js` (lanza error: no hay PostgreSQL remoto); `Deno.readTextFile` no se usa (SQL embebido); `crypto.subtle`/`randomUUID` son nativos (PBKDF2 del login incluido). El agente local (`agente_demo`, `node:crypto`) **no se incluye**: es del canal asistido, no de esta demostración.
*AsyncLocalStorage:* el navegador no lo tiene. El reemplazo mantiene una pila (`run` fija el almacén hasta que la promesa termina y lo restaura) y **solo es correcto si las peticiones no se intercalan**; por eso el worker las atiende **una a una con una cola** (`cola = cola.then(...)`). Probado: 80 peticiones simultáneas con 4 sesiones distintas devuelven cada una la identidad de SU cookie. Límite: una petición larga retiene a las demás (aceptable en una demostración de un solo usuario).
*Response/Set-Cookie:* los navegadores **eliminan `Set-Cookie`** de cualquier `new Response()`; `shims/response_cookies.js` lo conserva aparte para que el puente lo guarde.

**(b) Empaquetado y tamaños.** `esbuild` (devDependency fija, `package-lock.json`). Resultado medido: 64 archivos, 14,8 MiB; el mayor `postgres-*.wasm` 7,72 MiB (límite de Pages: 25 MiB por archivo, 20 000 archivos); `postgres-*.data` 5,15 MiB; worker 1,31 MiB (API + PGlite + SQL). Con compresión de Pages ≈ 4,6 MiB de descarga (gzip: wasm 2,6 · data 1,5 · worker 0,3). Carga **diferida**: wasm y datos solo se descargan en el worker, tras mostrar «Cargando la demostración…» con el avance. Los tres llevan **huella en el nombre** (`Cache-Control: immutable`) y el Service Worker los guarda: las visitas siguientes no descargan nada y funcionan sin conexión.

**(c) Sesión/login.** Se mantiene el login real de la demostración (`ana` / `demo1234`, las contraseñas visibles están permitidas porque todo es simulado). El worker devuelve `Set-Cookie: fel_sid=…`; el puente lo guarda en una **jarra lógica** y la reinyecta como cabecera `cookie` en cada petición interna (un worker no puede fijar cookies del navegador, y `Request` filtra la cabecera `cookie`, por eso se asigna `req.headers` directamente). La cookie nunca está en `document.cookie`. Las sesiones viven en la memoria del worker (modo memoria) o en la base guardada (modo IndexedDB).

**(d) Persistencia.** Por defecto **memoria**: al recargar o cerrar la pestaña **se pierde todo** (documentos, clientes, logotipo, destinatarios, sesión) y vuelve a los datos de ejemplo. Opcional **IndexedDB**: abre `…/?persistir=1` (se recuerda en ese navegador; `?persistir=0` lo apaga; `?reiniciar=1` borra lo guardado). Se conservan datos, sesión y cuentas; se pierde si el navegador borra los datos del sitio. Una **segunda pestaña** con los datos guardados en uso trabaja en memoria (candado Web Locks: sin corrupción). Si cambia la versión del esquema embebido, la base guardada se reinicia (son datos simulados). Cada navegador/perfil tiene SU base: **no se comparte entre dispositivos ni entre perfiles**.

**(e) Sin red.** El puente rechaza todo `fetch` a otro origen y la CSP lo impide (`connect-src 'self'`). La tipografía (Plus Jakarta Sans, OFL) está **autoalojada** (`navegador/fuentes/`): ya no se contacta a Google Fonts. El correo es **siempre el proveedor simulado**. El paquete contiene el código (inactivo) de Digifact/Resend, como el servidor Deno, pero sin variables de entorno quedan apagados y la CSP bloquearía su salida. La prueba comprueba 0 peticiones externas y 0 llegadas a `/api/` del servidor estático.
*Modos del correo* (todos simulados): por defecto = `FEL_CORREO=simulado` del servidor Deno (cualquier dirección válida, sin lista, «producción simulada»); `?correo=test` aplica la **regla única de destinatarios en ambiente TEST** (solo la lista de Configuración → Correo); `?correo=produccion` aplica la regla con ambiente PRODUCCION forzado (sin lista). En el producto real la base impide canales de producción; aquí es solo una simulación para demostrar ambas ramas.

**(f) Seguridad (CSP propia de esta variante, en `_headers`).**
`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.
Respecto a la CSP de `nube/pages/_headers`: se **añade** `'wasm-unsafe-eval'` (necesario para compilar PostgreSQL WASM; **no** `'unsafe-eval'`), `worker-src 'self'` y `manifest-src`; se **quita** Google Fonts. Además: `noindex, nofollow, noarchive` (cabecera + meta + `robots.txt` con `Disallow: /`), HSTS, COOP/CORP same-origin, `X-Frame-Options: DENY`. El rótulo «SIMULADO – SIN VALOR FISCAL» es el mismo de la interfaz (login, banda superior, PDF y XML). Sin credenciales reales: el build busca patrones de secretos y falla si los hay.

**(g) Acceso privado (propuesta; nada se crea ni se configura).** Cloudflare Pages no restringe por sí mismo. Opciones sin costo adicional, de menos a más estricta: (1) **vista previa de rama** (`--branch=demo-navegador`): URL con hash y alias de rama, no listada, con noindex — es «oculta», no «privada»: quien tenga el enlace entra; (2) **Cloudflare Access** (plan Zero Trust gratuito hasta 50 usuarios) sobre `*.nexa-fel-demo.pages.dev` desde el panel de Pages («Enable access policy»): exige iniciar sesión con correo (código único) de una lista; lo habilita el propietario; (3) no publicar y entregar el `dist-navegador` en un ZIP que se abre con un servidor estático local. Recomendado: 1 para probar y 2 antes de compartir el enlace.

## Publicar (pasos exactos; solo tú)
1. GitHub → Actions → **NEXA FEL · demostración en el navegador (manual)** → *Run workflow* en la rama deseada: deja «confirmar» vacío para solo construir y probar; revisa que termine en verde.
2. Para desplegar: vuelve a lanzarlo escribiendo `PUBLICAR-VISTA-PREVIA` en «confirmar» (rama de vista previa por omisión `demo-navegador`). El job espera tu aprobación en el entorno `demo-privada` y usa `DEMO_CLOUDFLARE_API_TOKEN`, `DEMO_CLOUDFLARE_ACCOUNT_ID` y `DEMO_PAGES_PROYECTO`; publica el artefacto ya probado y se niega si la rama es la de producción del proyecto.
3. La URL sale en el registro de Wrangler (`https://<hash>.nexa-fel-demo.pages.dev`; alias `https://demo-navegador.nexa-fel-demo.pages.dev`). Ábrela en Chrome; la primera carga descarga ≈ 4,6 MiB comprimidos.

## Pruebas
`pruebas/e2e_navegador.cjs` (PC 1100 y móvil 390, Chromium, servidor estático sin backend): login, cliente, factura con ítems, vista previa, guardar, revisar, enviar (simulado, éxito), PDF y XML, anulación, lector de códigos de barras, logotipo (vía Service Worker), destinatarios y correo (por defecto, TEST sin/con lista, producción simulada) a Gmail/Outlook/Yahoo/dominio empresarial, concurrencia, recarga (memoria), IndexedDB, y **0 peticiones externas**.
`pruebas/e2e_existentes.sh` reutiliza los `tests/e2e_*.cjs` existentes con `FEL_DEMO_URL` (parámetro opcional ya añadido a `arrancar()` de 13 e2e; sin la variable, nada cambia). Medido en Chromium: **`e2e_identificacion` pasa sin cambios**; los demás (receptor, movil, rediseno, vistas, paginacion, fecha_emision, correo_destinatarios, tipos) **no son aplicables tal cual** porque asumen un servidor compartido entre contextos (movil), interceptan `/api/` con `page.route` (receptor, correo_destinatarios: aquí `/api/` no sale a la red), usan `APIRequestContext` (paginacion), recargan la página tras iniciar sesión (correo_destinatarios; en memoria se pierde la sesión) o dependen de la tipografía (ver abajo); `e2e_tipos` no concluyó. Por eso se escribió `e2e_navegador.cjs`.

## Limitaciones y riesgos conocidos
- Requiere un navegador con Web Workers de módulo y WebAssembly: Chrome/Edge ≥ 80, Firefox ≥ 114, Safari ≥ 15. El consumo de memoria en teléfonos no se midió en esta sesión.
- La primera carga tarda (descarga ≈ 4,6 MiB + sembrar ≈ 2 s en un PC; más en móvil con datos). Si el Service Worker no controla la página, el logotipo se sirve con un respaldo (data URL).
- Los datos no se comparten entre dispositivos; el modo memoria se pierde al recargar (por diseño).
- No se probaron Firefox ni Safari/iOS en esta sesión (solo Chromium del sandbox); el riesgo principal en iOS es la memoria y `'wasm-unsafe-eval'` en Safari antiguos.
- Offline: tras una primera visita (≈ 8 s para que el Service Worker guarde los archivos grandes) la demostración vuelve a abrir sin conexión (comprobado: login en 1,9 s sin red).
- Hallazgo ajeno al puente: con la tipografía REAL (Plus Jakarta Sans) el Panel a 320 px desborda 2 tarjetas `.indicador`; los e2e existentes lo ocultan porque bloquean las fuentes (se comprobó: con la fuente bloqueada, 0 desbordes). Ocurre igual en la demostración con Google Fonts; no se tocó la interfaz.
- No es acceso privado por sí mismo (ver g).
