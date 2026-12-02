// PRUEBA DE NAVEGADOR de la demostracion que corre ENTERA en el navegador (dist-navegador/), servida por un servidor ESTATICO sin backend (servir_estatico.py: solo archivos).
// Recorre (PC 1100 y movil 390): login (ana/demo1234), crear cliente, nueva factura con items, vista previa, guardar, revisar, enviar con el proveedor simulado (exito), PDF y XML, anular,
// lector de codigos de barras (rafaga de teclas), logotipo (PNG), destinatarios de prueba y correo simulado a Gmail/Outlook/Yahoo/dominio empresarial en TEST (sin lista = rechazo; con lista = ok) y en
// «produccion simulada» (sin lista), recarga (memoria: se pierde todo; ?persistir=1: se conserva), aislamiento del contexto de peticion bajo concurrencia, y que NINGUNA peticion salga a otro origen
// ni llegue a /api/ del servidor estatico.   Uso: node e2e_navegador.cjs [carpeta-de-capturas]   (FEL_DIST=ruta · FEL_DEMO_URL=http://... para usar un servidor ya levantado)
// las acciones del documento viven en el menú «…» de la cabecera: se abre solo si la acción no está a la vista
// el detalle de Digifact (operaciones, XML, PDF original y anulación) está plegado tras «Ver detalle de Digifact»: se despliega solo si hace falta
const abrirDetalleDg = async (p, sel) => { await p.waitForSelector(`${sel}, #digifact-ver-detalle`, { state: "attached", timeout: 20000 }); if (!(await p.locator(sel).count())) await p.click("#digifact-ver-detalle"); await p.waitForSelector(sel, { state: "attached" }); };
const clicMenu = async (p, sel) => { if (!(await p.locator(sel).first().isVisible().catch(() => false))) await p.click("#menu-doc"); await p.click(sel); };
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
  // factura certificada por el servicio «Digifact TEST» (SIMULADO en la demo): es la que admite el envío posterior por Digifact (lleva autorización real de Digifact; las de «certificadoApi» son del certificador de ejemplo)
  const certificadoDigifactApi = async (p, n) => (await p.evaluate(async (n) => {
    const J = { "x-demo": "1", "content-type": "application/json" }, get = async (r) => (await fetch(r, { headers: J })).json(), post = async (r, b) => { const x = await fetch(r, { method: "POST", headers: J, body: JSON.stringify(b) }); return { s: x.status, j: await x.json() }; };
    const est = await get("/api/estado"), cli = est.clientes.find((c) => c.nombre.startsWith("Comercial")), es = est.establecimientos[0], f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
    const d = (await post("/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: f, lineas: [{ descripcion: "Servicio de prueba", cantidad: "2", precio_unitario: "100" }] })).j;
    const c = await post(`/api/documentos/${d.documento.id}/digifact/certificar-todo`, { version: d.documento.version, confirmacion: "CERTIFICAR-TEST" });
    if (c.s !== 200 || c.j.operacion?.estado !== "certificada") throw new Error("no se certifico en TEST simulado: " + JSON.stringify(c).slice(0, 200));
    return d.documento.id;
  }, n));

  try {
    for (const [w, h] of (process.env.FEL_SOLO ? [] : [[1100, 800], [390, 844]])) {   // FEL_SOLO=android: solo el caso Android (iteracion rapida)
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
      await p.waitForSelector('.tot-base:has-text("1,801.495")', { state: "attached" }); await sinDesborde(p, `nueva factura ${donde}`); await foto(p, `nueva-${w}.png`);
      await p.click("#guardar"); await p.waitForURL(/#\/f\/[0-9a-f-]{36}$/); await p.waitForSelector(".doc-cab"); const idDoc = p.url().split("/").pop();
      const previa = (await p.locator("#ver-previa").count()) ? "#ver-previa" : "#mi-previa"; await p.click(previa); await p.waitForSelector('[data-vista="previa"]');
      const tv = await p.locator('[data-vista="previa"]').innerText(); assert.match(tv, /SIMULADO - SIN VALOR FISCAL/); assert.match(tv, /Supervisión de obra/); await foto(p, `previa-${w}.png`); await p.keyboard.press("Escape");
      ok(`${donde}: factura con 3 ítems, total correcto, vista previa y guardado`);

      // ===== 4. revisar y certificar en TEST con Digifact SIMULADO (con Digifact TEST habilitado la demo ofrece «Certificar en TEST»); PDF y XML; anular
      await clicMenu(p, "#mi-revisar"); await toast(p, "Marcado como revisado");
      await p.waitForSelector("#certificar-test"); await p.click("#certificar-test"); await p.waitForSelector('[data-estado="certificado"]', { timeout: 60000 });
      assert.match(await p.locator("body").innerText(), /Certificado en PRUEBAS \(Digifact TEST\)/); ok(`${donde}: certificado con Digifact TEST simulado («Certificar en TEST»)`);
      for (const [sel, tipo] of [["#digifact-xml", "xml"], ["#digifact-pdf", "pdf"]]) {
        const [d] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }), (async () => { await abrirDetalleDg(p, sel); await p.click(sel); })()]); const buf = fs.readFileSync(await d.path()); const txt = buf.toString("latin1");
        assert.match(txt, /SIMULADO - SIN VALOR FISCAL/, `${tipo} marcado SIMULADO`); if (tipo === "pdf") assert.equal(buf.slice(0, 5).toString(), "%PDF-"); else assert.match(txt, /<\?xml/i);
      }
      ok(`${donde}: descarga de PDF (%PDF-) y XML, ambos marcados SIMULADO`);
      await abrirDetalleDg(p, "#digifact-anular"); await p.click("#digifact-anular"); await p.fill('textarea[aria-label="Motivo de la anulación"]', "Error en los datos del receptor"); await p.fill('input[aria-label="Escribe ANULAR para confirmar"]', "ANULAR"); await p.click("#anular-confirmar");
      await hasta(async () => /anulad/i.test((await api(p, "GET", `/api/documentos/${idDoc}`)).j.documento.estado_fiscal ?? ""), "el documento queda anulado", 30000); ok(`${donde}: anulación simulada en TEST → anulado`);
      // un documento certificado por el canal «Digifact (simulado)» de la API (sin pasar por TEST) también se anula desde su pantalla
      const idB = await certificadoApi(p, `anula-${w}`); await p.goto(`${BASE}/#/f/${idB}`); await p.waitForSelector("#anular", { state: "attached" }); await clicMenu(p, "#anular"); await p.waitForSelector(".anu-dialogo");
      await p.fill('textarea[aria-label="Motivo de la anulación"]', "Error en los datos del receptor"); await p.fill('input[aria-label="Escribe ANULAR para confirmar"]', "ANULAR"); await p.click("#anular-confirmar"); await toast(p, "anulado"); await p.waitForSelector(".doc-cab .tag >> text=Anulado");
      ok(`${donde}: anulación simulada (canal Digifact simulado de la API) → Anulado`);

      // ===== 5. lector de codigos de barras (rafaga de teclas)
      for (const [cod, desc, precio] of [[`LB${w}1`, `Lápiz escaneable ${w}`, "5.00"], [`LB${w}2`, `Borrador escaneable ${w}`, "3.25"]]) assert.equal((await api(p, "POST", "/api/conceptos", { codigo: cod, descripcion: desc, tipo: "bien", unidad_medida: "UNI", precio_unitario: precio })).status, 200);
      await p.goto(`${BASE}/#/nueva`); await esperarNueva(p); await p.waitForSelector("#agregar-item"); await p.evaluate(() => document.activeElement?.blur());
      const lineas = () => p.locator(".it[data-linea]"), escanear = async (cod) => { await p.keyboard.type(cod, { delay: 5 }); await p.keyboard.press("Enter"); };
      // agregar un producto ya NO muestra aviso de confirmación (decisión de interfaz): se espera la línea con su cantidad
      const cant = (i, n) => lineas().nth(i).locator(".it-s").filter({ hasText: new RegExp(`^${n} ×`) }).waitFor({ timeout: 15000 });
      await escanear(`LB${w}1`); await cant(0, 1); await escanear(`LB${w}1`); await cant(0, 2); await escanear(`LB${w}2`); await cant(1, 1);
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
      const a0 = await certificadoDigifactApi(p, `c0-${w}`), a1 = await certificadoDigifactApi(p, `c1-${w}`), a2 = await certificadoDigifactApi(p, `c2-${w}`), a3 = await certificadoDigifactApi(p, `c3-${w}`), a4 = await certificadoDigifactApi(p, `c4-${w}`);
      const enviar = (id, destinatario) => api(p, "POST", `/api/documentos/${id}/digifact/correo-posterior`, { destinatario });   // envío POSTERIOR por Digifact (adaptador SIMULADO de la demo; sin documentación oficial aún)
      const DESTINOS = { gmail: `yulisa5053.${w}@gmail.com`, outlook: `persona.${w}@outlook.com`, yahoo: `alguien.${w}@yahoo.com`, empresa: `compras.${w}@empresa-cliente.com` };
      const e0 = (await api(p, "GET", "/api/correo/estado")).j; assert.equal(e0.habilitado, false, "el módulo propio de correo (Resend) está APAGADO"); assert.equal(e0.ambiente, "PRODUCCION", "modo por defecto = comercial simulado (ambiente PRODUCCION de la regla)"); assert.equal(e0.proveedorEmpresa, "digifact", "único proveedor: Digifact"); assert.equal((await api(p, "GET", "/api/digifact/estado")).j.correoPosterior.disponible, true, "adaptador simulado del envío posterior");
      // modo por defecto (= FEL_CORREO=simulado del servidor Deno): cualquier dirección válida, sin lista
      { const r = await enviar(a0, `defecto.${w}@gmail.com`); assert.equal(r.status, 201, `${donde}: modo por defecto acepta cualquier dirección (${JSON.stringify(r.j)})`); }
      assert.equal(await p.evaluate(() => window.__felNav.ambienteCorreo("test")), "test"); assert.equal((await api(p, "GET", "/api/correo/estado")).j.ambiente, "TEST");
      for (const [k, d] of Object.entries(DESTINOS)) { const r = await enviar(a1, d); assert.equal(r.status, 409, `${donde}: TEST sin consentimiento pide confirmar ${k} (${JSON.stringify(r.j)})`); assert.equal(r.j.codigo, "consentimiento_requerido"); assert.match(r.j.mensaje, /Ambiente de pruebas/); assert.ok(!JSON.stringify(r.j).includes(d), "sin la dirección completa"); }
      ok(`${donde}: TEST sin consentimiento → Gmail, Outlook, Yahoo y dominio empresarial piden confirmación (409 CONSENTIMIENTO_REQUERIDO, «Ambiente de pruebas…», dirección enmascarada)`);
      // por la pantalla: Configuracion → Correo → destinatarios de prueba (exactos y @dominio)
      await p.goto(`${BASE}/#/config`); await p.waitForSelector('[data-tab="correo"]'); await p.click('[data-tab="correo"]'); await p.waitForSelector('[data-panel="destinatarios-prueba"]');
      for (const d of [DESTINOS.gmail, DESTINOS.outlook, DESTINOS.yahoo, "@empresa-cliente.com"]) { await p.fill("#dest-prueba-nuevo", d); await p.click("#dest-prueba-agregar"); await p.waitForSelector(`[data-destinatario="${d.toLowerCase()}"]`); }
      // envio por la pantalla (Gmail) y reenvio con la palabra REENVIAR
      await p.goto(`${BASE}/#/f/${a1}`); await p.waitForSelector("#digifact-correo-posterior", { timeout: 20000 }); assert.equal(await p.locator('[data-panel="correo"]').count(), 0, "no hay un segundo panel de correo (Resend)");
      await p.click("#correo-abrir"); await p.waitForSelector("#correo-reenvio #correo-posterior-destinatario");
      await p.fill("#correo-posterior-destinatario", DESTINOS.gmail.slice(0, 50)); await p.click("#correo-posterior-enviar"); await toast(p, "Envío solicitado a Digifact"); await p.waitForSelector("#reenvio-ultimo[data-estado=solicitado]");
      const tc = await p.locator("#correo-reenvio").innerText(); assert.match(tc, /Solicitado a Digifact/); assert.match(tc, new RegExp(`y\\*\\*\\*@gmail\\.com`)); assert.ok(!tc.includes(DESTINOS.gmail), "dirección enmascarada"); assert.ok(!/Entregado/i.test(tc), "Digifact nunca confirma entrega"); await sinDesborde(p, `correo ${donde}`); await foto(p, `correo-${w}.png`);
      await p.fill("#correo-posterior-destinatario", DESTINOS.gmail.slice(0, 50)); await p.click("#correo-posterior-enviar"); await p.waitForSelector("#correo-reenviar-ok"); await p.click("#correo-reenviar-ok"); await toast(p, "Reenvío solicitado a Digifact"); assert.equal(((await api(p, "GET", `/api/documentos/${a1}/digifact/correo`)).j).solicitudesPosteriores, 2); await p.click("#reenvio-cerrar");
      ok(`${donde}: TEST con lista → Gmail por el bloque único de correo (solicitado a Digifact, dirección enmascarada, no «entregado») y reenvío con REENVIAR`);
      for (const [id, k] of [[a2, "outlook"], [a3, "yahoo"], [a4, "empresa"]]) { const r = await enviar(id, DESTINOS[k]); assert.equal(r.status, 201, `${donde}: TEST con lista acepta ${k} (${JSON.stringify(r.j)})`); }
      ok(`${donde}: TEST con lista → Outlook, Yahoo y dominio empresarial (@dominio) aceptados (correo simulado)`);
      // «produccion simulada»: sin lista, cualquier direccion valida (el limite de 30 solicitudes por minuto y persona sigue vigente; no se alcanza)
      assert.equal(await p.evaluate(() => window.__felNav.ambienteCorreo("produccion")), "produccion"); assert.equal((await api(p, "GET", "/api/correo/estado")).j.ambiente, "PRODUCCION");
      const b1 = await certificadoDigifactApi(p, `p1-${w}`), b2 = await certificadoDigifactApi(p, `p2-${w}`), b3 = await certificadoDigifactApi(p, `p3-${w}`), b4 = await certificadoDigifactApi(p, `p4-${w}`);
      const NUEVOS = { gmail: `otra.${w}@gmail.com`, outlook: `otra.${w}@hotmail.com`, yahoo: `otra.${w}@yahoo.es`, empresa: `info.${w}@otra-empresa.com.gt` };
      for (const [id, k] of [[b1, "gmail"], [b2, "outlook"], [b3, "yahoo"], [b4, "empresa"]]) { const r = await enviar(id, NUEVOS[k]); assert.equal(r.status, 201, `${donde}: producción simulada acepta ${k} SIN lista (${JSON.stringify(r.j)})`); }
      assert.equal((await enviar(b1, "no-es-correo")).status, 400); assert.equal(await p.evaluate(() => window.__felNav.ambienteCorreo("test")), "test"); assert.equal((await api(p, "GET", "/api/correo/estado")).j.ambiente, "TEST");
      assert.equal((await enviar(b2, `fuera.${w}@gmail.com`)).status, 409, "de vuelta en TEST se pide confirmar otra vez");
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

    // ===== 9b. ANDROID (412×915 y 360×800, userAgent de Android, táctil): «Nueva factura» con la casilla de correo en su lugar, «Certificar en TEST» con Digifact SIMULADO, correo de Digifact al certificar
    //        a Gmail/Outlook/Yahoo/empresarial SIN autorización previa, estado del envío («solicitado», nunca «entregado»), corregir el destinatario y REENVIAR desde «Facturas emitidas», consultar y anular.
    const UA_ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36", CAP = process.env.FEL_CAPTURAS_ANDROID ?? null;
    if (CAP) fs.mkdirSync(CAP, { recursive: true });
    const captura = async (p, n) => { if (!CAP) return; await hasta(() => p.locator("#toasts").evaluate((e) => e.children.length === 0).catch(() => true), "los avisos desaparecen antes de la captura", 20000).catch(() => {}); await p.screenshot({ path: path.join(CAP, n) }); };
    const nuevaCapturaCorreo = async (p, cliente = /Comercial Los Pinos/) => {   // deja «Nueva factura» lista: receptor guardado, establecimiento y un ítem
      await p.goto(`${BASE}/#/nueva`); await esperarNueva(p); await elegirReceptor(p, cliente);
      const est = await p.locator('select[aria-label="Establecimiento"] option', { hasText: "Casa matriz" }).getAttribute("value"); await p.selectOption('select[aria-label="Establecimiento"]', est);
      await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.fill('.hoja-item [aria-label="Descripción"]', "Servicio de consultoría"); await p.fill('.hoja-item [aria-label="Cantidad"]', "2"); await p.fill('.hoja-item [aria-label="Precio unitario (Q)"]', "100"); await p.click("#ed-guardar"); await p.waitForSelector(".hoja-item", { state: "detached" });
      await p.waitForSelector("#correo-fac", { state: "visible" });
    };
    for (const [w, h] of [[412, 915], [360, 800]]) {
      const donde = `Android ${w}×${h}`, { c, p } = await ctx(w, h, { deviceScaleFactor: 2, userAgent: UA_ANDROID });
      assert.match(await p.evaluate(() => navigator.userAgent), /Android/); await entrar(p); await p.waitForSelector(".cab-demo");
      // --- por qué antes faltaba todo: el estado de Digifact TEST
      const dg0 = (await api(p, "GET", "/api/digifact/estado")).j; assert.deepEqual([dg0.habilitado, dg0.certificacion, dg0.ciclo, dg0.empresaConCanal, dg0.almacenamiento, dg0.correoDigifact.habilitado, dg0.correoDigifact.ambiente], [true, true, true, true, "persistente", true, "PRODUCCION"]);
      // --- «Nueva factura»: la casilla en su lugar original y el botón principal
      await nuevaCapturaCorreo(p);
      const pos = await p.evaluate(() => { const y = (e) => (e ? e.getBoundingClientRect().top + scrollY : null); const q = (t) => [...document.querySelectorAll("button, h2, h3, summary, label, span, div")].find((e) => e.children.length < 3 && new RegExp(t, "i").test(e.textContent.trim()) && e.textContent.trim().length < 40);
        return { obs: y(document.querySelector("#agregar-observaciones") ?? q("Agregar observaciones")), correo: y(document.querySelector("#correo-fac")), items: y(document.querySelector("#items-titulo") ?? q("^Ítems$")) }; });   // ids actuales de «+ Observaciones» y «ÍTEMS (n)»
      assert.ok(pos.obs && pos.correo && pos.items && pos.obs < pos.correo && pos.correo < pos.items, `${donde}: la casilla va debajo de «Agregar observaciones» y antes de ÍTEMS (${JSON.stringify(pos)})`);
      assert.equal((await p.locator("#guardar-certificar").innerText()).trim(), "Certificar en TEST"); assert.equal((await p.locator("#guardar").innerText()).trim(), "Guardar");   // con Digifact TEST habilitado, el secundario se llama «Guardar» (junto a «Vista previa»)
      assert.match(await p.locator("#correo-fac").innerText(), /Enviar factura por correo/); await sinDesborde(p, `${donde} nueva factura`);
      // marcar / desmarcar
      assert.equal(await p.locator("#correo-fac-texto").isVisible(), false, "desmarcada: el campo no se ve"); await p.locator("#correo-fac").scrollIntoViewIfNeeded(); await captura(p, `${w}-1-nueva-casilla-desmarcada.png`);
      await p.locator("#correo-fac-chk").check(); assert.equal(await p.locator("#correo-fac-texto").isVisible(), true, "marcada: aparece el campo"); assert.equal(await p.locator("#correo-fac-texto").inputValue(), "contacto@lospinos.example", "se precarga el correo del cliente");
      await p.locator("#correo-fac-chk").uncheck(); assert.equal(await p.locator("#correo-fac-texto").isVisible(), false); await p.locator("#correo-fac-chk").check();
      // cualquier dirección válida sin autorización previa (Gmail con +subdirección) y SIN nota de autorización
      await p.fill("#correo-fac-texto", "ana+facturas@gmail.com"); assert.doesNotMatch(await p.locator("#correo-fac-nota").innerText(), /autoriz|Ambiente de pruebas|lista|confirm|PRUEBA|titular|consent/i, `${donde}: sin aviso de autorización ni de confirmación previa`);
      await p.fill("#correo-fac-texto", "no-es-correo"); assert.match(await p.locator("#correo-fac-nota").innerText(), /correo válido/); await p.fill("#correo-fac-texto", "ana+facturas@gmail.com");
      await p.locator("#correo-fac").scrollIntoViewIfNeeded(); await captura(p, `${w}-2-nueva-casilla-marcada-con-correo.png`);
      ok(`${donde}: «Enviar factura por correo» entre «Agregar observaciones» y ÍTEMS, marca/desmarca, acepta ana+facturas@gmail.com sin aviso de autorización, botón «Certificar en TEST»`);
      // --- certificar con correo a destinatarios distintos (Digifact SIMULADO envía el correo al certificar)
      const DEST = [["gmail", "ana+facturas@gmail.com"], ["outlook", `cliente.${w}@outlook.com`], ["yahoo", `cliente_${w}@yahoo.com`], ["empresarial", `compras.${w}@constructora-roble.com.gt`]]; let idCert = null;
      for (const [i, [k, d]] of DEST.entries()) {
        if (i) { await nuevaCapturaCorreo(p); await p.locator("#correo-fac-chk").check(); await p.fill("#correo-fac-texto", d); }
        await p.click("#guardar-certificar"); await p.waitForSelector('[data-estado="certificado"]', { timeout: 60000 }); const idDoc = p.url().split("/").pop(); if (!idCert) idCert = idDoc;
        assert.equal(await p.locator(".consentimiento").count(), 0, `${donde}: en comercial simulado nunca se pide confirmación del destinatario`); assert.ok(!(await p.locator("body").innerText()).includes("documento de PRUEBA de Digifact"), "sin el texto de confirmación");
        if (!(await p.locator("text=envío solicitado a Digifact").count())) await p.click("text=Ver detalle de Digifact"); await p.locator("text=envío solicitado a Digifact").first().waitFor({ timeout: 20000 }); const t = await p.locator("body").innerText();
        assert.match(t, /envío solicitado a Digifact/); assert.match(t, new RegExp(`${d[0]}\\*\\*\\*@${d.split("@")[1].replace(/\./g, "\\.")}`), `${donde}: ${k}: el destinatario se muestra enmascarado`); assert.doesNotMatch(t, /Entregado|entregado al destinatario/, "nunca «entregado» para Digifact");
        assert.match(t, /TEST · sin valor fiscal/); assert.match(t, /SIMULADO - SIN VALOR FISCAL/); assert.match(t, /Certificado en PRUEBAS \(Digifact TEST\)/);
        const ev = await api(p, "GET", `/api/documentos/${idDoc}/digifact`); assert.equal(ev.status, 200); assert.equal(ev.j.operaciones.at(-1).estado, "certificada");
        { const caja = await p.locator("#digifact-correo-solicitado").evaluate((e) => { const r = e.getBoundingClientRect(), dd = e.querySelector("dd"); return { w: r.width, ddw: dd.getBoundingClientRect().width, ddH: dd.getBoundingClientRect().height, dentro: [...e.querySelectorAll("*")].every((x) => x.getBoundingClientRect().right <= r.right + 1) }; });
          assert.ok(caja.dentro && caja.ddw > caja.w * 0.5 && caja.ddH < 60, `${donde}: el aviso del correo solicitado cabe y el destinatario no se parte letra a letra (${JSON.stringify(caja)})`); }
        if (i === 0) { await p.locator("text=Correo · envío solicitado a Digifact").first().scrollIntoViewIfNeeded(); await captura(p, `${w}-3-certificada-estado-del-correo.png`); }
      }
      ok(`${donde}: «Certificar en TEST» con correo por Digifact simulado a Gmail, Outlook, Yahoo y dominio empresarial (4 facturas): «envío solicitado», destinatario enmascarado, nunca «entregado»`);
      // --- XML y PDF del certificado simulado, consulta y anulación
      await p.goto(`${BASE}/#/f/${idCert}`); await p.waitForSelector("#digifact-xml");
      for (const [sel, re] of [["#digifact-xml", /SIMULADO - SIN VALOR FISCAL/], ["#digifact-pdf", /SIMULADO - SIN VALOR FISCAL|%PDF-/]]) { const [d] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }), p.click(sel)]); const txt = fs.readFileSync(await d.path()).toString("latin1"); assert.match(txt, re); if (sel === "#digifact-pdf") assert.equal(txt.slice(0, 5), "%PDF-"); }
      const consulta = await api(p, "GET", `/api/documentos/${idCert}/digifact`); assert.equal(consulta.j.operaciones.at(-1).estado, "certificada", "consultar por la referencia devuelve la certificación guardada");
      ok(`${donde}: XML y PDF del certificado simulado descargables (marcados SIMULADO); la consulta devuelve la certificación`);
      // --- Facturas emitidas: corregir el destinatario y REENVIAR (módulo propio simulado, confirmación REENVIAR)
      await p.goto(`${BASE}/#/`); await p.waitForSelector(".fila-fac"); await p.locator('.fila-fac [data-accion="correo"]').first().waitFor({ state: "attached", timeout: 15000 }); await sinDesborde(p, `${donde} facturas emitidas`); await captura(p, `${w}-4-facturas-emitidas.png`);
      { const it = p.locator('.fila-fac [data-accion="correo"]').first(); if (!(await it.isVisible())) await p.locator('.fila-fac:has([data-accion="correo"]) .menu-fila-btn').first().click(); await it.click(); }   // en teléfono las acciones de la fila están tras «⋯» await p.waitForSelector("#correo-reenvio #correo-posterior-destinatario", { timeout: 15000 });
      const bloque0 = await p.locator("#correo-reenvio").innerText(); assert.doesNotMatch(bloque0, /Ambiente de pruebas|autorizados/, `${donde}: sin aviso de autorización en la ventana de correo`); assert.equal(await p.locator('[data-panel="correo"]').count(), 0, "un solo bloque de correo");
      const CORREGIDO = `correccion.${w}@hotmail.com`; await p.fill("#correo-posterior-destinatario", CORREGIDO); await captura(p, `${w}-5-corregir-destinatario.png`); await p.click("#correo-posterior-enviar"); await p.waitForSelector("#reenvio-ultimo[data-estado=solicitado]", { timeout: 20000 });
      const th = await p.locator("#correo-reenvio").innerText(); assert.match(th, /c\*\*\*@hotmail\.com/); assert.match(th, /Solicitado a Digifact/); assert.doesNotMatch(th, /Entregado/i); await captura(p, `${w}-6-correccion-solicitada.png`);
      await p.fill("#correo-posterior-destinatario", CORREGIDO); await p.click("#correo-posterior-enviar"); await p.waitForSelector("#correo-reenviar-ok"); await captura(p, `${w}-7-reenviar-confirmacion.png`);
      await p.click("#correo-reenviar-ok"); await toast(p, "Reenvío solicitado a Digifact"); assert.equal(await p.locator("#correo-posterior-nota.err").count(), 0, "sin mensajes de error espurios"); await captura(p, `${w}-8-reenvio-solicitado.png`); await p.click("#reenvio-cerrar");
      ok(`${donde}: «Facturas emitidas» → bloque único de correo: se corrige el destinatario, el reenvío pide REENVIAR (exacto) y queda «Envío posterior solicitado a Digifact», sin «entregado» ni segundo panel`);
      // --- anular el documento certificado en TEST (simulado) sigue funcionando
      await p.goto(`${BASE}/#/f/${idCert}`); await abrirDetalleDg(p, "#digifact-anular"); await p.click("#digifact-anular");
      await p.fill('textarea[aria-label="Motivo de la anulación"]', "Error en los datos del receptor (prueba)"); await p.fill('input[aria-label="Escribe ANULAR para confirmar"]', "ANULAR"); await p.click("#anular-confirmar");
      await hasta(async () => /anulad/i.test((await api(p, "GET", `/api/documentos/${idCert}`)).j.documento.estado_fiscal ?? ""), "el documento queda anulado", 30000);
      ok(`${donde}: anulación en TEST (simulada) del documento certificado → anulado`);
      assert.deepEqual(await p.evaluate(() => window.__felNav.estado().bloqueados), []); await c.close();
    }
    // modo ?correo=test: ahí SÍ rige el consentimiento declarado (confirmación compacta en «Nueva factura», con Digifact simulado)
    {
      const { c, p } = await ctx(412, 915, { deviceScaleFactor: 2, userAgent: UA_ANDROID }); await entrar(p, "ana", "demo1234", `${BASE}/?correo=test`); await p.waitForSelector(".cab-demo");
      await nuevaCapturaCorreo(p); await p.locator("#correo-fac-chk").check(); const DT = "ana+facturas@gmail.com"; await p.fill("#correo-fac-texto", DT);
      await p.waitForSelector(".consentimiento", { state: "visible", timeout: 30000 });   // la confirmación aparece al escribir el correo, ANTES de certificar
      assert.match(await p.locator("#correo-fac-nota").innerText(), /^Confirma abajo al destinatario para poder certificar \(vale 30 días\)\.$/, "con ?correo=test la nota explica el bloqueo"); assert.equal(await p.locator("#guardar-certificar").isDisabled(), true, "«Certificar» bloqueado hasta confirmar"); await p.locator("#correo-fac").scrollIntoViewIfNeeded(); await captura(p, "412-7-modo-test-nota.png");
      { const t = await p.locator(".consentimiento").innerText(); assert.ok(t.includes("Este correo recibirá un documento de PRUEBA de Digifact, sin valor fiscal. Confirmo que su titular aceptó recibirlo."), `texto aprobado («${t}»)`); assert.ok(t.includes("a***@gmail.com") && !t.includes(DT), "dirección enmascarada"); }
      assert.equal(await p.locator("#consentimiento-confirmar").isDisabled(), true); assert.equal(await p.locator('[data-estado="certificado"]').count(), 0, "sin confirmar no se certifica ni sale nada");
      await sinDesborde(p, "412 confirmación"); await p.locator(".consentimiento").scrollIntoViewIfNeeded(); await captura(p, "412-8-modo-test-confirmacion.png");
      await p.locator(".consentimiento .chk-correo").click(); await p.click("#consentimiento-confirmar"); await hasta(async () => !(await p.locator("#guardar-certificar").isDisabled()), "«Certificar» se habilita al confirmar"); assert.equal(await p.locator('[data-estado="certificado"]').count(), 0, "confirmar no certifica por sí solo"); await p.click("#guardar-certificar"); await p.waitForSelector('[data-estado="certificado"]', { timeout: 60000 }); if (!(await p.locator("text=envío solicitado a Digifact").count()) && (await p.locator("#digifact-ver-detalle").count())) await p.click("#digifact-ver-detalle"); await p.locator("text=envío solicitado a Digifact").first().waitFor({ timeout: 20000 });
      { const t = await p.locator("body").innerText(); assert.match(t, /a\*\*\*@gmail\.com/); assert.doesNotMatch(t, /Entregado/); } await p.locator("text=envío solicitado a Digifact").first().scrollIntoViewIfNeeded(); await captura(p, "412-9-modo-test-continua.png");
      { const l = (await api(p, "GET", "/api/correo/destinatarios-prueba")).j.destinatarios.find((x) => x.destinatario === DT); assert.ok(l?.vence_en, "el consentimiento quedó registrado con su vigencia"); }
      // topes por día (reloj real del navegador): 3 solicitudes por destinatario; la cuarta, 429 con mensaje claro; la baja bloquea y se reactiva solo con confirmación explícita
      const enviar = (id, destinatario) => api(p, "POST", `/api/documentos/${id}/digifact/correo-posterior`, { destinatario });
      const idx = []; for (let i = 0; i < 3; i++) idx.push(await certificadoDigifactApi(p, `t${i}-ct`));
      for (const id of idx.slice(0, 2)) assert.equal((await enviar(id, DT)).status, 201, "2.ª y 3.ª solicitud permitidas"); const c4 = await enviar(idx[2], DT); assert.equal(c4.status, 429, JSON.stringify(c4.j)); assert.equal(c4.j.codigo, "tope_destinatario_dia"); assert.match(c4.j.mensaje, /máximo de 3 envíos de prueba por día a este correo/);
      const fila = (await api(p, "GET", "/api/correo/destinatarios-prueba")).j.destinatarios.find((x) => x.destinatario === DT); assert.equal((await api(p, "POST", `/api/correo/destinatarios-prueba/${fila.id}/baja`, { motivo: "prueba" })).status, 200);
      const bj = await enviar(idx[2], DT); assert.equal(bj.status, 409); assert.equal(bj.j.consentimiento.motivo, "baja", "dado de baja: bloqueado aunque haya tenido consentimiento");
      assert.equal((await api(p, "POST", "/api/correo/destinatarios-prueba/consentir", { destinatario: DT, confirmo: true })).status, 409, "sin «reactivar» no se revive"); assert.equal((await api(p, "POST", "/api/correo/destinatarios-prueba/consentir", { destinatario: DT, confirmo: true, reactivar: true })).status, 201);
      ok("Android 412×915 con ?correo=test: nota de confirmación, caja compacta con el texto aprobado, certifica tras confirmar (Digifact simulado), consentimiento de 30 días, tope de 3/día (429), baja y reactivación explícita"); await c.close();
    }

    // ===== 10. persistencia opcional (IndexedDB): ?persistir=1 conserva datos y sesion tras recargar; ?reiniciar=1 borra
    if (!process.env.FEL_SOLO) {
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
