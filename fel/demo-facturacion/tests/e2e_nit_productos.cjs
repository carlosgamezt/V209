// NIT con el mismo teclado numérico que el CUI (más botón «K»), y productos utilizables desde «Buscar producto…» y «Agregar ítem» (al tocar el campo se ofrecen productos; por nombre, código interno y código de barras).
// Servidor local con PGlite y datos ficticios; 360 y 390 (móvil) y 1100 (PC). Uso: node e2e_nit_productos.cjs
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict");
const { chromium } = require("playwright"); const { puertoLibre } = require("./puerto_libre.cjs"); const { ID, esperarNueva } = require("./ayudas_nueva.cjs");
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
      const sfx = String(ancho), post = (ruta, data) => c.request.post(srv.url + ruta, { headers: { "x-demo": "1" }, data });
      const prod = [[`2000007${sfx}01`, `[PRUEBA] FER-${sfx}1 · Martillo de uña`, "45.50"], [`2000007${sfx}02`, `[PRUEBA] LIB-${sfx}2 · Cuaderno rayado`, "14.00"], [`2000007${sfx}03`, `[PRUEBA] SRV-${sfx}3 · Instalación`, "150.00"]];
      for (const [cod, desc, precio] of prod) assert.equal((await post("/api/conceptos", { codigo: cod, descripcion: desc, tipo: cod.endsWith("03") ? "servicio" : "bien", unidad_medida: "UNI", precio_unitario: precio })).status(), 200, `concepto ${cod}`);
      await p.goto(srv.url + "/#/nueva"); await p.reload(); await esperarNueva(p);

      // ---- 2) NIT: mismo teclado numérico que el CUI; botón «K» solo con NIT
      const modo = () => p.locator(ID).getAttribute("inputmode"), tipo = (t) => p.locator(`.st-op[data-tipo="${t}"]`).click(), k = p.locator("#receptor-k");
      await tipo("CUI"); assert.equal(await modo(), "numeric", `${ancho}: CUI numérico`); assert.equal(await k.isVisible(), false, `${ancho}: sin K en CUI`);
      await tipo("NIT"); assert.equal(await modo(), "numeric", `${ancho}: NIT con el MISMO teclado numérico que el CUI`); assert.equal(await p.locator(ID).getAttribute("type") ?? "text", "text", "nunca type=number (conserva ceros y la K)");
      assert.equal(await k.isVisible(), true, `${ancho}: botón K visible con NIT`); assert.equal(await k.getAttribute("aria-label"), "Agregar la letra K, dígito verificador del NIT");
      await k.click(); assert.equal(await p.locator(ID).inputValue(), "", "sin dígitos, la K no se agrega");
      await p.locator(ID).click(); await p.keyboard.type("0123456"); assert.equal(await p.locator(ID).inputValue(), "0123456", "los ceros iniciales se conservan");
      await k.click(); assert.equal(await p.locator(ID).inputValue(), "0123456K", `${ancho}: la K se agrega al final`);
      assert.equal(await p.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Identificación del receptor", `${ancho}: el foco (y el teclado) siguen en el campo`);
      await k.click(); assert.equal(await p.locator(ID).inputValue(), "0123456K", "una segunda K no se agrega (la K solo puede ser el último carácter)".length ? "0123456K" : "");
      await tipo("EXT"); assert.equal(await modo(), "text", "otro tipo: teclado normal"); assert.equal(await k.isVisible(), false, "sin K en Otro");
      await tipo("CF"); assert.equal(await k.isVisible(), false, "sin K en CF"); await tipo("NIT");

      // ---- 3) productos: al tocar el campo aparecen productos sin escribir; por nombre, código interno y código de barras
      const sug = p.locator("#buscar-sug"), opts = () => sug.locator(".bp-op");
      await p.locator("#buscar-concepto").click(); await sug.waitFor({ state: "visible" }); assert.ok((await opts().count()) >= 1, `${ancho}: al tocar el campo se muestran productos sin escribir`);
      for (const [q, esperado] of [[`FER-${sfx}1`, "Martillo de uña"], ["cuaderno", "Cuaderno rayado"], [prod[2][0], "Instalación"]]) {
        await p.locator("#buscar-concepto").fill(q); await p.waitForFunction((t) => [...document.querySelectorAll("#buscar-sug .bp-op")].some((e) => e.textContent.includes(t)), esperado, { timeout: 8000 });
      }
      await p.locator("#buscar-concepto").fill(`FER-${sfx}1`); await p.waitForFunction(() => document.querySelectorAll("#buscar-sug .bp-op").length >= 1);
      await opts().first().click(); await p.waitForSelector(".it[data-linea]"); assert.match(await p.locator(".it[data-linea]").first().innerText(), /Martillo de uña/); assert.match(await p.locator(".it[data-linea] .it-s").first().innerText(), /^1 × Q\s?45\.50/, "descripción y precio cargados, cantidad 1");
      // modificar cantidad y aplicar descuento desde la edición de la fila
      await p.locator(".it[data-linea]").first().click(); await p.waitForSelector('[data-campo="cantidad"]'); await p.fill('[data-campo="cantidad"]', "3"); await p.selectOption('[data-campo="descuento_tipo"]', "porcentaje"); await p.fill('[data-campo="descuento_valor"]', "10");
      assert.match(await p.locator("#ed-neto").innerText(), /Q\s?122\.85/, "3 × 45.50 − 10 %"); await p.click("#ed-guardar"); await p.waitForFunction(() => /3 × Q\s?45\.50/.test(document.querySelector(".it[data-linea] .it-s")?.textContent ?? ""));

      // ---- «Agregar ítem»: al abrirlo se ofrecen productos; elegir uno carga descripción y precio
      await p.click("#agregar-item"); await p.waitForSelector("#ed-sug:not([hidden])"); assert.ok((await p.locator("#ed-sug .ed-op").count()) >= 1, `${ancho}: «Agregar ítem» ofrece productos al abrir`);
      await p.fill('[data-campo="descripcion"]', `LIB-${sfx}2`); await p.waitForFunction(() => [...document.querySelectorAll("#ed-sug .ed-op")].some((e) => e.textContent.includes("Cuaderno rayado")));
      await p.locator("#ed-sug .ed-op", { hasText: "Cuaderno rayado" }).first().click();
      assert.match(await p.inputValue('[data-campo="descripcion"]'), /Cuaderno rayado/); assert.equal(await p.inputValue('[data-campo="precio_unitario"]'), "14.00", "precio cargado"); assert.equal(await p.inputValue('[data-campo="cantidad"]'), "1");
      assert.equal(await p.evaluate(() => document.activeElement?.getAttribute("data-campo")), "cantidad", "el foco pasa a la cantidad");
      await p.fill('[data-campo="cantidad"]', "2"); assert.match(await p.locator("#ed-neto").innerText(), /Q\s?28\.00/); await p.click("#ed-guardar");
      await p.waitForFunction(() => document.querySelectorAll(".it[data-linea]").length === 2);

      // ---- conjunto de trabajo VACÍO (p. ej. entorno hospedado con estado liviano): se consulta UNA página ligera y aparecen productos
      await p.route(/\/api\/estado(\?|$)/, async (r) => { const resp = await r.fetch(); const j = await resp.json(); j.conceptos = []; await r.fulfill({ response: resp, json: j }); });
      await p.goto(srv.url + "/#/nueva"); await p.reload(); await esperarNueva(p);
      const pedidos = []; p.on("request", (r) => { if (/\/api\/conceptos\?/.test(r.url())) pedidos.push(r.url()); });
      await p.locator("#buscar-concepto").click(); await sug.waitFor({ state: "visible", timeout: 8000 }); assert.ok((await opts().count()) >= 1, `${ancho}: con el conjunto de trabajo vacío igual se ofrecen productos`);
      assert.equal(pedidos.length, 1, `${ancho}: UNA consulta ligera paginada (${pedidos.length})`); assert.match(pedidos[0], /tam=6/);
      await p.locator("#buscar-concepto").fill("Instalación"); await p.waitForFunction(() => [...document.querySelectorAll("#buscar-sug .bp-op")].some((e) => e.textContent.includes("Instalación")), null, { timeout: 8000 });
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${ancho}: sin desborde horizontal`);
      await c.close();
    }
    assert.deepEqual(errores, [], "sin errores de JavaScript: " + errores.join(" | "));
    console.log("OK e2e_nit_productos: NIT con teclado numérico y botón K (360/390/1100), sin K en CUI/CF/Otro, ceros conservados; productos al tocar el campo, por nombre/código interno/código de barras, selección con descripción y precio, cantidad y descuento, «Agregar ítem» con sugerencias y conjunto vacío con una consulta ligera");
  } finally { await nav?.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
