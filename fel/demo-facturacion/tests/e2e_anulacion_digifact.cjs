// ANULACIÓN de un documento certificado en Digifact TEST en el NAVEGADOR (teléfono 360/390 px y computadora 1100 px). Servidor real de la demostración; las respuestas de Digifact TEST se SUSTITUYEN en el navegador
// (no sale nada a Digifact): se prueba lo que la pantalla muestra y lo que ENVÍA al servidor. Comprueba: rótulo «PRUEBA (TEST) · SIN VALOR FISCAL», confirmación reforzada (motivo + ANULAR), cancelar no envía nada,
// resultado anulado, resultado desconocido (bloqueo y conciliación), interruptor apagado (sin botón), rol sin permiso, objetivos táctiles de 40 px y sin desplazamiento horizontal.
// Uso: node e2e_anulacion_digifact.cjs   (FEL_E2E_NAVEGADOR=firefox|webkit para otro motor)
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), pw = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs");
const NAV = process.env.FEL_E2E_NAVEGADOR ?? "chromium", motor = pw[NAV];
async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida}`)); });
  });
}
const json = (r, o, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(o) });
const AUT = "A7220268-0BCF-4C35-9661-6791E5ADF2DC";
(async () => {
  const srv = await arrancar(), nav = await motor.launch(), errores = [];
  try {
    const ctxMovil = async (w, h = 844) => { const c = await nav.newContext({ viewport: { width: w, height: h }, hasTouch: w < 800, ...(NAV !== "firefox" && w < 800 ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" })); const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`)); return { c, p }; };
    const entrar = async (p, u) => { await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", u); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo"); };
    const sinDesborde = async (p, donde) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde}: ${a} > ${v}`); };
    const certificado = (p, n) => p.evaluate(async (n) => {   // documento certificado (por la vía simulada del servidor) para tener estado fiscal «certificado»; el panel de Digifact TEST se sustituye aparte
      const J = { "x-demo": "1", "content-type": "application/json" }, get = async (r) => (await fetch(r, { headers: J })).json(), post = async (r, b) => (await fetch(r, { method: "POST", headers: J, body: JSON.stringify(b) })).json();
      const est = await get("/api/estado"), cli = est.clientes.find((c) => c.nombre.startsWith("Comercial") || c.nombre.startsWith("Distribuidora")), es = est.establecimientos[0];
      const d = await post("/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date()), lineas: [{ descripcion: "Servicio de prueba", cantidad: "2", precio_unitario: "100" }] });
      await post(`/api/documentos/${d.documento.id}/estado`, { estado: "revisado", version: d.documento.version });
      const c = await post(`/api/documentos/${d.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave: `clave-e2e-anul-test-${n}-${Date.now()}` });
      if (c.documento?.estado_fiscal !== "certificado") throw new Error("no se certificó: " + JSON.stringify(c).slice(0, 200)); return d.documento.id;
    }, n);
    // Digifact TEST SUSTITUIDO: el documento figura certificado en TEST; «anular» y «conciliar-anulacion» guardan lo que la pantalla ENVÍA
    const simular = async (p, { anulacion = "test", respuesta = "anulada", plazo = null, rechazo = null, ambiente = "TEST" } = {}) => {
      const env = { anuls: [], posts: { anular: [], conciliar: [] } };
      await p.route("**/api/digifact/estado", (r) => json(r, { habilitado: true, certificacion: true, consultaNit: false, consultaCui: false, correoDigifact: { habilitado: false }, ambiente, produccion: ambiente === "PRODUCCION" ? "habilitada" : "bloqueada", anulacion, notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: "persistente" }));
      await p.route(/\/api\/documentos\/[0-9a-f-]{36}\/digifact(\/[a-z-]+)?$/, async (r) => {
        const rq = r.request(), accion = (/digifact\/([a-z-]+)$/.exec(rq.url()) ?? [])[1], id = /documentos\/([0-9a-f-]{36})/.exec(rq.url())[1];
        if (rq.method() === "GET" && !accion) return json(r, { operaciones: [{ id: "op-1", documentoId: id, referencia: "11111111-2222-4333-8444-555555555555", estado: "certificada", total: "200.00", fechaEmision: "2026-11-24", resultado: { serie: "A7220268", numero: "198134837", autorizacion: AUT } }], anulaciones: env.anuls, plazoAnulacion: plazo });
        if (rq.method() === "GET" && accion === "correo") return json(r, { solicitado: false, destinatario: null, cuando: null, entrega: "sin_confirmacion" });
        if (rq.method() !== "POST") return r.fallback();
        const cuerpo = JSON.parse(rq.postData() ?? "{}");
        if (accion === "anular") { env.posts.anular.push(cuerpo); if (rechazo) return json(r, rechazo, 422); env.anuls = [{ id: "an-1", documentoId: id, estado: respuesta, resultado: respuesta === "desconocida" ? { motivoDesconocido: "timeout" } : {} }];
          return json(r, { reutilizada: false, anulacion: env.anuls[0], ...(respuesta === "desconocida" ? { aviso: "Resultado incierto: el documento queda BLOQUEADO y NO se reintenta. Usa «Consultar a Digifact» para conciliar." } : {}) }); }
        if (accion === "conciliar-anulacion") { env.posts.conciliar.push(cuerpo); env.anuls = [{ ...env.anuls[0], estado: "anulada" }]; return json(r, { resultado: "anulada", anulacion: env.anuls[0] }); }
        return json(r, {});
      });
      await p.reload(); await p.waitForSelector(".cab-demo");
      return env;
    };
    // el plazo lo calcula el SERVIDOR; aquí se sustituye por lo que respondería (formato de proveedores/src/plazo_anulacion.ts)
    const SUPUESTO = "El día exacto de vencimiento de la declaración mensual del IVA no consta en la fuente oficial leída: se calcula con el modo «ultimo_dia_habil».";
    const PLAZO_VIGENTE = { estado: "vigente", regla: "iva", inferido: true, aplicar: true, hoy: "2026-11-29", fechaEmision: "2026-10-30", periodo: "2026-10", venceDia: "2026-11-30", diasRestantes: 1, mensaje: "Se puede anular hasta el 30/11/2026 (hora de Guatemala): queda 1 día. Es el plazo del período octubre de 2026 (vencimiento de la declaración mensual del IVA).", advertencias: [SUPUESTO] };
    const PLAZO_VENCIDO = { estado: "vencido", codigo: "ANULACION_FUERA_DE_PLAZO", regla: "iva", inferido: true, aplicar: true, hoy: "2026-12-02", fechaEmision: "2026-10-30", periodo: "2026-10", venceDia: "2026-11-30", diasRestantes: -2, mensaje: "Fuera de plazo para anular. El plazo venció el 30/11/2026: es el límite para el período octubre de 2026. No se envió nada.",
      sugerencia: { notaCredito: true, texto: "Para corregir la operación sin anular el documento, emite una nota de crédito que lo referencie. Una anulación fuera de plazo solo la autoriza la SAT (anulación extemporánea): consulta a tu contador." }, advertencias: [SUPUESTO] };
    const PANEL = '[data-panel="digifact-test"]', MOT = 'textarea[aria-label="Motivo de la anulación"]', PAL = 'input[aria-label="Escribe ANULAR para confirmar"]', ROTULO = "PRUEBA (TEST) · SIN VALOR FISCAL";
    const hasta = async (cond, msg) => { for (let i = 0; i < 60; i++) { if (await cond()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`tiempo agotado: ${msg}`); };
    const abrir = async (w, cfg, usuario = "ana") => { const X = await ctxMovil(w); await entrar(X.p, usuario); const id = await certificado(X.p, `${w}-${Math.random().toString(36).slice(2, 7)}`); const env = await simular(X.p, cfg); await X.p.goto(`${srv.url}/#/f/${id}`); await X.p.waitForSelector(`${PANEL} #digifact-estado-real`); return { ...X, id, env }; };
    const grande = async (p, sel, donde) => { const b = await p.locator(sel).first().boundingBox(); assert.ok(b.height >= 40, `${donde}: ${sel} mide ${b.height} px (<40)`); assert.ok(b.x >= 0 && b.x + b.width <= p.viewportSize().width + 0.5, `${donde}: ${sel} se sale del ancho`); };
    const pulsar = async (p, sel) => { await p.locator(sel).scrollIntoViewIfNeeded(); if (p.viewportSize().width < 800) await p.tap(sel); else await p.click(sel); };

    for (const w of [360, 390, 1100]) {
      const donde = `${w}px`;
      // ===== 1) habilitada: botón, confirmación reforzada con rótulo de PRUEBA; cancelar no envía nada; confirmar envía UNA petición con motivo y ANULAR
      { const X = await abrir(w, { respuesta: "anulada" });
        assert.match(await X.p.locator("#digifact-estado-real").innerText(), /Anulación en TEST: habilitada/); await X.p.waitForSelector("#digifact-anular"); await grande(X.p, "#digifact-anular", donde); await sinDesborde(X.p, `${donde} · botón`);
        await pulsar(X.p, "#digifact-anular"); await X.p.waitForSelector(".anu-dialogo");
        assert.match(await X.p.locator(".anu-dialogo").innerText(), /Anular en Digifact TEST · PRUEBA/); assert.match(await X.p.locator("#anular-rotulo-test").innerText(), /PRUEBA \(TEST\) · SIN VALOR FISCAL/); assert.doesNotMatch(await X.p.locator(".anu-dialogo").innerText(), /simulaci/i, "no se presenta como simulación");
        const ok = X.p.locator("#anular-confirmar"); assert.equal(await ok.isDisabled(), true, "al abrir: deshabilitado");
        await X.p.fill(MOT, "Error en los datos del receptor"); assert.equal(await ok.isDisabled(), true, "solo motivo: deshabilitado"); await X.p.fill(PAL, "anular"); assert.equal(await ok.isDisabled(), true, "minúsculas: deshabilitado"); await X.p.fill(PAL, "ANULAR"); assert.equal(await ok.isDisabled(), false);
        const caja = await X.p.locator(".anu-dialogo").boundingBox(); assert.ok(caja.x >= 0 && caja.x + caja.width <= w + 1, "el diálogo cabe en el ancho"); await grande(X.p, "#anular-confirmar", `${donde} · confirmar`); await sinDesborde(X.p, `${donde} · diálogo`);
        await pulsar(X.p, "#anular-cancelar"); await X.p.waitForSelector(".anu-dialogo", { state: "detached" }); await X.p.waitForTimeout(300); assert.equal(X.env.posts.anular.length, 0, "cancelar no envía nada");
        await X.p.waitForSelector("#digifact-anular"); await pulsar(X.p, "#digifact-anular"); await X.p.waitForSelector(".anu-dialogo"); await X.p.fill(MOT, "Error en los datos del receptor"); await X.p.fill(PAL, "ANULAR"); await pulsar(X.p, "#anular-confirmar");
        await X.p.waitForSelector("#digifact-anulada"); assert.equal(X.env.posts.anular.length, 1, "UNA sola petición"); assert.deepEqual(X.env.posts.anular[0], { motivo: "Error en los datos del receptor", confirmacion: "ANULAR" });
        const t = await X.p.locator(PANEL).innerText(); assert.ok(t.includes(ROTULO), "rótulo de PRUEBA junto al resultado"); assert.match(t, /Anulado en TEST/); assert.equal(await X.p.locator("#digifact-anular").count(), 0, "ya anulado: no se ofrece anular otra vez"); await sinDesborde(X.p, `${donde} · anulado`); await X.c.close(); }
      // ===== 2) resultado desconocido: BLOQUEO visible, sin botón de anular, conciliar envía el identificador y termina anulado
      { const X = await abrir(w, { respuesta: "desconocida" }); await pulsar(X.p, "#digifact-anular"); await X.p.waitForSelector(".anu-dialogo"); await X.p.fill(MOT, "Motivo de prueba"); await X.p.fill(PAL, "ANULAR"); await pulsar(X.p, "#anular-confirmar");
        await X.p.waitForSelector("#digifact-anulacion-bloqueo"); assert.match(await X.p.locator("#digifact-anulacion-bloqueo").innerText(), /BLOQUEADO y NO se reintenta/); assert.equal(await X.p.locator("#digifact-anular").count(), 0, "con una anulación incierta no se ofrece anular");
        await grande(X.p, "#digifact-conciliar-anulacion", donde); await sinDesborde(X.p, `${donde} · desconocida`);
        await pulsar(X.p, "#digifact-conciliar-anulacion"); await X.p.waitForSelector("#digifact-anulada"); assert.deepEqual(X.env.posts.conciliar, [{ anulacionId: "an-1" }]); assert.equal(X.env.posts.anular.length, 1, "conciliar no vuelve a anular"); await X.c.close(); }
      // ===== 3) interruptor apagado: la pantalla dice «cerrada» y no ofrece la acción
      { const X = await abrir(w, { anulacion: "cerrada" }); assert.match(await X.p.locator("#digifact-estado-real").innerText(), /Anulación en TEST: cerrada/); assert.equal(await X.p.locator("#digifact-anular").count(), 0); await sinDesborde(X.p, `${donde} · cerrada`); await X.c.close(); }
      // ===== 5) PLAZO (lo calcula el servidor; la pantalla solo lo muestra): vigente → aviso con «hasta el…» (también en el diálogo) y botón activo; vencido → aviso con la sugerencia y botón deshabilitado; con «aplicar» apagado y rechazo del servidor (422) se muestra su mensaje
      { const X = await abrir(w, { respuesta: "anulada", plazo: PLAZO_VIGENTE }); await X.p.waitForSelector("#plazo-anulacion"); const t = await X.p.locator("#plazo-anulacion").innerText();
        assert.equal(await X.p.locator("#plazo-anulacion").getAttribute("data-plazo"), "vigente"); assert.match(t, /Plazo para anular/); assert.match(t, /hasta el 30\/11\/2026/); assert.match(t, /queda 1 día/); assert.match(await X.p.locator("#plazo-anulacion-supuestos").innerText(), /Supuesto sin confirmar en fuente oficial/); assert.doesNotMatch(t, /VENCIDO/);
        assert.equal(await X.p.locator("#digifact-anular").isDisabled(), false, "con plazo vigente el botón está activo"); await sinDesborde(X.p, `${donde} · plazo vigente`);
        await pulsar(X.p, "#digifact-anular"); await X.p.waitForSelector(".anu-dialogo"); assert.match(await X.p.locator(".anu-dialogo #plazo-anulacion-dialogo").innerText(), /hasta el 30\/11\/2026/, "el diálogo repite el plazo"); await sinDesborde(X.p, `${donde} · diálogo con plazo`); await pulsar(X.p, "#anular-cancelar"); await X.c.close(); }
      { const X = await abrir(w, { respuesta: "anulada", plazo: PLAZO_VENCIDO }); await X.p.waitForSelector("#plazo-anulacion"); const t = await X.p.locator("#plazo-anulacion").innerText();
        assert.equal(await X.p.locator("#plazo-anulacion").getAttribute("data-plazo"), "vencido"); assert.match(t, /Plazo para anular VENCIDO/); assert.match(t, /venció el 30\/11\/2026/); assert.match(await X.p.locator("#plazo-anulacion-sugerencia").innerText(), /nota de crédito/); assert.match(await X.p.locator("#plazo-anulacion-sugerencia").innerText(), /extemporánea/);
        const b = X.p.locator("#digifact-anular"); await X.p.waitForSelector("#digifact-anular"); assert.equal(await b.isDisabled(), true, "plazo vencido: botón deshabilitado"); assert.match(await b.getAttribute("title"), /plazo/); await sinDesborde(X.p, `${donde} · plazo vencido`); await X.c.close(); }
      { const rechazo = { codigo: "anulacion_fuera_de_plazo", mensaje: PLAZO_VENCIDO.mensaje, detalle: { plazo: PLAZO_VENCIDO } };
        const X = await abrir(w, { respuesta: "anulada", plazo: { ...PLAZO_VENCIDO, aplicar: false }, rechazo }); await X.p.waitForSelector("#plazo-anulacion"); assert.equal(await X.p.locator("#digifact-anular").isDisabled(), false, "con «aplicar» apagado el botón sigue activo (decide el servidor)");
        await pulsar(X.p, "#digifact-anular"); await X.p.waitForSelector(".anu-dialogo"); assert.match(await X.p.locator(".anu-dialogo #plazo-anulacion-dialogo").innerText(), /VENCIDO/); await X.p.fill(MOT, "Error en los datos del receptor"); await X.p.fill(PAL, "ANULAR"); await pulsar(X.p, "#anular-confirmar");
        await X.p.waitForSelector("#digifact-aviso"); assert.match(await X.p.locator("#digifact-aviso").innerText(), /Fuera de plazo para anular/); assert.equal(X.env.posts.anular.length, 1); assert.equal(await X.p.locator("#digifact-anulada").count(), 0, "el servidor rechazó: no aparece como anulado"); await X.c.close(); }
      { const noVer = { ...PLAZO_VENCIDO, estado: "no_verificable", codigo: "PLAZO_NO_VERIFICABLE", regla: null, venceDia: null, diasRestantes: null, mensaje: "No se pudo verificar el plazo de anulación: la fecha de emisión del documento no es válida. No se envió nada.", sugerencia: undefined };
        const X = await abrir(w, { respuesta: "anulada", plazo: noVer }); await X.p.waitForSelector("#plazo-anulacion"); assert.match(await X.p.locator("#plazo-anulacion").innerText(), /no se pudo verificar/); assert.equal(await X.p.locator("#digifact-anular").isDisabled(), true, "plazo no verificable: botón deshabilitado"); await X.c.close(); }
      // ===== 6) PRODUCCIÓN (Carlos 11-dic-2026): anulación REAL ante la SAT, sin rótulo de prueba; misma confirmación reforzada y UNA sola petición
      { const X = await abrir(w, { anulacion: "produccion", ambiente: "PRODUCCION", respuesta: "anulada", plazo: PLAZO_VIGENTE });
        assert.match(await X.p.locator("#digifact-estado-real").innerText(), /Digifact PRODUCCIÓN.*Anulación: habilitada/s); await X.p.waitForSelector("#digifact-anular"); assert.match(await X.p.locator("#digifact-anular").innerText(), /Anular documento/);
        await pulsar(X.p, "#digifact-anular"); await X.p.waitForSelector(".anu-dialogo"); const d = await X.p.locator(".anu-dialogo").innerText();
        assert.match(d, /REAL ante la SAT/); assert.ok(!d.includes("PRUEBA"), "producción: sin rótulo de prueba"); assert.match(await X.p.locator("#anular-rotulo-real").innerText(), /ANULACIÓN REAL/); await sinDesborde(X.p, `${donde} · diálogo real`);
        await X.p.fill(MOT, "Error en el monto"); await X.p.fill(PAL, "ANULAR"); await pulsar(X.p, "#anular-confirmar"); await X.p.waitForSelector("#digifact-anulada");
        assert.equal(X.env.posts.anular.length, 1, "UNA sola petición"); const t = await X.p.locator(PANEL).innerText(); assert.ok(!t.includes(ROTULO), "sin rótulo de prueba"); assert.match(t, /Anulado ante la SAT/); await X.c.close(); }
      // ===== 4) una persona sin «fiscal.anular» (emisora) ve el botón deshabilitado
      { const A = await ctxMovil(w); await entrar(A.p, "ana"); const idM = await certificado(A.p, `m${w}`); await A.c.close();   // la emisora no puede certificar: el documento lo certifica ana
        const X = await ctxMovil(w); await entrar(X.p, "marta"); await simular(X.p, {}); await X.p.goto(`${srv.url}/#/f/${idM}`); await X.p.waitForSelector(`${PANEL} #digifact-estado-real`);
        const b = X.p.locator("#digifact-anular"); await X.p.waitForSelector("#digifact-anular"); assert.equal(await b.isDisabled(), true, "sin permiso: deshabilitado"); assert.equal(await b.getAttribute("title"), "Tu rol no puede anular"); await X.c.close(); }
    }
    assert.deepEqual(errores, [], "sin errores de JavaScript en la página"); console.log(`ANULACION DIGIFACT E2E OK (${NAV})`);
  } finally { await nav.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
