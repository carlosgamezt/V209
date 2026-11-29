// PRUEBA DE NAVEGADOR de la demostracion que corre ENTERA en el navegador (dist-navegador/), servida por un servidor ESTATICO sin backend (servir_estatico.py: solo archivos).
// Recorre (PC 1100 y movil 390): login (ana/demo1234), crear cliente, nueva factura con items, vista previa, guardar, revisar, enviar con el proveedor simulado (exito), PDF y XML, anular,
// lector de codigos de barras (rafaga de teclas), logotipo (PNG), destinatarios de prueba y correo simulado a Gmail/Outlook/Yahoo/dominio empresarial en TEST (sin lista = rechazo; con lista = ok) y en
// «produccion simulada» (sin lista), recarga (memoria: se pierde todo; ?persistir=1: se conserva), aislamiento del contexto de peticion bajo concurrencia, y que NINGUNA peticion salga a otro origen
// ni llegue a /api/ del servidor estatico.   Uso: node e2e_navegador.cjs [carpeta-de-capturas]   (FEL_DIST=ruta · FEL_DEMO_URL=http://... para usar un servidor ya levantado)
const { spawn } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert/strict");
const { chromium } = require("playwright");
const { esperarNueva, elegirReceptor, receptorNuevo } = require("../../tests/ayudas_nueva.cjs");
const DIST = path.resolve(process.env.FEL_DIST ?? path.join(__dirname, "../../../dist-navegador")), REG = path.join(os.tmpdir(), `fel-estatico-${process.pid}.log`);
const capturas = process.argv[2] ? path.resolve(process.argv[2]) : null; if (capturas) fs.mkdirSync(capturas, { recursive: true });

function arrancarEstatico() {
  if (process.env.FEL_DEMO_URL) return Promise.resolve({ url: process.env.FEL_DEMO_URL.replace(/\/$/, ""), parar() {}, registrado: null });
  fs.writeFileSync(REG, "");
  const h = spawn("python3", [path.join(__dirname, "../servir_estatico.py"), DIST, "0"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_ESTATICO_REGISTRO: REG } });
  return new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => { h.kill(); mal(new Error("servidor estatico no arranco: " + s)); }, 15000); h.stdout.on("data", (d) => { s += d; const m = /ESCUCHANDO (\d+)/.exec(s); if (m) { clearTimeout(t); ok({ url: `http://127.0.0.1:${m[1]}`, parar() { h.kill(); }, registrado: () => fs.readFileSync(REG, "utf8").split("\n").filter(Boolean) }); } }); h.on("error", mal); });
}
const hasta = async (cond, msg, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`tiempo agotado: ${msg}`); };

