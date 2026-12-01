// Capturas de la pantalla «Nueva factura» y de «Agregar ítem» (referencias Minimal Pro) con la tipografía real de NEXA (Plus Jakarta Sans).
// Uso: node tests/capturas_minimal_pro.cjs [carpeta-salida] [anchos separados por coma] — servidor real + PGlite, simulado y local.
const { spawn } = require("child_process"), path = require("path"), fs = require("fs"), pw = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs"); const { esperarNueva, elegirTipo, ID, NOMBRE } = require("./ayudas_nueva.cjs");
const SALIDA = path.resolve(process.argv[2] ?? path.join(__dirname, "..", "..", "docs", "diseno", "capturas-minimal-pro")), ANCHOS = (process.argv[3] ?? "390").split(",").map(Number);
const FUENTES = "/tmp/fontdl/package/files";
async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("no arrancó:\n" + s)); }, 120000);
    const f = (d) => { s += d; if (s.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } }; hijo.stdout.on("data", f); hijo.stderr.on("data", f); hijo.on("exit", (c) => { if (c) mal(new Error(`servidor terminó ${c}\n${s}`)); }); });
}
// la tipografía REAL (Plus Jakarta Sans) se sirve desde los archivos del paquete npm oficial: así la captura no depende de la red
async function fuentes(ctx) {
  await ctx.route(/fonts\.googleapis\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: [400, 500, 600, 700, 800].map((w) => `@font-face{font-family:'Plus Jakarta Sans';font-style:normal;font-weight:${w};font-display:block;src:url(https://fonts.gstatic.com/local/${w}.woff2) format('woff2')}`).join("\n") }));
  await ctx.route(/fonts\.gstatic\.com\/local\/(\d+)\.woff2/, (r) => { const w = /local\/(\d+)/.exec(r.request().url())[1]; r.fulfill({ status: 200, contentType: "font/woff2", body: fs.readFileSync(`${FUENTES}/plus-jakarta-sans-latin-${w}-normal.woff2`) }); });
}
const json = (r, o, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(o) });
(async () => {
  fs.mkdirSync(SALIDA, { recursive: true });
  const srv = await arrancar(), nav = await pw.chromium.launch(), errores = [];
  try {
    for (const w of ANCHOS) {
      const movil = w < 900, esc = w === 390 ? 2 : 1, alto = movil ? 844 : 900;
      const c = await nav.newContext({ viewport: { width: w, height: alto }, deviceScaleFactor: esc, hasTouch: movil, ...(movil ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT", timezoneId: "America/Guatemala" });
      await fuentes(c); const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`));
      // ambiente de PRUEBAS con Digifact TEST y correo habilitados (respuestas sustituidas en el navegador; no sale nada a Digifact)
      await p.route("**/api/digifact/estado", (r) => json(r, { habilitado: true, certificacion: true, consultaNit: false, consultaCui: false, correoDigifact: { habilitado: true, ambiente: "TEST" }, ambiente: "TEST", produccion: "bloqueada", anulacion: "cerrada", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: "persistente", empresaConCanal: true, ciclo: true }));
      await p.route("**/api/correo/destinatarios-prueba/estado", (r) => json(r, { estado: "ok", vence_en: new Date(Date.now() + 25 * 864e5).toISOString() }));
      await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
      const lista = async () => { await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300); };
      const foto = async (nombre, completa = true) => { await lista(); await p.screenshot({ path: path.join(SALIDA, `${nombre}-${w}.png`), fullPage: completa }); };
      const anadir = async (desc, cant, precio) => { await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.fill('[data-campo="descripcion"]', desc); await p.fill('[data-campo="cantidad"]', cant); await p.fill('[data-campo="precio_unitario"]', precio); await p.click("#ed-guardar"); await p.waitForSelector(".hoja-item", { state: "detached" }); };
      const nueva = async () => { await p.goto(srv.url + "/#/"); await p.waitForSelector(".cab-demo"); await p.goto(srv.url + "/#/nueva"); await esperarNueva(p); await p.evaluate(() => window.scrollTo(0, 0)); };
      const desborde = async (donde) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (a > v + 1) errores.push(`desborde horizontal en ${donde} (${w}px): ${a} > ${v}`); };
      // 1) CF con tres ítems y la casilla de correo (como la referencia 02)
      await nueva(); await elegirTipo(p, "CF"); await anadir("Cemento gris 42.5 kg", "2", "85"); await anadir("Varilla de hierro 3/8", "3", "35"); await anadir("Tornillo para madera", "10", "1.5");
      await desborde("cf"); await foto("01-nueva-factura-cf");
      // 2) correo marcado con destinatario
      await p.check("#correo-fac-chk"); await p.fill("#correo-fac-texto", "destinatario@ejemplo.com"); await p.waitForTimeout(700); await desborde("correo"); await foto("02-correo-marcado");
      // 3) receptor con NIT y nombre MUY largo
      await nueva(); await elegirTipo(p, "NIT"); await p.fill(ID, "9876543-2"); await p.waitForSelector(NOMBRE); await p.fill(NOMBRE, "Corporación Distribuidora Centroamericana de Materiales de Construcción, Ferretería y Servicios Industriales Sociedad Anónima"); await p.locator(NOMBRE).blur();
      await anadir("Tubo PVC presión 1/2 pulgada, norma ASTM, varilla de 6 metros, uso hidráulico residencial e industrial", "12", "48.75"); await desborde("nit-largo"); await foto("03-nit-nombre-largo");
      // 4) muchos ítems
      await nueva(); await elegirTipo(p, "CF"); for (let i = 1; i <= 12; i++) await anadir(`Producto de prueba número ${i} con descripción un poco extensa`, String(i), String(10 + i * 3.25)); await desborde("muchos"); await foto("04-muchos-items");
      // 5) error visible (sin ítems: «Guardar borrador» muestra el primer problema)
      await nueva(); await elegirTipo(p, "NIT"); await p.fill(ID, "9876543-2"); await p.click("#guardar, #guardar-certificar"); await p.waitForSelector(".err.area-msg:not(:empty)"); await desborde("error"); await foto("05-error-visible");
      // 6) Agregar ítem (nuevo, descripción larga, descuento) y teclado simulado (ventana de poca altura)
      await nueva(); await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.fill('[data-campo="descripcion"]', "Cemento gris 42.5 kg"); await p.fill('[data-campo="cantidad"]', "2"); await p.fill('[data-campo="precio_unitario"]', "85"); await p.locator('[data-campo="precio_unitario"]').blur();
      await foto("06-agregar-item", false);
      await p.fill('[data-campo="descripcion"]', "Cemento gris tipo UGC de 42.5 kg para uso estructural y de acabados, saco con refuerzo de polipropileno, lote certificado"); await p.selectOption('[data-campo="descuento_tipo"]', "porcentaje"); await p.fill('[data-campo="descuento_valor"]', "10"); await foto("07-agregar-item-largo-descuento", false);
      if (movil) { await p.setViewportSize({ width: w, height: 430 }); await p.evaluate(() => document.documentElement.style.setProperty("--vvh", "430px")); await p.locator('[data-campo="cantidad"]').focus(); await foto("08-agregar-item-teclado", false); await p.setViewportSize({ width: w, height: alto }); }
      await p.keyboard.press("Escape"); await p.waitForSelector("#ed-descartar"); await foto("09-confirmar-descarte", false); await p.click("#ed-seguir"); await c.close();
    }
  } finally { await nav.close(); srv.parar(); }
  if (errores.length) { console.error("Errores:", errores); process.exit(1); }
  console.log("Capturas en", SALIDA);
})().catch((e) => { console.error(e); process.exit(1); });
