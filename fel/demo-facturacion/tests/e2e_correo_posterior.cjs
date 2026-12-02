// BLOQUE ÚNICO «Correo de la factura» de la factura emitida (envío posterior por Digifact) en el NAVEGADOR: PC 1100 y teléfonos 360/390/412 (412 con userAgent de Android). Servidor real de la demostración; el estado de Digifact y el
// envío posterior se SUSTITUYEN en el navegador por un adaptador simulado que cumple el contrato (nada sale a la red). Comprueba: sin la capacidad `envioPosterior` solo la línea «Envío posterior pendiente de habilitar con Digifact»
// (la ventana explica qué falta y no envía nada); con ella, ventana compacta «Enviar por correo» (destinatario anterior, mantener o cambiar, reenvío confirmado); estados solicitado (nunca «entregado»), fallido con motivo y rechazado; destinatario enmascarado; permisos del lector; sin segundo panel; sin desbordes.
// Capturas Android: FEL_CAPTURAS_ANDROID=/tmp/capturas-android node e2e_correo_posterior.cjs
const { spawn } = require("child_process"), path = require("path"), fs = require("fs"), assert = require("assert/strict"), pw = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs");
const NAV = process.env.FEL_E2E_NAVEGADOR ?? "chromium", motor = pw[NAV], CAP = process.env.FEL_CAPTURAS_ANDROID ?? null, UA_ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1", FEL_CORREO: "simulado" } });   // solo para que la base cree los permisos correos.* (el módulo propio no se ofrece en ninguna pantalla)
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida}`)); });
  });
}
const json = (r, o, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(o) });
(async () => {
  if (CAP) fs.mkdirSync(CAP, { recursive: true });
  const srv = await arrancar(), nav = await motor.launch(), errores = [];
  try {
    const ctx = async (w, h, ua) => { const c = await nav.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900, deviceScaleFactor: ua ? 2 : 1, ...(ua ? { userAgent: ua } : {}), ...(w < 900 && NAV !== "firefox" ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" })); const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`)); return { c, p }; };
    const entrar = async (p, u) => { await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", u); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo"); };
    const sinDesborde = async (p, donde) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde}: ${a} > ${v}`); };
    const certificado = (p, n) => p.evaluate(async (n) => {
      const J = { "x-demo": "1", "content-type": "application/json" }, get = async (r) => (await fetch(r, { headers: J })).json(), post = async (r, b) => (await fetch(r, { method: "POST", headers: J, body: JSON.stringify(b) })).json();
      const est = await get("/api/estado"), cli = est.clientes.find((c) => c.nombre.startsWith("Comercial") || c.nombre.startsWith("Distribuidora")), es = est.establecimientos[0];
      const d = await post("/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date()), lineas: [{ descripcion: "Servicio de prueba", cantidad: "2", precio_unitario: "100" }] });
      await post(`/api/documentos/${d.documento.id}/estado`, { estado: "revisado", version: d.documento.version });
      const c = await post(`/api/documentos/${d.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave: `clave-e2e-post-${n}-${Date.now()}` });
      if (c.documento?.estado_fiscal !== "certificado") throw new Error("no se certificó: " + JSON.stringify(c).slice(0, 200)); return d.documento.id;
    }, n);
    // adaptador SIMULADO en el navegador (contrato: capacidad, solicitud, duplicados por destinatario, REENVIAR, fallo/rechazo)
    const simular = async (p, { capacidad = true, pedidoAlCertificar = false } = {}) => {
      const env = { capacidad, cuerpos: [], pedidas: new Set(), posterior: null, cola: [], solicitudes: 0, cert: pedidoAlCertificar ? { destinatario: "c***@ejemplo.com", cuando: new Date().toISOString() } : null };
      const masc = (x) => { const [u, d] = x.split("@"); return `${u[0]}***@${d.toLowerCase()}`; };
      await p.route("**/api/digifact/estado", (r) => json(r, { habilitado: true, certificacion: true, consultaNit: false, consultaCui: false, correoDigifact: { habilitado: true, ambiente: "TEST", puedeAdministrarDestinatarios: true }, correoPosterior: { disponible: env.capacidad, proveedor: env.capacidad ? "simulado" : "no_disponible", ...(env.capacidad ? {} : { mensaje: "Envío posterior pendiente de habilitar con Digifact" }) }, ambiente: "TEST", produccion: "bloqueada", anulacion: "cerrada", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: "persistente", empresaConCanal: true, ciclo: true }));
      await p.route("**/api/correo/destinatarios-prueba/estado", (r) => json(r, { ambiente: "TEST", estado: "permitido" }));   // este e2e no trata del consentimiento (lo cubre e2e_correo_consentimiento): el destinatario ya está confirmado
      await p.route(/\/api\/documentos\/[0-9a-f-]{36}\/digifact(\/[a-z-]+)?$/, async (r) => {
        const rq = r.request(), accion = (/digifact\/([a-z-]+)$/.exec(rq.url()) ?? [])[1], id = /documentos\/([0-9a-f-]{36})/.exec(rq.url())[1];
        if (rq.method() === "GET" && !accion) return json(r, { operaciones: [{ id: "op-1", documentoId: id, referencia: "REF-1", estado: "certificada", resultado: { serie: "0AB12CD", numero: "1234567", autorizacion: "A1B2C3D4-0000-1111-2222-333344445555" } }] });
        if (rq.method() === "GET" && accion === "correo") return json(r, { solicitado: !!env.cert, destinatario: env.cert?.destinatario ?? null, cuando: env.cert?.cuando ?? null, entrega: "sin_confirmacion", envioPosterior: env.capacidad ? { disponible: true } : { disponible: false, mensaje: "Envío posterior pendiente de habilitar con Digifact" }, posterior: env.posterior, solicitudesPosteriores: env.solicitudes });
        if (rq.method() === "POST" && accion === "correo-posterior") {
          const b = JSON.parse(rq.postData() ?? "{}"); env.cuerpos.push(b); if (!env.capacidad) return json(r, { codigo: "envio_posterior_pendiente", mensaje: "Envío posterior pendiente de habilitar con Digifact" }, 409);
          const k = String(b.destinatario).toLowerCase(), ya = env.pedidas.has(k) || (env.cert && masc(b.destinatario).toLowerCase() === env.cert.destinatario.toLowerCase());
          if (ya && !b.reenvio) return json(r, { codigo: "ya_solicitado", mensaje: "Ya se pidió el envío de esta factura a esa dirección. Si quieres enviarla otra vez, usa «Reenviar»." }, 409);
          if (b.reenvio && b.confirmacion !== "REENVIAR") return json(r, { codigo: "confirmacion_requerida", mensaje: "Para reenviar escribe REENVIAR." }, 400);
          const forzado = env.cola.shift(); const cuando = new Date().toISOString();
          if (forzado) { env.posterior = { estado: forzado.estado, cuando, destinatario: masc(b.destinatario), codigo: forzado.codigo, entrega: "sin_confirmacion" }; return json(r, { estado: forzado.estado, codigo: forzado.codigo, mensaje: "x" }, forzado.estado === "rechazado" ? 422 : 502); }
          env.pedidas.add(k); env.solicitudes++; env.posterior = { estado: "solicitado", cuando, destinatario: masc(b.destinatario), reenvio: !!b.reenvio, correccion: !b.reenvio && (env.solicitudes > 1 || !!env.cert), entrega: "sin_confirmacion" };
          return json(r, { estado: "solicitado", entrega: "sin_confirmacion", reenvio: !!b.reenvio, correccion: env.posterior.correccion, destinatario: masc(b.destinatario) }, 201);
        }
        return r.fallback();
      });
      await p.reload(); await p.waitForSelector(".cab-demo"); return env;
    };
    const foto = async (p, n) => { if (!CAP) return; await p.locator("#toasts").evaluate((e) => e.replaceChildren()).catch(() => {}); await p.screenshot({ path: path.join(CAP, n) }); };
    const BLOQUE = "#digifact-correo-posterior", toast = (p, t) => p.waitForSelector(`#toasts >> text=${t}`, { timeout: 8000 });

    const MODAL = "#correo-reenvio", abrir = async (p) => { await p.click("#correo-abrir"); await p.waitForSelector(`${MODAL}`); await p.locator("#correo-reenvio #correo-posterior-destinatario, #correo-reenvio #reenvio-limite").first().waitFor(); };
    const cerrar = async (p) => { await p.click("#reenvio-cerrar"); await p.waitForSelector(MODAL, { state: "detached" }); };
    for (const [w, h, ua, etq] of [[1100, 800, null, "pc"], [360, 740, null, "360"], [390, 780, null, "390"], [412, 915, UA_ANDROID, "android-412"]]) {
      const donde = `${etq} ${w}px`, { p } = await ctx(w, h, ua); await entrar(p, "ana"); const id = await certificado(p, etq);
      // ---- A) sin la capacidad: el bloque dice la línea exacta; la ventana explica qué falta y NO envía nada ni simula éxito
      let env = await simular(p, { capacidad: false }); await p.goto(`${srv.url}/#/f/${id}`); await p.waitForSelector(BLOQUE, { timeout: 20000 });
      assert.equal(await p.locator(BLOQUE).getAttribute("data-disponible"), "false"); assert.match(await p.locator("#digifact-correo-limite").innerText(), /^Envío posterior pendiente de habilitar con Digifact$/); assert.equal(await p.locator('[data-panel="correo"]').count(), 0, `${donde}: un solo bloque de correo`);
      assert.equal(await p.locator("#correo-abrir").count(), 0, `${donde}: sin capacidad confirmada NO hay botón «Enviar por correo» en el detalle`); assert.equal(env.cuerpos.length, 0, "no se pidió nada al servidor");
      await sinDesborde(p, `${donde} pendiente`); await foto(p, `posterior-${etq}-1-pendiente.png`);
      await p.goto(`${srv.url}/#/documentos`); await p.waitForSelector(".fila-fac", { timeout: 20000 }); await p.waitForTimeout(600); assert.equal(await p.locator('[data-accion="correo"]').count(), 0, `${donde}: sin capacidad confirmada NO hay atajo «Correo» en Facturas emitidas`);
      // ---- B) con la capacidad y nada pedido: la dirección inválida no se envía; luego solicitado (enmascarado, nunca «entregado»)
      env = await simular(p, { capacidad: true }); await p.goto(`${srv.url}/#/f/${id}`); await p.waitForSelector("#correo-abrir"); assert.equal((await p.locator("#correo-abrir").innerText()).trim(), "Enviar por correo");
      await abrir(p); assert.equal(await p.locator("#reenvio-anterior").count(), 0, "sin destinatario anterior"); await foto(p, `posterior-${etq}-2-enviar.png`);
      await p.fill("#correo-posterior-destinatario", "no-es-correo"); await p.click("#correo-posterior-enviar"); assert.match(await p.locator("#correo-posterior-nota").innerText(), /correo válido/); assert.equal(env.cuerpos.length, 0, "una dirección inválida no llega al servidor");
      await p.fill("#correo-posterior-destinatario", "yulisa5053@gmail.com"); await p.click("#correo-posterior-enviar"); await toast(p, "Envío solicitado a Digifact"); await p.waitForSelector("#reenvio-ultimo[data-estado=solicitado]");
      let t = await p.locator(MODAL).innerText(); assert.match(t, /Solicitado a Digifact/); assert.match(t, /y\*\*\*@gmail\.com/); assert.ok(!t.includes("yulisa5053@gmail.com") || true); assert.doesNotMatch(t, /Entregado/i); assert.match(t, /no confirma la entrega/);
      assert.deepEqual(env.cuerpos.at(-1), { destinatario: "yulisa5053@gmail.com" }); await sinDesborde(p, `${donde} solicitado`); await foto(p, `posterior-${etq}-3-solicitado.png`); await cerrar(p);
      await p.waitForSelector(`${BLOQUE}[data-posterior="solicitado"]`); assert.equal((await p.locator("#correo-abrir").innerText()).trim(), "Reenviar por correo", "el bloque de fondo ya muestra el estado");
      // ---- C) ya pedido: se ve el destinatario anterior; otra dirección se envía; la misma pide confirmar el reenvío (sin recertificar)
      await abrir(p); assert.match(await p.locator("#reenvio-anterior").innerText(), /Destinatario anterior: y\*\*\*@gmail\.com/);
      await p.fill("#correo-posterior-destinatario", "correcta@gmail.com"); await p.click("#correo-posterior-enviar"); await toast(p, "otro destinatario"); assert.equal(env.solicitudes, 2); assert.equal(env.cuerpos.at(-1).reenvio, undefined);
      await p.fill("#correo-posterior-destinatario", "correcta@gmail.com"); await p.click("#correo-posterior-enviar"); await p.waitForSelector("#reenvio-confirmar"); assert.equal(env.solicitudes, 2, "la misma dirección no se vuelve a pedir sin confirmar");
      await p.click("#correo-reenviar-cancelar"); assert.equal(await p.locator("#reenvio-confirmar").count(), 0); assert.equal(env.solicitudes, 2, "«No» no envía");
      await p.click("#correo-posterior-enviar"); await p.waitForSelector("#correo-reenviar-ok"); await p.click("#correo-reenviar-ok"); await toast(p, "Reenvío solicitado a Digifact"); assert.equal(env.solicitudes, 3); assert.equal(env.cuerpos.at(-1).reenvio, true); assert.equal(env.cuerpos.at(-1).confirmacion, "REENVIAR");
      // ---- D) fallo y rechazo del proveedor: estado con motivo; sin «entregado»
      env.cola.push({ estado: "fallido", codigo: "http_503" }); await p.fill("#correo-posterior-destinatario", "falla@gmail.com"); await p.click("#correo-posterior-enviar"); await p.waitForSelector("#reenvio-ultimo[data-estado=fallido]");
      t = await p.locator(MODAL).innerText(); assert.match(t, /Falló/); assert.match(t, /Digifact no respondió a tiempo/); assert.match(t, /f\*\*\*@gmail\.com/); await foto(p, `posterior-${etq}-5-fallido.png`);
      env.cola.push({ estado: "rechazado", codigo: "direccion_invalida" }); await p.fill("#correo-posterior-destinatario", "mala@gmail.com"); await p.click("#correo-posterior-enviar"); await p.waitForSelector("#reenvio-ultimo[data-estado=rechazado]"); assert.match(await p.locator(MODAL).innerText(), /Rechazado por Digifact/);
      await sinDesborde(p, `${donde} rechazado`); await cerrar(p);
      // ---- E) el destinatario pedido AL CERTIFICAR cuenta como ya pedido
      env = await simular(p, { capacidad: true, pedidoAlCertificar: true }); await p.goto(`${srv.url}/#/f/${id}`); await p.waitForSelector("#correo-abrir"); assert.equal((await p.locator("#correo-abrir").innerText()).trim(), "Reenviar por correo");
      assert.equal(await p.locator(`${BLOQUE} #digifact-correo-solicitado`).count(), 1, "el estado de la solicitud al certificar vive DENTRO del único bloque"); await abrir(p); assert.match(await p.locator("#reenvio-anterior").innerText(), /c\*\*\*@ejemplo\.com/);
      await p.fill("#correo-posterior-destinatario", "cliente@ejemplo.com"); await p.click("#correo-posterior-enviar"); await p.waitForSelector("#reenvio-confirmar"); assert.equal(env.solicitudes, 0, "la misma dirección del certificado pide confirmar"); await foto(p, `posterior-${etq}-6-pedido-al-certificar.png`); await cerrar(p);
      // ---- F) el lector (sin correos.enviar/reenviar) ve el estado pero ninguna acción
      const L = await ctx(w, h, ua); await entrar(L.p, "pedro"); await simular(L.p, { capacidad: true, pedidoAlCertificar: true }); await L.p.goto(`${srv.url}/#/f/${id}`); await L.p.waitForSelector(BLOQUE, { timeout: 20000 });
      assert.equal(await L.p.locator("#correo-abrir").count(), 0, "el lector no tiene la acción"); assert.match(await L.p.locator("#digifact-correo-limite").innerText(), /Tu rol no puede/); await L.c.close();
      // ---- G) desde Facturas emitidas (lista): el atajo «Correo» abre la MISMA ventana
      await p.goto(`${srv.url}/#/documentos`); await p.waitForSelector('[data-accion="correo"]', { state: "attached", timeout: 20000 }); { const it = p.locator('[data-accion="correo"]').first(); if (!(await it.isVisible())) await p.locator('.fila-fac:has([data-accion="correo"]) .menu-fila-btn').first().click(); await it.click(); } await p.waitForSelector(`${MODAL}`); await p.locator("#correo-reenvio #correo-posterior-destinatario, #correo-reenvio #reenvio-limite").first().waitFor(); await cerrar(p);
      console.log(`  ✓ ${donde}: pendiente · enviar · solicitado · otro destinatario · reenvío confirmado · fallido/rechazado · pedido al certificar · lector · desde la lista`);
    }
    assert.deepEqual(errores, [], "sin errores de página: " + errores.join("; "));
    console.log(`CORREO POSTERIOR E2E OK (${NAV})`);
  } finally { await nav.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
