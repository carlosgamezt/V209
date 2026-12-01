// CORREO de la factura en el NAVEGADOR — DECISIÓN OFICIAL: todos los correos salen por DIGIFACT; el módulo propio (Resend/«Enviar por correo» con historial, reenvío manual y Compartir/mailto) NO se ofrece en ninguna pantalla,
// aunque el servidor lo tenga encendido (FEL_CORREO=simulado) o apagado. Comprueba, en servidor real (PGlite) a 320/360/390/430 px, con Ana (propietaria) y Pedro (lector): sin botón «Enviar por correo» en la pantalla emitida, sin
// segundo panel de correo, sin atajo «Correo» en Facturas emitidas mientras Digifact no declare el envío posterior, y sin desbordes. Los flujos del bloque único de correo con el adaptador SIMULADO están en navegador/pruebas/e2e_navegador.cjs.
// Uso: node e2e_correo.cjs   (FEL_E2E_NAVEGADOR=firefox|webkit para otro motor)
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), pw = require("playwright");
const NAV = process.env.FEL_E2E_NAVEGADOR ?? "chromium", motor = pw[NAV];
const { puertoLibre } = require("./puerto_libre.cjs");
async function arrancar(env = {}) {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1", ...env } });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida}`)); });
  });
}

(async () => {
  const srv = await arrancar({ FEL_CORREO: "simulado" }), srvSin = await arrancar(), nav = await motor.launch(), errores = [];
  try {
    const ctxMovil = async (w, h = 844) => { const c = await nav.newContext({ viewport: { width: w, height: h }, hasTouch: true, ...(NAV !== "firefox" ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" })); const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`)); return { c, p }; };
    const entrar = async (p, u, url) => { await p.goto(url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", u); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo"); };
    const sinDesborde = async (p, donde) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde}: ${a} > ${v}`); };
    const certificado = (p, n) => p.evaluate(async (n) => {
      const J = { "x-demo": "1", "content-type": "application/json" }, get = async (r) => (await fetch(r, { headers: J })).json(), post = async (r, b) => (await fetch(r, { method: "POST", headers: J, body: JSON.stringify(b) })).json();
      const est = await get("/api/estado"), cli = est.clientes.find((c) => c.nombre.startsWith("Comercial") || c.nombre.startsWith("Distribuidora")), es = est.establecimientos[0];
      const d = await post("/api/documentos", { cliente_id: cli.id, establecimiento_id: es.id, fecha: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date()), lineas: [{ descripcion: "Servicio de prueba", cantidad: "2", precio_unitario: "100" }] });
      await post(`/api/documentos/${d.documento.id}/estado`, { estado: "revisado", version: d.documento.version });
      const c = await post(`/api/documentos/${d.documento.id}/certificar`, { proveedor: "digifact", escenario: "exito", clave: `clave-e2e-correo-${n}-${Date.now()}` });
      if (c.documento?.estado_fiscal !== "certificado") throw new Error("no se certificó: " + JSON.stringify(c).slice(0, 200));
      return d.documento.id;
    }, n);
    for (const [nombre, s] of [["con el módulo propio encendido (simulado)", srv], ["con el módulo propio apagado", srvSin]]) {
      for (const [usuario, w] of [["ana", 390], ["ana", 320], ["ana", 360], ["ana", 430], ["pedro", 390]]) {
        const { p, c } = await ctxMovil(w); await entrar(p, usuario, s.url); const id = usuario === "ana" ? await certificado(p, `${w}`) : null;
        const idDoc = id ?? await p.evaluate(async () => { const r = await (await fetch("/api/documentos?pagina=1&tam=5&categoria=emitidos", { headers: { "x-demo": "1" } })).json(); return (r.items ?? r)[0]?.id; });
        if (idDoc) { await p.goto(`${s.url}/#/f/${idDoc}`); await p.waitForSelector('[data-panel="emitido"], [data-panel="proceso"], .card', { timeout: 15000 }); await p.waitForTimeout(1500);
          assert.equal(await p.locator('[data-panel="correo"]').count(), 0, `${nombre} · ${usuario} ${w}px: no hay segundo panel de correo`); assert.equal(await p.locator("#emitido-correo-btn, #correo-enviar, #correo-reenviar, #correo-destinatario").count(), 0, `${nombre} · ${w}px: ni botón ni campo de envío propio`);
          assert.equal(await p.locator("#correo-posterior-enviar, #correo-posterior-reenviar, #correo-posterior-corregir").count(), 0, `${nombre} · ${w}px: sin acciones de envío posterior mientras Digifact no las declare`); await sinDesborde(p, `${nombre} ${usuario} ${w}px`); }
        await p.goto(`${s.url}/#/`); await p.waitForSelector(".fila-fac", { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(800);
        { // «Enviar por correo» existe en Facturas emitidas para quien puede enviar (ventana compacta); sin la capacidad del proveedor la ventana dice qué falta y no ofrece enviar; el lector no ve la acción
          const n = await p.locator('.fila-fac [data-accion="correo"]').count(); const puede = usuario === "ana" && /encendido/.test(nombre);   // con el módulo apagado la base no crea los permisos correos.*: nadie ve la acción
          if (puede && id) { assert.ok(n >= 1, `${nombre} · ${usuario} ${w}px: atajo «Correo» presente en Facturas emitidas`); await p.locator('.fila-fac [data-accion="correo"]').first().click(); await p.waitForSelector("#correo-reenvio"); await p.waitForSelector("#reenvio-limite", { timeout: 8000 }); assert.match(await p.locator("#reenvio-limite").innerText(), /pendiente de habilitar con Digifact|no está habilitado en este servidor/); assert.equal(await p.locator("#correo-posterior-enviar").count(), 0, "sin capacidad no se ofrece enviar"); await p.click("#reenvio-cerrar"); }
          if (!puede) assert.equal(n, 0, `${nombre} · ${usuario} ${w}px: sin permiso de envío no hay atajo «Correo»`); }
        await sinDesborde(p, `facturas emitidas ${usuario} ${w}px`);
        await c.close();
      }
    }
    assert.deepEqual(errores, [], "sin errores de página: " + errores.join("; "));
    console.log(`CORREO E2E OK (${NAV})`);
  } finally { await nav.close(); srv.parar(); srvSin.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