(async () => {
  const srv = await arrancarEstatico(), nav = await chromium.launch(), errores = [], externos = [], resumen = [];
  const BASE = srv.url, ok = (m) => { resumen.push(m); console.log("  ✓ " + m); };
  // contexto: bloquea Y registra cualquier solicitud que no sea al servidor estatico; las fuentes ya NO se bloquean (son propias)
  const ctx = async (w, h, extra = {}) => {
    const movil = w < 900; const c = await nav.newContext({ viewport: { width: w, height: h }, hasTouch: movil, ...(movil ? { isMobile: true } : {}), acceptDownloads: true, locale: "es-GT", ...extra });
    await c.route("**/*", (r) => { const u = r.request().url(); if (u.startsWith(BASE + "/") || u.startsWith("data:") || u.startsWith("blob:")) return r.continue(); externos.push(u); return r.abort(); });
    const p = await c.newPage(); if (process.env.FEL_E2E_CPU) await (await c.newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.FEL_E2E_CPU) });   // p. ej. 4 = CPU 4 veces mas lenta
    p.on("pageerror", (e) => errores.push(`${w}: pageerror ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errores.push(`${w}: console ${m.text()}`); });
    return { c, p };
  };
  const toast = (p, t) => p.waitForSelector(`#toasts >> text=${t}`, { timeout: 15000 });
  const entrar = async (p, u = "ana", clave = "demo1234", url = BASE) => { await p.goto(url); await p.waitForSelector("#login-usuario", { timeout: 90000 }); await p.selectOption("#login-usuario", u); await p.fill("#login-clave", clave); await p.click("#login-entrar"); };
  const sinDesborde = async (p, donde) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde}: ${a} > ${v}`); };
  const foto = async (p, n) => { if (capturas) await p.screenshot({ path: path.join(capturas, n), fullPage: false }); };
  const api = (p, metodo, ruta, cuerpo) => p.evaluate(async ([m, r, b]) => { const x = await fetch(r, { method: m, headers: { "x-demo": "1", "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await x.json(); } catch { /* sin cuerpo */ } return { status: x.status, j }; }, [metodo, ruta, cuerpo]);
  const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
  const imagenPng = (p, w, h, color) => p.evaluate(async ([w, h, c]) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d"); g.fillStyle = c; g.fillRect(0, 0, w, h); g.fillStyle = "#fff"; g.fillRect(w / 4, h / 4, w / 2, h / 2); const b = await new Promise((ok) => cv.toBlob(ok, "image/png")); return Array.from(new Uint8Array(await b.arrayBuffer())); }, [w, h, color]).then((a) => Buffer.from(a));
  // documento certificado en SIMULACION por la API con la sesion del navegador
  const certificadoApi = async (p, n) => (await p.evaluate(async (n) => {
    const J = { "x-demo": "1", "content-type": "application/json" }, get = async (r) => (await fetch(r, { headers: J })).json(), post = async (r, b) => (await fetch(r, { method: "POST", headers: J, body: JSON.stringify(b) })).json();
    const est = await get("/api/estado"), cli = est.clientes.find((c) => c.nombre.startsWith("Comercial")), es = est.establecimientos[0], f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
    const d = await post("/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: f, lineas: [{ descripcion: "Servicio de prueba", cantidad: "2", precio_unitario: "100" }] });
    await post(`/api/documentos/${d.documento.id}/estado`, { estado: "revisado", version: d.documento.version });
    const c = await post(`/api/documentos/${d.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave: `clave-nav-${n}-${Date.now()}` });
    if (c.documento?.estado_fiscal !== "certificado") throw new Error("no se certifico: " + JSON.stringify(c).slice(0, 200));
    return d.documento.id;
  }, n));

  try {
    for (const [w, h] of [[1100, 800], [390, 844]]) {
      const donde = `${w}px`, { c, p } = await ctx(w, h);
      // ===== 0. arranque: la pagina carga sin backend, con el rotulo SIMULADO visible y la base lista en el navegador
      const t0 = Date.now(); await p.goto(BASE); await p.waitForSelector("#login-usuario", { timeout: 90000 });
      assert.match(await p.locator(".banda-simulado").innerText(), /SIMULADO - SIN VALOR FISCAL/, `${donde}: rotulo SIMULADO en el login`);
      const est0 = await p.evaluate(() => window.__felNav.estado()); assert.equal(est0.fase, "listo"); assert.equal(est0.modo, "memoria"); assert.match(est0.correo, /SIMULADO/, "correo simulado");
      ok(`${donde}: arranque en ${Date.now() - t0} ms · base PGlite lista en el navegador (modo ${est0.modo}) · «${est0.correo}»`);
      assert.equal(await p.evaluate(() => /fel_sid/.test(document.cookie)), false, "la cookie logica no esta en document.cookie"); await foto(p, `login-${w}.png`);

      // ===== 1. login: error y acierto (cookie logica reinyectada por el puente)
      await entrar(p, "ana", "incorrecta"); await p.waitForSelector("text=Usuario o contraseña incorrectos.");
      await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo"); assert.equal(await p.locator("#usuario-actual").innerText(), "Ana Torres");
      assert.match(await p.locator("body").innerText(), /SIMULADO/, "rotulo SIMULADO visible con la sesion iniciada"); await sinDesborde(p, `facturas ${donde}`);
      ok(`${donde}: login ana/demo1234 (error de clave y acierto)`);

      // ===== 2. crear cliente (pantalla Clientes)
      await p.goto(`${BASE}/#/clientes`); await p.waitForSelector("#nuevo-cliente"); await p.click("#nuevo-cliente"); await p.fill('input[aria-label="Identificación del cliente"]', "7770001-9"); await p.fill('input[aria-label="Nombre del cliente"]', `Cliente de navegador ${w} (ficticio)`); await p.click("#guardar-cliente"); await toast(p, "Cliente creado");
      await p.fill('input[aria-label="Buscar clientes"]', `navegador ${w}`); await p.waitForSelector("[data-cliente]"); assert.equal(await p.locator("[data-cliente]").count(), 1); ok(`${donde}: cliente creado y encontrado`);

      // ===== 3. nueva factura con items, vista previa, guardar
      await p.goto(`${BASE}/#/nueva`); await esperarNueva(p); await elegirReceptor(p, /Comercial Los Pinos/);
      const est = await p.locator('select[aria-label="Establecimiento"] option', { hasText: "Casa matriz" }).getAttribute("value"); await p.selectOption('select[aria-label="Establecimiento"]', est);
      for (const [d, ca, pr] of [["Supervisión de obra", "2", "500"], ["Asesoría técnica", "3", "250.50"], ["Material de construcción", "1.5", "33.33"]]) { await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.fill('.hoja-item [aria-label="Descripción"]', d); await p.fill('.hoja-item [aria-label="Cantidad"]', ca); await p.fill('.hoja-item [aria-label="Precio unitario (Q)"]', pr); await p.click("#ed-guardar"); await p.waitForSelector(".hoja-item", { state: "detached" }); }
      await p.waitForSelector('.tot-base:has-text("1,801.495")'); await sinDesborde(p, `nueva factura ${donde}`); await foto(p, `nueva-${w}.png`);
      await p.click("#guardar"); await p.waitForURL(/#\/f\/[0-9a-f-]{36}$/); await p.waitForSelector(".doc-cab"); const idDoc = p.url().split("/").pop();
      const previa = (await p.locator("#ver-previa").count()) ? "#ver-previa" : "#mi-previa"; await p.click(previa); await p.waitForSelector('[data-vista="previa"]');
      const tv = await p.locator('[data-vista="previa"]').innerText(); assert.match(tv, /SIMULADO - SIN VALOR FISCAL/); assert.match(tv, /Supervisión de obra/); await foto(p, `previa-${w}.png`); await p.keyboard.press("Escape");
      ok(`${donde}: factura con 3 ítems, total correcto, vista previa y guardado`);

      // ===== 4. revisar y enviar con el proveedor simulado (exito); PDF y XML; anular
      await p.click("text=Marcar como revisado"); await toast(p, "Marcado como revisado");
      await p.selectOption("#canal-certificacion", "mock"); await p.selectOption('select[aria-label="Comportamiento del proveedor simulado"]', "exito"); await p.click("#enviar"); await p.waitForSelector('[data-estado="certificado"]');
      assert.match(await p.locator('[data-estado="certificado"]').innerText(), /SIM-/); ok(`${donde}: enviado al proveedor simulado (éxito) → certificado SIM-…`);
      for (const tipo of ["xml", "pdf"]) {
        const [d] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }), p.click(`[data-archivo="${tipo}"]`)]); const buf = fs.readFileSync(await d.path()); const txt = buf.toString("latin1");
        assert.match(txt, /SIMULADO - SIN VALOR FISCAL/, `${tipo} marcado SIMULADO`); assert.match(d.suggestedFilename(), /^SIMULADO-/); if (tipo === "pdf") assert.equal(buf.slice(0, 5).toString(), "%PDF-"); else assert.match(txt, /<\?xml|<dte|<\w+/i);
      }
      ok(`${donde}: descarga de PDF (%PDF-) y XML, ambos marcados SIMULADO`);
      // anulacion (el boton aparece en documentos certificados por canales con anulacion; en el proveedor generico se usa el flujo de anulacion simulada si existe)
      if (await p.locator("#anular").count()) { await p.click("#anular"); await p.fill('textarea[aria-label="Motivo de la anulación"]', "Error en los datos del receptor"); await p.fill('input[aria-label="Escribe ANULAR para confirmar"]', "ANULAR"); await p.click("#anular-confirmar"); await toast(p, "anulado"); await p.waitForSelector(".doc-cab .tag >> text=Anulado"); ok(`${donde}: anulación simulada (proveedor genérico)`); }
      else { ok(`${donde}: (el proveedor genérico no ofrece anular; se anula un documento del canal Digifact simulado a continuación)`); }
      const idB = await certificadoApi(p, `anula-${w}`); await p.goto(`${BASE}/#/f/${idB}`); await p.waitForSelector("#anular"); await p.click("#anular"); await p.waitForSelector(".anu-dialogo");
      await p.fill('textarea[aria-label="Motivo de la anulación"]', "Error en los datos del receptor"); await p.fill('input[aria-label="Escribe ANULAR para confirmar"]', "ANULAR"); await p.click("#anular-confirmar"); await toast(p, "anulado"); await p.waitForSelector(".doc-cab .tag >> text=Anulado");
      ok(`${donde}: anulación simulada (Digifact simulado) → Anulado`);

      // ===== 5. lector de codigos de barras (rafaga de teclas)
      for (const [cod, desc, precio] of [[`LB${w}1`, `Lápiz escaneable ${w}`, "5.00"], [`LB${w}2`, `Borrador escaneable ${w}`, "3.25"]]) assert.equal((await api(p, "POST", "/api/conceptos", { codigo: cod, descripcion: desc, tipo: "bien", unidad_medida: "UNI", precio_unitario: precio })).status, 200);
      await p.goto(`${BASE}/#/nueva`); await esperarNueva(p); await p.waitForSelector("#agregar-item"); await p.evaluate(() => document.activeElement?.blur());
      const lineas = () => p.locator(".it[data-linea]"), escanear = async (cod) => { await p.keyboard.type(cod, { delay: 5 }); await p.keyboard.press("Enter"); };
      await escanear(`LB${w}1`); await toast(p, "cantidad 1"); await escanear(`LB${w}1`); await toast(p, "cantidad 2"); await escanear(`LB${w}2`); await toast(p, "Borrador escaneable");
      assert.equal(await lineas().count(), 2); assert.match(await lineas().first().locator(".it-s").innerText(), /^2 × Q\s?5\.00/); await escanear("NOEXISTE999"); await toast(p, "no encontrado"); assert.equal(await lineas().count(), 2);
      ok(`${donde}: lector de códigos de barras (ráfaga de teclas: agrega, suma 1, segunda línea, código inexistente)`);

      // ===== 6. logotipo (PNG de prueba) — la imagen /api/empresa/logotipo la sirve el Service Worker relevando a la pagina
      await hasta(() => p.evaluate(() => !!navigator.serviceWorker.controller), "el Service Worker controla la pagina");
      await p.goto(`${BASE}/#/config`); await p.waitForSelector('[data-panel="logotipo"]'); const png = await imagenPng(p, 64, 48, "#4654F5");
      await p.setInputFiles("#logo-archivo", { name: "mi-logo.png", mimeType: "image/png", buffer: png }); await p.waitForSelector("#logo-nuevo"); await p.click("#logo-guardar"); await p.waitForSelector("#toasts >> text=Logotipo guardado");
      await p.waitForSelector("#logo-actual"); await hasta(() => p.locator("#logo-actual").evaluate((i) => i.complete && i.naturalWidth === 64).catch(() => false), "el <img> del logotipo se descargó (Service Worker → Web Worker) y se decodificó");
      assert.match(await p.locator("#logo-actual").getAttribute("src"), /^\/api\/empresa\/logotipo\?v=[0-9a-f]{64}$/); await foto(p, `logotipo-${w}.png`);
      ok(`${donde}: logotipo PNG subido; el <img src="/api/empresa/logotipo"> carga vía Service Worker`);
      const sinSW = await p.evaluate(async () => { const r = await fetch("/api/empresa/logotipo/estado", { headers: { "x-demo": "1" } }); return (await r.json()).existe; }); assert.equal(sinSW, true);

      // ===== 7. correo simulado: TEST (sin lista = rechazo; con lista = ok) y «produccion simulada» (sin lista)
      const a0 = await certificadoApi(p, `c0-${w}`), a1 = await certificadoApi(p, `c1-${w}`), a2 = await certificadoApi(p, `c2-${w}`), a3 = await certificadoApi(p, `c3-${w}`), a4 = await certificadoApi(p, `c4-${w}`);
      const enviar = (id, destinatario) => api(p, "POST", `/api/documentos/${id}/correo`, { destinatario, clave: `clave-correo-${id.slice(0, 8)}-${Math.random().toString(16).slice(2)}-xxxxxxxx`, adjuntar_xml: false });
      const DESTINOS = { gmail: `yulisa5053.${w}@gmail.com`, outlook: `persona.${w}@outlook.com`, yahoo: `alguien.${w}@yahoo.com`, empresa: `compras.${w}@empresa-cliente.com` };
      const e0 = (await api(p, "GET", "/api/correo/estado")).j; assert.equal(e0.habilitado, true); assert.equal(e0.ambiente, "TEST"); assert.equal(e0.proveedor, "simulado");
      // modo por defecto (= FEL_CORREO=simulado del servidor Deno): cualquier dirección válida, sin lista
      { const r = await enviar(a0, `defecto.${w}@gmail.com`); assert.equal(r.status, 201, `${donde}: modo por defecto acepta cualquier dirección (${JSON.stringify(r.j)})`); }
      assert.equal(await p.evaluate(() => window.__felNav.ambienteCorreo("test")), "test");
      for (const [k, d] of Object.entries(DESTINOS)) { const r = await enviar(a1, d); assert.equal(r.status, 403, `${donde}: TEST sin lista rechaza ${k} (${JSON.stringify(r.j)})`); assert.match(r.j.mensaje, /Ambiente de pruebas/); }
      ok(`${donde}: TEST sin lista → Gmail, Outlook, Yahoo y dominio empresarial rechazados (403, «Ambiente de pruebas…»)`);
      // por la pantalla: Configuracion → Correo → destinatarios de prueba (exactos y @dominio)
      await p.goto(`${BASE}/#/config`); await p.waitForSelector('[data-tab="correo"]'); await p.click('[data-tab="correo"]'); await p.waitForSelector('[data-panel="destinatarios-prueba"]');
      for (const d of [DESTINOS.gmail, DESTINOS.outlook, DESTINOS.yahoo, "@empresa-cliente.com"]) { await p.fill("#dest-prueba-nuevo", d); await p.click("#dest-prueba-agregar"); await p.waitForSelector(`[data-destinatario="${d.toLowerCase()}"]`); }
      // envio por la pantalla (Gmail) y reenvio con la palabra REENVIAR
      await p.goto(`${BASE}/#/f/${a1}`); await p.waitForSelector('[data-panel="correo"]', { state: "visible" }); await p.locator("#emitido-correo-btn:not([disabled])").waitFor({ timeout: 15000 }); await p.click("#emitido-correo-btn"); await p.waitForSelector("#correo-destinatario:focus");
      await p.fill("#correo-destinatario", DESTINOS.gmail); await p.click("#correo-enviar"); await toast(p, "aceptado por el proveedor"); await p.waitForSelector('.correo-fila[data-estado="aceptado"]');
      const tc = await p.locator('[data-panel="correo"]').innerText(); assert.match(tc, /Aceptado por el proveedor/); assert.ok(tc.includes(DESTINOS.gmail)); assert.ok(!/Entregado/.test(tc), "no se afirma entrega"); await sinDesborde(p, `correo ${donde}`); await foto(p, `correo-${w}.png`);
      await p.fill("#correo-destinatario", DESTINOS.gmail); await p.click("#correo-reenviar"); await p.fill("#correo-palabra", "REENVIAR"); await p.click("#correo-reenviar-ok"); await p.waitForSelector(".correo-fila:nth-child(2)", { timeout: 8000 }).catch(async (e) => { throw new Error("sin 2.ª fila; errores en pantalla: " + await p.locator(".err, #toasts").allInnerTexts() + " · panel: " + (await p.locator('[data-panel="correo"]').innerText()).slice(0, 600)); }); assert.equal(await p.locator(".correo-fila").count(), 2);
      ok(`${donde}: TEST con lista → Gmail por la pantalla (aceptado, no «entregado») y reenvío con REENVIAR`);
      for (const [id, k] of [[a2, "outlook"], [a3, "yahoo"], [a4, "empresa"]]) { const r = await enviar(id, DESTINOS[k]); assert.equal(r.status, 201, `${donde}: TEST con lista acepta ${k} (${JSON.stringify(r.j)})`); }
      ok(`${donde}: TEST con lista → Outlook, Yahoo y dominio empresarial (@dominio) aceptados (correo simulado)`);
      // «produccion simulada»: sin lista, cualquier direccion valida (el limite de 10 envios por minuto y persona del servicio sigue vigente: se espera a que pase la ventana)
      await p.waitForTimeout(61000);
      assert.equal(await p.evaluate(() => window.__felNav.ambienteCorreo("produccion")), "produccion"); assert.equal((await api(p, "GET", "/api/correo/estado")).j.ambiente, "PRODUCCION");
      const b1 = await certificadoApi(p, `p1-${w}`), b2 = await certificadoApi(p, `p2-${w}`), b3 = await certificadoApi(p, `p3-${w}`), b4 = await certificadoApi(p, `p4-${w}`);
      const NUEVOS = { gmail: `otra.${w}@gmail.com`, outlook: `otra.${w}@hotmail.com`, yahoo: `otra.${w}@yahoo.es`, empresa: `info.${w}@otra-empresa.com.gt` };
      for (const [id, k] of [[b1, "gmail"], [b2, "outlook"], [b3, "yahoo"], [b4, "empresa"]]) { const r = await enviar(id, NUEVOS[k]); assert.equal(r.status, 201, `${donde}: producción simulada acepta ${k} SIN lista (${JSON.stringify(r.j)})`); }
      assert.equal((await enviar(b1, "no-es-correo")).status, 400); assert.equal(await p.evaluate(() => window.__felNav.ambienteCorreo("test")), "test");
      assert.equal((await enviar(b2, `fuera.${w}@gmail.com`)).status, 403, "de vuelta en TEST se rechaza otra vez");
      ok(`${donde}: producción simulada → Gmail, Outlook, Yahoo y empresarial SIN lista aceptados; formato inválido 400; de vuelta a TEST se rechaza`);

      // ===== 8. concurrencia: el contexto de peticion (AsyncLocalStorage) no se mezcla entre sesiones (cola + shim)
      if (w === 1100) {
        const entrarBajo = async (u) => { const r = await p.evaluate(([u]) => window.__felNav.pedir({ method: "POST", ruta: "/api/sesion/entrar", headers: { "content-type": "application/json", "x-demo": "1" }, body: JSON.stringify({ usuario: u, clave: "demo1234" }), cookie: "" }), [u]); assert.equal(r.status, 200, `entra ${u}`); return /fel_sid=([0-9a-f]{64})/.exec(r.setCookie[0])[1]; };
        const sid = { ana: await entrarBajo("ana"), luis: await entrarBajo("luis"), pedro: await entrarBajo("pedro"), marta: await entrarBajo("marta") }, orden = Object.keys(sid);
        const resp = await p.evaluate(async ([sid, orden]) => { const l = []; for (let i = 0; i < 80; i++) { const u = orden[i % orden.length], ruta = i % 2 ? "/api/sesion" : "/api/estado"; l.push(window.__felNav.pedir({ ruta, headers: { "x-demo": "1" }, cookie: `fel_sid=${sid[u]}` }).then((r) => ({ u, ruta, status: r.status, t: r.texto }))); } return await Promise.all(l); }, [sid, orden]);
        const nombres = { ana: "Ana Torres", luis: "Luis", marta: "Marta Ruiz", pedro: "Pedro Díaz" };
        for (const r of resp) { assert.equal(r.status, 200, `${r.u} ${r.ruta}`); const j = JSON.parse(r.t); if (r.ruta === "/api/sesion") { assert.equal(j.usuario, r.u, "la sesión devuelta es la de la cookie enviada (sin mezcla de contexto)"); assert.match(j.nombre, new RegExp(nombres[r.u])); } else assert.ok(Array.isArray(j.clientes)); }
        ok(`${donde}: 80 peticiones simultáneas con 4 sesiones distintas → cada respuesta corresponde a SU sesión (cola + AsyncLocalStorage correcto)`);
      }

      // ===== 9. recarga en MEMORIA: se pierde todo (documentos, clientes, sesion)
      const antes = (await api(p, "GET", "/api/documentos")).j; assert.ok((antes.documentos ?? antes).length >= 1);
      await p.goto(BASE); await p.reload(); await p.waitForSelector("#login-usuario", { timeout: 90000 }); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
      const despues = (await api(p, "GET", "/api/documentos")).j; assert.equal((despues.documentos ?? despues).length, 0, "tras recargar (memoria) no queda ningún documento");
      ok(`${donde}: recarga en memoria → vuelve al login y la base vuelve a los datos de ejemplo (sin documentos)`);
      // sin peticiones externas en esta pestaña
      assert.deepEqual(await p.evaluate(() => window.__felNav.estado().bloqueados), [], "el puente no bloqueó ningún fetch externo"); await c.close();
    }

    // ===== 10. persistencia opcional (IndexedDB): ?persistir=1 conserva datos y sesion tras recargar; ?reiniciar=1 borra
    {
      const { c, p } = await ctx(1100, 800); await p.goto(`${BASE}/?persistir=1`); await p.waitForSelector("#login-usuario", { timeout: 90000 }); assert.equal((await p.evaluate(() => window.__felNav.estado())).modo, "idb");
      assert.equal(new URL(p.url()).search, "", "el parámetro se retira de la barra"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
      const idP = await certificadoApi(p, "persist"); assert.ok(idP); await p.reload(); await p.waitForSelector(".cab-demo", { timeout: 90000 });   // sin pedir login: cookie logica en localStorage + sesion en la base guardada
      assert.equal((await p.evaluate(() => window.__felNav.estado())).modo, "idb"); const lista = (await api(p, "GET", "/api/documentos")).j; assert.equal((lista.documentos ?? lista).length, 1, "el documento sobrevive a la recarga");
      ok("persistencia IndexedDB: tras recargar sigue la sesión y el documento certificado");
      const p2 = await c.newPage(); await p2.goto(BASE); await p2.waitForSelector(".cab-demo, #login-usuario", { timeout: 90000 }); assert.equal((await p2.evaluate(() => window.__felNav.estado())).modo, "memoria", "segunda pestaña con los datos guardados en uso: trabaja en memoria (candado)"); await p2.close();
      ok("segunda pestaña mientras la primera usa IndexedDB → memoria (candado Web Locks; sin corrupción)");
      await p.goto(`${BASE}/?reiniciar=1`); await p.waitForSelector("#login-usuario", { timeout: 90000 }); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
      const l2 = (await api(p, "GET", "/api/documentos")).j; assert.equal((l2.documentos ?? l2).length, 0, "?reiniciar=1 borró lo guardado"); ok("?reiniciar=1 borra la base guardada");
      await p.goto(`${BASE}/?persistir=0`); await p.waitForSelector("#login-usuario", { timeout: 90000 }); assert.equal((await p.evaluate(() => window.__felNav.estado())).modo, "memoria"); await c.close();
    }

    // ===== 11. SIN red: ni una peticion a otro origen y ninguna a /api/ del servidor estatico
    assert.deepEqual(externos, [], "ninguna petición salió a un origen distinto del servidor estático: " + externos.join(", "));
    if (srv.registrado) { const apis = srv.registrado().filter((l) => /^\w+ \/api\//.test(l)); assert.deepEqual(apis, [], "ninguna petición /api/ llegó al servidor estático: " + apis.slice(0, 5).join(" | ")); ok(`red: 0 peticiones externas; 0 a /api/ del servidor estático (${srv.registrado().length} solicitudes estáticas en total)`); }
    assert.deepEqual(errores, [], "errores de página/consola:\n" + errores.join("\n"));
    console.log(`\nPRUEBA DE NAVEGADOR (dist-navegador): ${resumen.length} comprobaciones en verde, sin errores de consola.`);
  } finally { await nav.close(); srv.parar(); try { fs.unlinkSync(REG); } catch { /* ignorado */ } }
})().catch((e) => { console.error("\nFALLÓ:", e.stack || e); process.exit(1); });
