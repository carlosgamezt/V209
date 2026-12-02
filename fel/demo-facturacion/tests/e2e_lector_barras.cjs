// Lector de códigos de barras Bluetooth/USB (modo teclado HID) en «Nueva factura»: escaneo simple, repetido (suma 1), código inexistente, tecleo humano lento que NO activa el modo,
// ráfaga con foco en un campo de texto que no lo corrompe, campo dedicado «Escanear código», y UNA petición ligera por escaneo (nunca la lista completa).
// Servidor local con PGlite y datos ficticios; viewport 390 (móvil) y 1100 (PC). La CSP del servidor queda ACTIVA (no se usa bypassCSP: solo se esperan selectores). Uso: node e2e_lector_barras.cjs
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict");
const { chromium } = require("playwright"); const { puertoLibre } = require("./puerto_libre.cjs"); const { ID, esperarNueva } = require("./ayudas_nueva.cjs");
async function arrancar() {
  if (process.env.FEL_DEMO_URL) return { url: process.env.FEL_DEMO_URL.replace(/\/$/, ""), parar() {} };   // contra una demostración ya servida (p. ej. la del navegador: navegador/pruebas/e2e_existentes.sh)
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => { let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } }; hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); });
}
(async () => {
  const srv = await arrancar(), errores = []; let nav;
  try {
    nav = await chromium.launch();
    const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const [ancho, alto, movil] of [[390, 844, true], [1100, 800, false]]) {
      const c = await nav.newContext({ viewport: { width: ancho, height: alto }, locale: "es-GT", serviceWorkers: "block", hasTouch: movil, isMobile: movil });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
      const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${ancho} pageerror: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/fonts\.|Failed to load resource|No hay conexión con el servidor de la demostración/.test(m.text())) errores.push(`${ancho} console: ${m.text()}`); });
      await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
      const sufijo = String(ancho);   // códigos distintos por viewport (el catálogo persiste en el servidor de la prueba)
      const post = (ruta, data) => c.request.post(srv.url + ruta, { headers: { "x-demo": "1" }, data });
      for (const [cod, desc, precio] of [[`LB${sufijo}1`, `Lápiz escaneable ${sufijo}`, "5.00"], [`LB${sufijo}10`, `Cuaderno parecido ${sufijo}`, "12.50"], [`LB${sufijo}2`, `Borrador escaneable ${sufijo}`, "3.25"]])
        assert.equal((await post("/api/conceptos", { codigo: cod, descripcion: desc, tipo: "bien", unidad_medida: "UNI", precio_unitario: precio })).status(), 200, `concepto ${cod}`);
      await p.goto(srv.url + "/#/nueva"); await p.reload(); await esperarNueva(p); await p.waitForSelector("#agregar-item");
      const pedidos = []; p.on("request", (r) => { if (/\/api\/conceptos(\?|$)/.test(r.url())) pedidos.push(r.url().replace(srv.url, "")); });
      const lineas = () => p.locator(".it[data-linea]");
      const escanear = async (codigo, { enter = true } = {}) => { await p.keyboard.type(codigo, { delay: 5 }); if (enter) await p.keyboard.press("Enter"); };
      const toast = (t) => p.waitForSelector(`#toasts >> text=${t}`, { timeout: 8000 });
      const cantidad = async (i, n) => {   // el producto aparece al instante en el listado: se espera la línea, NO un aviso de confirmación (sondeo por localizador: no usa waitForFunction, que la CSP estricta bloquea en algunas versiones de Playwright)
        const t0 = Date.now(); let txt = "";
        for (;;) { txt = await p.locator(".it[data-linea] .it-s").nth(i).innerText({ timeout: 500 }).catch(() => ""); if (new RegExp(`^${n} × `).test(txt)) return; if (Date.now() - t0 > 8000) assert.fail(`la línea ${i + 1} no llegó a «${n} ×» (texto: «${txt}»)`); await pausa(50); } };
      const sinAvisosOk = async () => assert.equal(await p.locator("#toasts .toast-ok").count(), 0, "agregar un producto NO muestra aviso de confirmación");

      // 1) escaneo simple con el foco fuera de cualquier campo: agrega UNA línea con cantidad 1 y UNA sola petición ligera
      await p.evaluate(() => document.activeElement?.blur()); pedidos.length = 0;
      await escanear(`LB${sufijo}1`); await cantidad(0, 1); await sinAvisosOk();
      assert.equal(await lineas().count(), 1, `${ancho}: una línea`); assert.match(await lineas().first().innerText(), new RegExp(`Lápiz escaneable ${sufijo}`)); assert.match(await lineas().first().locator(".it-s").innerText(), /^1 × Q\s?5\.00/);
      assert.equal(pedidos.length, 1, `${ancho}: una petición por escaneo (${pedidos.join(" ")})`); assert.match(pedidos[0], /pagina=1/); assert.match(pedidos[0], /tam=50/); assert.match(pedidos[0], new RegExp(`q=LB${sufijo}1(&|$)`), "consulta por código, no el catálogo");
      assert.ok(!pedidos.some((u) => /\/api\/conceptos$/.test(u)), "nunca la lista completa");
      // 2) el mismo código otra vez suma 1 (y no confunde con el código parecido «…10»)
      await escanear(`LB${sufijo}1`); await cantidad(0, 2); await sinAvisosOk();
      assert.equal(await lineas().count(), 1, "sigue una sola línea"); assert.match(await lineas().first().locator(".it-s").innerText(), /^2 × /); assert.equal(pedidos.length, 2, "una petición por escaneo");
      // otro código: segunda línea
      await escanear(`LB${sufijo}2`); await cantidad(1, 1); assert.equal(await lineas().count(), 2); assert.equal(pedidos.length, 3);
      // 3) código inexistente: mensaje claro y no agrega nada
      await escanear("NOEXISTE999"); await toast("no encontrado"); assert.equal(await lineas().count(), 2, "no se agregó nada"); assert.equal(pedidos.length, 4);
      // 4) tecleo humano lento (120 ms entre teclas, con Intro): no activa el modo; el texto queda en el campo y no se consulta nada
      pedidos.length = 0; await p.fill(ID, ""); await p.focus(ID); await p.keyboard.type(`LB${sufijo}1`, { delay: 120 });
      assert.equal(await p.inputValue(ID), `LB${sufijo}1`, "el tecleo humano escribe en el campo normalmente"); await pausa(400);
      assert.equal(await lineas().count(), 2, "tecleo humano: no agrega ítems"); assert.equal(pedidos.length, 0, "tecleo humano: ninguna consulta de conceptos");
      // 5) ráfaga de lector con el foco en un campo de texto con contenido: el campo no se corrompe y el ítem se agrega
      await p.fill(ID, "Texto previo"); await p.focus(ID); await p.keyboard.press("End"); pedidos.length = 0;
      await escanear(`LB${sufijo}1`); await cantidad(0, 3);
      assert.equal(await p.inputValue(ID), "Texto previo", `${ancho}: el campo conserva su texto y no recibe el código`); assert.equal(await lineas().count(), 2); assert.match(await lineas().first().locator(".it-s").innerText(), /^3 × /); assert.equal(pedidos.length, 1);
      // ráfaga rápida SIN Intro (persona muy veloz): el texto vuelve al campo, nada se consulta
      await p.fill(ID, ""); await p.focus(ID); pedidos.length = 0; await p.keyboard.type("abcdef", { delay: 5 }); await pausa(500);
      assert.equal(await p.inputValue(ID), "abcdef", "sin Intro, el texto retenido se devuelve al campo"); assert.equal(pedidos.length, 0);
      // 6) campo dedicado «Escanear código»: acepta el código (escaneado o tecleado) con Intro y se vacía
      await p.fill(ID, ""); await p.locator("#escanear-codigo").focus(); pedidos.length = 0;
      await p.keyboard.type(`LB${sufijo}2`, { delay: 5 }); await p.keyboard.press("Enter"); await cantidad(1, 2); await sinAvisosOk();
      assert.equal(await p.inputValue("#escanear-codigo"), "", "el campo dedicado se vacía"); assert.equal(await lineas().count(), 2); assert.equal(pedidos.length, 1);
      // 7) ningún escaneo trajo la lista completa
      assert.ok(!pedidos.some((u) => /\/api\/conceptos$/.test(u)));
      await c.close();
    }
    assert.deepEqual(errores, [], "sin errores de JavaScript: " + errores.join(" | "));
    console.log("OK e2e_lector_barras: escaneo simple y repetido (suma), código inexistente, tecleo humano sin efecto, ráfaga en un campo sin corromperlo, campo dedicado y una consulta ligera por escaneo (390 y 1100 px)");
  } finally { await nav?.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
