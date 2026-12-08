// CONSENTIMIENTO DECLARADO en TEST en el NAVEGADOR: PC 1100 px y Android 412 y 360 px (con userAgent de Android). Servidor REAL de la demostración (PostgreSQL en memoria con M-X y M-X2): la confirmación se
// registra de verdad (POST /api/correo/destinatarios-prueba/consentir). La certificación de Digifact se SUSTITUYE en el navegador por un servidor simulado que aplica la misma regla (409 sin consentimiento, 429 por tope):
// nada sale a la red. Comprueba: Nueva factura pide la confirmación compacta con el texto aprobado, la dirección enmascarada, el botón desactivado hasta marcar la casilla, y al confirmar la operación continúa sola con el MISMO
// correo; consentimiento vencido, baja (se reactiva solo con confirmación explícita) y topes por día (429 con mensaje claro, sin caja de confirmación); PRODUCCION sin ningún texto ni confirmación; Configuración con la vigencia,
// la baja con motivo y su reversión; sin desbordes y objetivos táctiles ≥ 44 px.
// Capturas Android: FEL_CAPTURAS_ANDROID=/tmp/capturas-android node e2e_correo_consentimiento.cjs
const { spawn } = require("child_process"), path = require("path"), fs = require("fs"), assert = require("assert/strict"), pw = require("playwright");
const { agregarConcepto } = require("./ayudas_nueva.cjs");
const { puertoLibre } = require("./puerto_libre.cjs"), { esperarNueva, elegirReceptor } = require("./ayudas_nueva.cjs");
const NAV = process.env.FEL_E2E_NAVEGADOR ?? "chromium", motor = pw[NAV], CAP = process.env.FEL_CAPTURAS_ANDROID ?? null;
const UA_ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const TEXTO = "Este correo recibirá un documento de PRUEBA de Digifact, sin valor fiscal. Confirmo que su titular aceptó recibirlo.";
async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1", FEL_CORREO: "simulado" } });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida}`)); });
  });
}
const json = (r, o, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(o) });
const hasta = async (cond, msg) => { for (let i = 0; i < 80; i++) { if (await cond()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`tiempo agotado: ${msg}`); };
(async () => {
  if (CAP) fs.mkdirSync(CAP, { recursive: true });
  const srv = await arrancar(), nav = await motor.launch(), errores = [];
  try {
    const ctx = async (w, h, ua) => { const c = await nav.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900, deviceScaleFactor: ua ? 2 : 1, ...(ua ? { userAgent: ua } : {}), ...(w < 900 && NAV !== "firefox" ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" })); const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`)); return { c, p }; };
    const entrar = async (p, u) => { await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", u); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo"); };
    const sinDesborde = async (p, donde) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde}: ${a} > ${v}`); };
    const foto = async (p, w, nombre) => { if (CAP && w < 900) await p.screenshot({ path: path.join(CAP, `${w}-consentimiento-${nombre}.png`), fullPage: false }); };
    const api = (p, m, ruta, cuerpo) => p.evaluate(async ([m, ruta, cuerpo]) => { const r = await fetch(ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json" }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }); const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch { /* sin cuerpo */ } return { status: r.status, json: j, texto: t }; }, [m, ruta, cuerpo]);
    // Servidor de Digifact simulado en el navegador: misma regla que el real (409 sin consentimiento, 429 por tope, 200 si todo está bien); se entera de los consentimientos REALES por las respuestas del servidor real.
    const simular = async (p, { ambiente = "TEST", escenario = {} } = {}) => {
      const env = { cuerpos: [], consentidos: new Set(), escenario: { ...escenario }, consentimientos: [] };
      await p.route("**/api/digifact/estado", (r) => json(r, { habilitado: true, certificacion: true, consultaNit: false, consultaCui: false, correoDigifact: { habilitado: true, ambiente, puedeAdministrarDestinatarios: true }, ambiente: "TEST", produccion: "bloqueada", anulacion: "cerrada", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: "persistente", empresaConCanal: true, ciclo: true }));
      env.consultasEstado = 0;
      await p.route("**/api/correo/destinatarios-prueba/estado", async (r) => {   // lo que consulta el FORMULARIO al escribir el correo: misma regla que el 409 de la certificación
        env.consultasEstado++; const c = String(JSON.parse(r.request().postData() ?? "{}").destinatario ?? "").toLowerCase(), [u, d] = c.split("@"), e = env.escenario[c];
        if (e === "carrera" || e === "tope" || e === "tope_empresa" || env.consentidos.has(c)) return json(r, { ambiente: "TEST", estado: "permitido", vence_en: new Date(Date.now() + 30 * 86400000).toISOString() });
        const motivo = e === "vencido" ? "vencido" : e === "baja" ? "baja" : "nuevo";
        return json(r, { ambiente: "TEST", estado: "consentimiento_requerido", consentimiento: { destinatario: `${u[0]}***@${d}`, motivo, texto: TEXTO, textoVersion: "v1", vigenciaDias: 30 } });
      });
      p.on("request", (rq) => { if (rq.url().endsWith("/api/correo/destinatarios-prueba/consentir") && rq.method() === "POST") env.consentimientos.push(JSON.parse(rq.postData() ?? "{}")); });
      p.on("response", async (rs) => { if (rs.url().endsWith("/api/correo/destinatarios-prueba/consentir") && rs.status() === 201) { const b = JSON.parse(rs.request().postData() ?? "{}"); env.consentidos.add(String(b.destinatario).toLowerCase()); } });
      const manejarCert = async (r, cuerpo) => {
        env.cuerpos.push(cuerpo); const c = String(cuerpo.correo ?? "").toLowerCase(), [u, d] = c.split("@"), masc = c ? `${u[0]}***@${d}` : "";
        if (cuerpo.enviar_correo && ambiente === "TEST") {
          const e = env.escenario[c];
          if (e === "tope") return json(r, { codigo: "tope_destinatario_dia", mensaje: "Se alcanzó el máximo de 3 envíos de prueba por día a este correo. Se reinicia a medianoche (hora de Guatemala)." }, 429);
          if (e === "tope_empresa") return json(r, { codigo: "tope_empresa_dia", mensaje: "Se alcanzó el máximo de 20 envíos de prueba por día de la empresa. Se reinicia a medianoche (hora de Guatemala)." }, 429);
          if (!env.consentidos.has(c)) { const motivo = e === "vencido" ? "vencido" : e === "baja" ? "baja" : "nuevo";
            return json(r, { codigo: "consentimiento_requerido", mensaje: "Ambiente de pruebas: confirma que el titular de este correo aceptó recibir un documento de PRUEBA.", consentimiento: { destinatario: masc, motivo, texto: TEXTO, textoVersion: "v1", vigenciaDias: 30 } }, 409); }
        }
        return json(r, { reutilizada: false, operacion: { id: "op-1", estado: "certificada", resultado: { serie: "0AB12CD", numero: "1234567", autorizacion: "A1B2C3D4-0000-1111-2222-333344445555" } } });
      };
      await p.route(/\/api\/documentos\/[0-9a-f-]{36}\/digifact\/certificar-todo$/, (r) => manejarCert(r, JSON.parse(r.request().postData() ?? "{}")));
      // «Guardar y certificar» en UNA solicitud: el servidor real GUARDA; la respuesta de Digifact/consentimiento es la simulada de arriba (con el documento guardado, como lo hace el servidor)
      await p.route("**/api/documentos/guardar-certificar", async (r) => {
        const { solicitud, certificacion, ...datos } = JSON.parse(r.request().postData() ?? "{}");
        const g = await p.context().request.post(srv.url + "/api/documentos", { headers: { "x-demo": "1" }, data: datos }); if (!g.ok()) return json(r, await g.json(), g.status());
        const det = await g.json(), proxy = { fulfill: (o) => { const b = JSON.parse(o.body); if (o.status >= 400) b.documento_guardado = det; else b.documento_actualizado = det; return r.fulfill({ ...o, body: JSON.stringify(b) }); } };
        return manejarCert(proxy, { ...certificacion, version: det.documento.version });
      });
      await p.reload(); await p.waitForSelector(".cab-demo"); return env;
    };
    const nueva = async (p, correo) => {
      await p.goto(srv.url + "/#/nueva"); await esperarNueva(p); await elegirReceptor(p);
      { await agregarConcepto(p); }
      await p.waitForSelector("#correo-fac", { state: "visible" }); await p.locator(".chk-correo", { hasText: "por correo" }).first().click(); await p.fill("#correo-fac-texto", correo);
    };
    const tactil = async (p, sel, w, donde) => { const b = await p.locator(sel).first().boundingBox(); assert.ok(b && b.x >= 0 && b.x + b.width <= w + 0.5, `${donde}: ${sel} dentro del ancho (${JSON.stringify(b)})`); if (w < 900) assert.ok(b.height >= 44 - 0.5, `${donde}: ${sel} táctil ≥ 44 px (${b.height})`); };

    for (const [w, h, ua, nombre] of [[1100, 820, null, "pc"], [412, 860, UA_ANDROID, "android-412"], [360, 740, UA_ANDROID, "android-360"]]) {
      const donde = `${nombre} ${w}px`, { p } = await ctx(w, h, ua); await entrar(p, "ana"); const env = await simular(p), D = `cliente${w}.prueba@gmail.com`, MASC = `c***@gmail.com`;
      // ---------- 1) Nueva factura: sin consentimiento → confirmación compacta → confirmar → la operación continúa sola con el MISMO correo
      await nueva(p, D); await p.waitForSelector(".consentimiento", { state: "visible" });   // aparece al escribir el correo (consulta con espera), sin haber pulsado «Certificar»
      assert.equal(env.cuerpos.length, 0, `${donde}: todavía no se guardó ni se certificó nada`); assert.equal(await p.locator("#guardar-certificar").isDisabled(), true, `${donde}: «Certificar» bloqueado hasta confirmar`);
      assert.match(await p.locator("#correo-fac-nota").innerText(), /Confirma abajo al destinatario/, `${donde}: explicación corta del bloqueo`);
      const caja = p.locator(".consentimiento"), t = await caja.innerText();
      assert.ok(t.includes(TEXTO), `${donde}: texto aprobado exacto («${t}»)`); assert.ok(t.includes(MASC), `${donde}: dirección enmascarada`); assert.ok(!t.includes(D), `${donde}: la dirección completa no se repite en la caja`);
      assert.match(await caja.locator("#consentimiento-confirmar").innerText(), /Confirmar y continuar/); assert.equal(await caja.locator("#consentimiento-confirmar").isDisabled(), true, `${donde}: desactivado hasta marcar la casilla`);
      assert.equal(env.cuerpos.length, 0, "ninguna petición de certificación hasta confirmar"); assert.equal(await p.locator(".consentimiento").count(), 1, "una sola caja");
      await tactil(p, ".consentimiento .chk-correo", w, donde); await tactil(p, "#consentimiento-confirmar", w, donde); await sinDesborde(p, `${donde} caja de confirmación`); await foto(p, w, "1-pedido");
      await p.locator(".consentimiento .chk-correo").click(); assert.equal(await p.locator("#consentimiento-confirmar").isDisabled(), false); await foto(p, w, "2-casilla-marcada");
      await p.click("#consentimiento-confirmar"); await hasta(async () => (await p.locator(".consentimiento").count()) === 0, `${donde}: la caja desaparece al confirmar`);
      await hasta(async () => !(await p.locator("#guardar-certificar").isDisabled()), `${donde}: «Certificar» se habilita`); assert.equal(env.cuerpos.length, 0, `${donde}: confirmar no certifica por sí solo`);
      await p.click("#guardar-certificar"); await hasta(async () => env.cuerpos.length === 1, `${donde}: UNA sola petición de certificación, ya sin interrupciones`);
      assert.equal(env.consentimientos.length, 1); assert.deepEqual(env.consentimientos[0], { destinatario: D, confirmo: true }, `${donde}: lo que viaja al confirmar (sin empresa ni persona: salen de la sesión)`);
      assert.equal(env.cuerpos[0].correo, D); assert.equal(env.cuerpos[0].enviar_correo, true, "la petición lleva el MISMO correo confirmado");
      await hasta(async () => (await p.locator(".consentimiento").count()) === 0, `${donde}: la caja desaparece`); await sinDesborde(p, `${donde} tras confirmar`); await foto(p, w, "3-continua");
      // lo registró el servidor REAL (30 días) y se ve en Configuración
      { const l = await api(p, "GET", "/api/correo/destinatarios-prueba"), f = l.json.destinatarios.find((x) => x.destinatario === D); assert.ok(f && f.vence_en, `${donde}: consentimiento real con vigencia`); const dias = (Date.parse(f.vence_en) - Date.now()) / 86400000; assert.ok(dias > 29.5 && dias <= 30.01, `${donde}: vigencia de 30 días (${dias})`); }

      { const consultas = env.consultasEstado; await nueva(p, D); await new Promise((r) => setTimeout(r, 900)); assert.equal(await p.locator(".consentimiento").count(), 0, `${donde}: consentimiento vigente: no se pide otra vez`);
        assert.equal(await p.locator("#guardar-certificar").isDisabled(), false, `${donde}: «Certificar» disponible sin confirmar`); assert.ok(env.consultasEstado - consultas <= 1, `${donde}: a lo sumo UNA consulta por destinatario escrito (fueron ${env.consultasEstado - consultas})`);
        const antes = env.cuerpos.length; await p.click("#guardar-certificar"); await hasta(async () => env.cuerpos.length === antes + 1, `${donde}: certifica directo con el consentimiento vigente`); assert.equal(await p.locator(".consentimiento").count(), 0); }
      // ---------- 2) consentimiento VENCIDO y BAJA: la caja lo explica; la baja se reactiva solo con la confirmación explícita
      for (const [motivo, correo, nota] of [["vencido", `venc${w}.prueba@gmail.com`, /venció/], ["baja", `baja${w}.prueba@gmail.com`, /dado de baja/]]) {
        env.escenario[correo] = motivo; await nueva(p, correo); await p.waitForSelector(".consentimiento", { state: "visible" });
        assert.equal(await p.locator(".consentimiento").getAttribute("data-motivo"), motivo); assert.match(await p.locator(".consentimiento").innerText(), nota, `${donde}: ${motivo}`); await sinDesborde(p, `${donde} ${motivo}`); await foto(p, w, `4-${motivo}`);
        await p.locator(".consentimiento .chk-correo").click(); const antes = env.consentimientos.length; await p.click("#consentimiento-confirmar"); await hasta(async () => env.consentimientos.length === antes + 1, `${donde}: se registra`);
        assert.equal(env.consentimientos[antes].reactivar === true, motivo === "baja", `${donde}: «reactivar» solo para la baja y solo tras la confirmación explícita`);
        await hasta(async () => (await p.locator(".consentimiento").count()) === 0, `${donde}: ${motivo} resuelto`);
        { const k0 = env.cuerpos.length; await hasta(async () => !(await p.locator("#guardar-certificar").isDisabled()), `${donde}: ${motivo}: se habilita`); await p.click("#guardar-certificar"); await hasta(async () => env.cuerpos.length === k0 + 1, `${donde}: ${motivo}: certifica tras confirmar`); }
      }
      // ---------- 3) topes por día: 429 con mensaje claro, SIN caja de confirmación (confirmar no los levanta)
      for (const [esc, correo, texto] of [["tope", `tope${w}.prueba@gmail.com`, /máximo de 3 envíos de prueba por día a este correo/], ["tope_empresa", `topee${w}.prueba@gmail.com`, /máximo de 20 envíos de prueba por día de la empresa/]]) {
        env.escenario[correo] = esc; await nueva(p, correo); await new Promise((r) => setTimeout(r, 700)); assert.equal(await p.locator(".consentimiento").count(), 0, "un tope no es un consentimiento pendiente"); await p.click("#guardar-certificar"); await hasta(async () => texto.test(await p.locator("body").innerText()), `${donde}: mensaje del tope ${esc}`);
        assert.equal(await p.locator(".consentimiento").count(), 0, `${donde}: un tope no ofrece confirmar`); { const b = await p.locator(".err.area-msg").boundingBox(); assert.ok(b && b.y >= 0 && b.y + b.height <= h + 1, `${donde}: el aviso del tope queda a la vista (${JSON.stringify(b)})`); } await sinDesborde(p, `${donde} ${esc}`); if (esc === "tope") { await p.locator(".err.area-msg").scrollIntoViewIfNeeded(); for (let i = 0; i < 80 && (await p.locator("#toasts > *").count()) > 0; i++) await new Promise((r) => setTimeout(r, 100)); await foto(p, w, "5-tope"); }
      }
      await p.context().close();

      // ---------- 4) PRODUCCION: ni texto, ni caja, ni petición de confirmación
      { const o = await ctx(w, h, ua); await entrar(o.p, "ana"); const e2 = await simular(o.p, { ambiente: "PRODUCCION" }); const dp = `real${w}.cliente@dominio-cualquiera.com`;
        await nueva(o.p, dp); await new Promise((r) => setTimeout(r, 700)); assert.equal(e2.consultasEstado, 0, `${donde}: producción NO consulta el estado del destinatario`); const todo = await o.p.locator("#correo-fac").innerText(); assert.ok(!/PRUEBA|prueba|titular|confirm/i.test(todo), `${donde}: producción sin texto de prueba («${todo}»)`);
        await o.p.click("#guardar-certificar"); await hasta(async () => e2.cuerpos.length === 1, `${donde}: producción certifica directo`); await new Promise((r) => setTimeout(r, 400));
        assert.equal(await o.p.locator(".consentimiento").count(), 0); assert.ok(!(await o.p.locator("body").innerText()).includes("documento de PRUEBA de Digifact"), `${donde}: producción sin la confirmación`); assert.equal(e2.consentimientos.length, 0); assert.equal(e2.cuerpos[0].correo, dp); await sinDesborde(o.p, `${donde} producción`); await o.c.close(); }
    }

    { const { p } = await ctx(412, 860, UA_ANDROID); await entrar(p, "ana"); const env = await simular(p), C = "carrera.prueba@gmail.com"; env.escenario[C] = "carrera";
      await nueva(p, C); await new Promise((r) => setTimeout(r, 700)); assert.equal(await p.locator(".consentimiento").count(), 0, "la pantalla cree que está permitido");
      await p.click("#guardar-certificar"); await p.waitForSelector(".consentimiento", { state: "visible" }); assert.equal(env.cuerpos.length, 1, "el servidor respondió 409 (defensa en profundidad)");
      await p.locator(".consentimiento .chk-correo").click(); await p.click("#consentimiento-confirmar"); await hasta(async () => env.cuerpos.length === 2, "ante el 409 del servidor la certificación continúa sola tras confirmar"); await p.context().close(); }
    // ---------- 5) servidor REAL (sin simular): quien certifica confirma sin administrar; el lector y la emisora no; baja con motivo y reversión explícita; Configuración
    { const { p } = await ctx(1100, 820); await entrar(p, "pedro");
      const lec = await api(p, "POST", "/api/correo/destinatarios-prueba/consentir", { destinatario: "lector@gmail.com", confirmo: true }); assert.equal(lec.status, 403, "el lector no confirma"); assert.equal(lec.json.codigo, "no_autorizado");
      const sin = await api(p, "POST", "/api/correo/destinatarios-prueba/consentir", { destinatario: "x@gmail.com" }); assert.ok([400, 403].includes(sin.status)); await p.context().close(); }
    { const { p } = await ctx(1100, 820); await entrar(p, "ana"); await p.goto(srv.url + "/#/config"); await p.waitForSelector('[data-tab="correo"]'); await p.click('[data-tab="correo"]'); await p.waitForSelector('[data-panel="destinatarios-prueba"]');
      const P = '[data-panel="destinatarios-prueba"]'; assert.match(await p.locator(P).innerText(), /Confirmado hasta/, "Configuración muestra la vigencia del consentimiento"); assert.match(await p.locator(P).innerText(), /da de baja|dar de baja|baja/i);
      const D = "cliente1100.prueba@gmail.com", fila = p.locator(`[data-destinatario="${D}"]`); await fila.waitFor({ state: "visible" }); await sinDesborde(p, "Configuración con consentimientos");
      await p.fill("#dest-prueba-motivo", "el titular pidió no recibir más"); await p.locator(`[aria-label="Quitar ${D}"]`).click(); await p.waitForSelector(`[data-destinatario="${D}"]`, { state: "detached" });
      const sinRev = await api(p, "POST", "/api/correo/destinatarios-prueba/consentir", { destinatario: D, confirmo: true }); assert.equal(sinRev.status, 409); assert.equal(sinRev.json.codigo, "destinatario_dado_de_baja"); assert.equal(sinRev.json.reactivar_posible, true);
      const rev = await api(p, "POST", "/api/correo/destinatarios-prueba/consentir", { destinatario: D, confirmo: true, reactivar: true }); assert.equal(rev.status, 201); assert.equal(rev.json.reactivado, true);
      const hist = await api(p, "GET", "/api/correo/destinatarios-prueba/historial"); assert.equal(hist.status, 200); assert.ok(!JSON.stringify(hist.json).includes("pidió no recibir"), "el motivo no se muestra en el historial");
      await p.context().close(); }
    assert.deepEqual(errores, [], "sin errores de página: " + errores.join("; "));
    console.log(`CORREO CONSENTIMIENTO E2E OK (${NAV})`);
  } finally { await nav.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
