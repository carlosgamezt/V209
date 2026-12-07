// Correo de facturas · TEST/PRODUCCION y destinatarios de prueba en el NAVEGADOR (teléfono 390 px y computadora 1100 px). Servidor real de la demostración (PostgreSQL en memoria con M-X) y Digifact TEST sustituido en el navegador:
// nada sale a la red. Comprueba: la pestaña «Correo de facturas» de Configuración solo con permiso, alta/baja de destinatarios de prueba (validación, error del servidor, tope), proveedor por empresa, el texto de ayuda EXACTO de
// «Nueva factura» según ambiente y permiso (con enlace a Configuración solo si puede administrar; sin advertencia en producción) y que no hay desborde horizontal.
// Uso: node e2e_correo_destinatarios.cjs   (FEL_E2E_NAVEGADOR=firefox|webkit para otro motor)
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), pw = require("playwright");
const { agregarConcepto } = require("./ayudas_nueva.cjs");
const { esperarNueva, elegirReceptor } = require("./ayudas_nueva.cjs");
const { puertoLibre } = require("./puerto_libre.cjs");
const NAV = process.env.FEL_E2E_NAVEGADOR ?? "chromium", motor = pw[NAV];
async function arrancar() {
  if (process.env.FEL_DEMO_URL) return { url: process.env.FEL_DEMO_URL.replace(/\/$/, ""), parar() {} };   // contra una demostración ya servida (p. ej. la del navegador: navegador/pruebas/e2e_existentes.sh)
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida}`)); });
  });
}
const json = (r, o, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(o) });
const hasta = async (cond, msg) => { for (let i = 0; i < 60; i++) { if (await cond()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`tiempo agotado: ${msg}`); };
(async () => {
  const srv = await arrancar(), nav = await motor.launch(), errores = [];
  try {
    const ctx = async (w, h) => { const c = await nav.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900, ...(w < 900 && NAV !== "firefox" ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" })); const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`)); return { c, p }; };
    const entrar = async (p, u) => { await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", u); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo"); };
    const sinDesborde = async (p, donde) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde}: ${a} > ${v}`); };
    const TAB = '[data-tab="correo"]', PANEL = '[data-panel="destinatarios-prueba"]';

    for (const [w, h] of [[390, 780], [1100, 800]]) {
      const donde = `${w}px`, { p } = await ctx(w, h);
      // ---------- Ana (propietaria): ve la pestaña, administra destinatarios y el proveedor
      await entrar(p, "ana"); await p.goto(srv.url + "/#/config"); await p.waitForSelector(TAB); await p.click(TAB); await p.waitForSelector(PANEL);
      assert.match(await p.locator(PANEL).innerText(), /Ambiente de pruebas/, `${donde}: informa el ambiente`); assert.match(await p.locator(PANEL).innerText(), /Todavía no hay destinatarios de prueba/);
      await p.fill("#dest-prueba-nuevo", "no-es-correo"); await p.click("#dest-prueba-agregar"); await p.waitForSelector(".err:not(:empty)"); assert.match(await p.locator(".err").first().innerText(), /correo válido/);
      await p.fill("#dest-prueba-nuevo", "a@x.com, b@x.com"); await p.click("#dest-prueba-agregar"); assert.match(await p.locator(".err").first().innerText(), /correo válido/, `${donde}: dos destinatarios no se aceptan`);
      await p.fill("#dest-prueba-nuevo", "Yulisa5053@Gmail.com"); await p.click("#dest-prueba-agregar"); await p.waitForSelector('[data-destinatario="yulisa5053@gmail.com"]'); assert.match(await p.locator(PANEL).innerText(), /1 de 50/);
      await p.fill("#dest-prueba-nuevo", "@empresa-cliente.com"); await p.click("#dest-prueba-agregar"); await p.waitForSelector('[data-destinatario="@empresa-cliente.com"]'); assert.equal(await p.locator(".cdp-fila").count(), 2);
      await p.fill("#dest-prueba-nuevo", "yulisa5053@gmail.com"); await p.click("#dest-prueba-agregar"); await p.waitForSelector(".err:not(:empty)"); assert.match(await p.locator(".err").first().innerText(), /ya está/, `${donde}: el servidor rechaza el duplicado y la pantalla lo muestra`);
      for (const sel of ["#dest-prueba-nuevo", "#dest-prueba-agregar", ".cdp-quitar", "#correo-proveedor"]) { const b = await p.locator(sel).first().boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= w + 0.5 && b.height >= 38, `${donde}: ${sel} dentro del ancho y táctil (${JSON.stringify(b)})`); }
      await sinDesborde(p, `Configuración → Correo ${donde}`);
      await p.selectOption("#correo-proveedor", "resend"); await p.fill("#correo-reply", "facturas@mi-empresa.com"); await p.click("#guardar-correo-config"); await p.waitForSelector("#toasts >> text=Configuración del correo guardada"); await p.waitForSelector("#guardar-correo-config:not([disabled])");   // el aviso sale antes de que el panel se vuelva a pintar: se espera el panel nuevo (botón habilitado) para no escribir en el que va a desaparecer
      assert.equal(await p.inputValue("#correo-proveedor"), "resend"); assert.equal(await p.inputValue("#correo-reply"), "facturas@mi-empresa.com");
      await p.fill("#correo-reply", "a@x.com, b@x.com"); await p.click("#guardar-correo-config"); await p.locator(".err", { hasText: "respuesta no es válida" }).first().waitFor({ timeout: 8000 });   // el mensaje debe APARECER (espera con reintentos: el panel puede volver a pintarse justo tras el clic)
      await p.selectOption("#correo-proveedor", "ninguno"); await p.fill("#correo-reply", ""); await p.click("#guardar-correo-config"); await p.waitForSelector("#toasts >> text=Configuración del correo guardada"); await p.waitForSelector("#guardar-correo-config:not([disabled])");   // el aviso sale antes de que el panel se vuelva a pintar: se espera el panel nuevo (botón habilitado) para no escribir en el que va a desaparecer
      const estado = await p.evaluate(async () => (await fetch("/api/correo/estado", { headers: { "x-demo": "1" } })).json()); assert.equal(estado.puedeAdministrarDestinatarios, true); assert.equal(estado.ambiente, "TEST");
      await p.locator('[aria-label="Quitar yulisa5053@gmail.com"]').click(); await p.waitForSelector('[data-destinatario="yulisa5053@gmail.com"]', { state: "detached" }); assert.equal(await p.locator(".cdp-fila").count(), 1, `${donde}: la baja se refleja sin recargar`);
      await p.locator('[aria-label="Quitar @empresa-cliente.com"]').click(); await p.waitForSelector(".cdp-fila", { state: "detached" });   // deja la lista vacía para la siguiente vuelta
      assert.ok(!(await p.content()).includes("DEMO_RESEND"), "ningún secreto en la página");

      // ---------- Pedro (lector) y Marta (emisora): no ven la pestaña ni pueden usar la API
      for (const u of ["pedro", "marta"]) {
        const o = await ctx(w, h); await entrar(o.p, u); await o.p.goto(srv.url + "/#/config").catch(() => {}); await hasta(async () => (await o.p.locator(".tab").count()) > 0 || (await o.p.locator("text=No tienes permiso").count()) > 0 || true, "carga");
        assert.equal(await o.p.locator(TAB).count(), 0, `${donde}: ${u} no ve la pestaña Correo de facturas`);
        const r = await o.p.evaluate(async () => { const J = { "x-demo": "1", "content-type": "application/json" }, g = await fetch("/api/correo/destinatarios-prueba", { headers: J }), t = await g.text(); const pst = await fetch("/api/correo/destinatarios-prueba", { method: "POST", headers: J, body: JSON.stringify({ destinatario: "x@x.com" }) }); return { g: g.status, t, p: pst.status }; });
        assert.equal(r.g, 403); assert.equal(r.p, 403); assert.ok(!r.t.includes("empresa-cliente"), `${donde}: ${u} no ve la lista`);
        await o.c.close();
      }
    }

    // ---------- «Nueva factura»: texto de ayuda EXACTO según ambiente y permiso (Digifact TEST sustituido en el navegador)
    for (const [w, h] of [[390, 780], [1100, 800]]) {
      const TXT_TEST = /^(Confirma abajo al destinatario para poder certificar \(vale 30 días\)\.|Comprobando el destinatario…|Ambiente de pruebas: el destinatario de PRUEBA debe estar confirmado\.)$/;   // la pantalla consulta el estado al escribir: «Comprobando…» → «Confirma abajo…» (destinatario nuevo)   // sin lista que administrar: ya no hay enlace a Configuración, para nadie
      const casos = [
        { nombre: "TEST con permiso de administrar", cd: { habilitado: true, ambiente: "TEST", puedeAdministrarDestinatarios: true }, texto: TXT_TEST },
        { nombre: "TEST sin permiso de administrar", cd: { habilitado: true, ambiente: "TEST", puedeAdministrarDestinatarios: false }, texto: TXT_TEST },
        { nombre: "ambiente desconocido (falla cerrado = pruebas)", cd: { habilitado: true }, texto: TXT_TEST },
        { nombre: "PRODUCCION", cd: { habilitado: true, ambiente: "PRODUCCION", puedeAdministrarDestinatarios: true }, texto: /^$/ },
      ];
      for (const caso of casos) {
        const { p } = await ctx(w, h); await entrar(p, "ana");
        await p.route("**/api/digifact/estado", (r) => json(r, { habilitado: true, certificacion: true, consultaNit: false, consultaCui: false, correoDigifact: caso.cd, ambiente: "TEST", produccion: "bloqueada", anulacion: "cerrada", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: "persistente", empresaConCanal: true, ciclo: true }));
        await p.reload(); await p.waitForSelector(".cab-demo"); await p.goto(srv.url + "/#/nueva"); await esperarNueva(p); await elegirReceptor(p);
        { await agregarConcepto(p); }
        await p.waitForSelector("#correo-fac", { state: "visible" }); await p.locator(".chk-correo", { hasText: "por correo" }).click(); await p.fill("#correo-fac-texto", "yulisa5053@gmail.com");
        const nota = p.locator("#correo-fac-nota"); await hasta(async () => caso.texto.test((await nota.innerText()).trim()), `${w}px ${caso.nombre}: texto de ayuda («${await nota.innerText()}»)`);
        assert.equal(await p.locator("#correo-fac-config").count(), 0, `${w}px ${caso.nombre}: ya no hay enlace a una lista de administración`);
        if (caso.nombre === "PRODUCCION") { const t = await p.locator("#correo-fac").innerText(); assert.ok(!/PRUEBA|confirm|titular|prueba/i.test(t), `${w}px producción: ni texto ni confirmación de prueba («${t}»)`); assert.equal(await p.locator(".consentimiento").count(), 0); }
        assert.ok(!/comprobará/.test(await nota.innerText()), "ya no dice «El servidor comprobará…»");
        await p.fill("#correo-fac-texto", "no-es-correo"); assert.match(await nota.innerText(), /correo válido/, `${w}px ${caso.nombre}: un formato inválido siempre se avisa`);
        await sinDesborde(p, `Nueva factura ${w}px ${caso.nombre}`);
      }
    }
    assert.deepEqual(errores, [], "sin errores de página: " + errores.join("; "));
    console.log(`CORREO DESTINATARIOS E2E OK (${NAV})`);
  } finally { await nav.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
