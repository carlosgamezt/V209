// Teclado inteligente de identificación (numérico ↔ alfanumérico, conserva valor/cursor/foco, «Otro» explícito, sin consulta de ID extranjera, nueva factura vuelve a numérico)
// y nombres de receptores SIEMPRE en mayúsculas (escribir, pegar, tildes/Ñ, cursor; nombre oficial de Digifact intacto). 360/390 (móvil) y 1100 (PC). Uso: node e2e_teclado_mayusculas.cjs
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict");
const { chromium } = require("playwright"); const { puertoLibre } = require("./puerto_libre.cjs"); const { ID, NOMBRE, esperarNueva, tipoActual, elegirTipo } = require("./ayudas_nueva.cjs");
async function arrancar() {
  if (process.env.FEL_DEMO_URL) return { url: process.env.FEL_DEMO_URL.replace(/\/$/, ""), parar() {} };
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => { let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } }; hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); });
}
(async () => {
  const srv = await arrancar(), errores = []; let nav;
  try {
    nav = await chromium.launch();
    for (const [ancho, alto, movil] of [[360, 780, true], [390, 844, true], [1100, 800, false]]) {
      const c = await nav.newContext({ viewport: { width: ancho, height: alto }, locale: "es-GT", serviceWorkers: "block", hasTouch: movil, isMobile: movil });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
      const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${ancho} pageerror: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/fonts\.|Failed to load resource|No hay conexión con el servidor de la demostración/.test(m.text())) errores.push(`${ancho} console: ${m.text()}`); });
      await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
      const lookups = []; p.on("request", (r) => { if (/\/api\/receptores\/(nit|cui)/.test(r.url())) lookups.push(r.url()); });
      await p.goto(srv.url + "/#/nueva"); await p.reload(); await esperarNueva(p);
      const modo = () => p.locator(ID).getAttribute("inputmode"), T = p.locator("#receptor-teclado"), K = p.locator("#receptor-k"), activo = () => p.evaluate(() => document.activeElement?.getAttribute("aria-label"));

      // ---- A) teclado inteligente
      await elegirTipo(p, "NIT"); assert.equal(await modo(), "numeric", `${ancho}: NIT numérico por omisión`); assert.equal(await T.isVisible(), true, "botón de teclado con NIT"); assert.equal(await T.getAttribute("aria-label"), "Cambiar a teclado alfanumérico");
      const caja = await T.boundingBox(); assert.ok(caja.width >= 40 && caja.height >= 40, `${ancho}: objetivo táctil ≥ 40 px (${Math.round(caja.width)}×${Math.round(caja.height)})`);
      await p.locator(ID).click(); await p.keyboard.type("0123456"); await p.locator(ID).evaluate((e) => e.setSelectionRange(3, 3)); lookups.length = 0;
      await T.click();   // NIT → alfanumérico: pasa EXPLÍCITAMENTE a «Otro», sin perder valor, foco ni cursor
      assert.equal(await tipoActual(p), "EXT", `${ancho}: el tipo pasó a «Otro» de forma visible`); assert.equal(await p.locator(ID).inputValue(), "0123456", "el valor se conserva (con ceros)"); assert.equal(await modo(), "text", "teclado alfanumérico");
      assert.equal(await activo(), "Identificación del receptor", "el foco sigue en el campo"); assert.equal(await p.locator(ID).evaluate((e) => e.selectionStart), 3, "el cursor se conserva"); assert.equal(await K.isVisible(), false, "sin K en «Otro»");
      assert.equal(await T.getAttribute("aria-label"), "Cambiar a teclado numérico"); await p.waitForSelector("#toasts >> text=Otro");
      await p.keyboard.type("ab"); await p.locator(ID).blur(); await p.waitForTimeout(900); assert.deepEqual(lookups, [], `${ancho}: un identificador extranjero NO se consulta (ni real ni simulada) al escribir ni al salir`);
      assert.equal(await tipoActual(p), "EXT");
      await T.click(); assert.equal(await modo(), "numeric", "el mismo botón regresa al numérico"); assert.equal(await tipoActual(p), "EXT", "el tipo no cambia solo"); assert.equal(await p.locator(ID).inputValue(), "012ab3456", "el valor escrito se conserva al alternar");
      assert.deepEqual(lookups, [], "alternar no consulta nada");
      await elegirTipo(p, "NIT"); assert.equal(await modo(), "numeric"); assert.equal(await K.isVisible(), true);
      await elegirTipo(p, "CUI"); assert.equal(await T.isVisible(), false, "sin botón de teclado en CUI"); await elegirTipo(p, "CF"); assert.equal(await T.isVisible(), false, "sin botón de teclado en CF");
      await elegirTipo(p, "EXT"); assert.equal(await modo(), "text", "«Otro» elegido directamente: alfanumérico"); assert.equal(await T.isVisible(), true);
      // nueva factura: vuelve a numérico por defecto (estado por factura)
      await p.goto(srv.url + "/#/documentos"); await p.goto(srv.url + "/#/nueva"); await p.reload(); await esperarNueva(p); await elegirTipo(p, "NIT"); assert.equal(await modo(), "numeric", `${ancho}: una factura nueva vuelve al teclado numérico`);

      // ---- B) nombres en mayúsculas
      await elegirTipo(p, "EXT"); await p.fill(ID, "AB123456"); await p.waitForSelector(NOMBRE); await p.locator(NOMBRE).click();
      await p.keyboard.type("abc"); assert.equal(await p.locator(NOMBRE).inputValue(), "ABC", `${ancho}: se convierte mientras se escribe`);
      await p.keyboard.press("Home"); await p.keyboard.press("ArrowRight"); await p.keyboard.type("x"); assert.equal(await p.locator(NOMBRE).inputValue(), "AXBC"); assert.equal(await p.locator(NOMBRE).evaluate((e) => e.selectionStart), 2, "el cursor queda donde estaba");
      await p.locator(NOMBRE).fill(""); await p.locator(NOMBRE).click(); await p.evaluate(() => document.execCommand("insertText", false, "pegado con tildes: ñandú pérez, s. a.")); assert.equal(await p.locator(NOMBRE).inputValue(), "PEGADO CON TILDES: ÑANDÚ PÉREZ, S. A.", "pegar: mayúsculas con tildes y Ñ");
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${ancho}: sin desborde horizontal`);
      // nombre OFICIAL (Digifact): no se reescribe aunque no esté en mayúsculas
      await p.route(/\/api\/receptores\/nit/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ origen: "digifact_test", simulado: false, encontrado: true, nit: "7654321K", nombre: "Distribuidora Oficial, S.A." }) }));
      await p.locator(NOMBRE).fill(""); await elegirTipo(p, "NIT"); await p.fill(ID, "7654321K"); await p.locator(ID).press("Enter"); await p.waitForFunction((s) => document.querySelector(s)?.value === "Distribuidora Oficial, S.A.", NOMBRE, { timeout: 8000 });
      assert.equal(await p.locator(NOMBRE).inputValue(), "Distribuidora Oficial, S.A.", `${ancho}: el nombre oficial conserva su contenido`);
      await p.unroute(/\/api\/receptores\/nit/);
      await c.close();
    }
    assert.deepEqual(errores, [], "sin errores de JavaScript: " + errores.join(" | "));
    console.log("OK e2e_teclado_mayusculas: teclado numérico/alfanumérico (valor, foco y cursor conservados, «Otro» explícito, sin consulta de ID extranjera, nueva factura numérica) y nombres en mayúsculas al escribir/pegar con cursor, nombre oficial intacto (360/390/1100)");
  } finally { await nav?.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
