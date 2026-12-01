// Capturas de Nueva factura y Agregar ítem (Minimal Pro) con la TIPOGRAFÍA REAL de NEXA (Plus Jakarta Sans, de Google Fonts) para compararlas con fel/docs/diseno/referencias-minimal-pro/.
// No es parte del CI (necesita la red para las fuentes). Uso: node tests/capturas_minimal_pro.cjs  → fel/docs/diseno/capturas-minimal-pro/*.png
const { spawn } = require("child_process"), path = require("path"), fs = require("fs"), pw = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs"); const { esperarNueva, elegirTipo, ID, NOMBRE } = require("./ayudas_nueva.cjs");
const SAL = path.join(__dirname, "..", "..", "docs", "diseno", "capturas-minimal-pro"); fs.mkdirSync(SAL, { recursive: true });
async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("no arrancó")); }, 120000); const f = (d) => { s += d; if (s.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } }; hijo.stdout.on("data", f); hijo.stderr.on("data", f); });
}
const json = (r, o) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(o) });
const NOMBRE_LARGO = "Corporación Distribuidora Centroamericana de Materiales de Construcción, Ferretería y Servicios Industriales Sociedad Anónima";
(async () => {
  const srv = await arrancar(), nav = await pw.chromium.launch();
  try {
    for (const w of [320, 360, 390, 412, 768, 1024, 1440]) {
      const movil = w < 900, esc = (w === 390 || w === 1440) ? 2 : 1;
      const c = await nav.newContext({ viewport: { width: w, height: movil ? 844 : 900 }, deviceScaleFactor: esc, hasTouch: movil, ...(movil ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      const p = await c.newPage();
      await p.route("**/api/digifact/estado", (r) => json(r, { habilitado: true, certificacion: true, consultaNit: false, consultaCui: false, correoDigifact: { habilitado: true, ambiente: "TEST" }, ambiente: "TEST", produccion: "bloqueada", anulacion: "cerrada", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: "persistente", empresaConCanal: true, ciclo: true }));
      await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
      const fuentes = async () => { await p.evaluate(() => document.fonts.ready); return p.evaluate(() => document.fonts.check("16px 'Plus Jakarta Sans'")); };
      const nueva = async () => { await p.goto(srv.url + "/#/"); await p.waitForSelector(".cab-demo"); await p.goto(srv.url + "/#/nueva"); await esperarNueva(p); };
      const anadir = async (d, q, pr) => { await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.fill('[data-campo="descripcion"]', d); await p.fill('[data-campo="cantidad"]', q); await p.fill('[data-campo="precio_unitario"]', pr); await p.click("#ed-guardar"); await p.waitForSelector(".hoja-item", { state: "detached" }); };
      // la barra inferior es fija: en una captura de página completa aparecería a mitad de la imagen, así que en esas capturas se oculta y se añade una captura de ventana al final (con la barra)
      const foto = async (n, o = {}) => { await p.waitForTimeout(250);
        if (o.completa === false) { await p.screenshot({ path: path.join(SAL, `${n}-${w}.png`) }); return; }
        await p.evaluate(() => window.scrollTo(0, 0)); await p.evaluate(() => document.querySelectorAll(".nav-movil,.hoja-mas").forEach((e) => { e.style.visibility = "hidden"; }));
        await p.screenshot({ path: path.join(SAL, `${n}-${w}.png`), fullPage: true });
        await p.evaluate(() => document.querySelectorAll(".nav-movil,.hoja-mas").forEach((e) => { e.style.visibility = ""; }));
        if (movil && o.final !== false) { await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(150); await p.screenshot({ path: path.join(SAL, `${n}-final-con-barra-${w}.png`) }); } };
      // 1) referencia 02: CF con 3 ítems
      await nueva(); await elegirTipo(p, "CF"); await anadir("Cemento gris 42.5 kg", "2", "85"); await anadir("Varilla de hierro 3/8", "3", "35"); await anadir("Tornillo para madera", "10", "1.50");
      console.log(w, "tipografía real cargada:", await fuentes()); await foto("01-nueva-cf-3-items");
      // 2) NIT con nombre largo + correo marcado
      await nueva(); await elegirTipo(p, "NIT"); await p.fill(ID, "9876543-2"); await p.waitForSelector(NOMBRE); await p.fill(NOMBRE, NOMBRE_LARGO); await p.locator(NOMBRE).blur();
      await anadir("Tubo PVC presión 1/2 pulgada, norma ASTM, varilla de 6 metros, uso hidráulico residencial e industrial con certificación", "12", "48.75"); await anadir("Producto con importe muy grande", "1", "99999999.99");
      await p.click("#correo-fac"); await foto("02-nit-nombre-largo-correo");
      // 3) muchos ítems
      for (let i = 3; i <= 12; i++) await anadir(`Producto de prueba número ${i}`, String(i), "10"); await foto("03-muchos-items");
      // 4) error visible (certificar sin receptor válido / sin ítems)
      await nueva(); await elegirTipo(p, "NIT"); await p.fill(ID, "1"); await p.locator("#guardar-certificar").click().catch(() => {}); await foto("04-error");
      // 5) Agregar ítem (referencia 03)
      await nueva(); await elegirTipo(p, "CF"); await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.fill('[data-campo="descripcion"]', "Cemento gris 42.5 kg"); await p.fill('[data-campo="cantidad"]', "2"); await p.fill('[data-campo="precio_unitario"]', "85"); await foto("05-agregar-item", { completa: false });
      // 6) teclado abierto (solo móvil)
      if (movil) { await p.setViewportSize({ width: w, height: 420 }); await p.evaluate(() => document.documentElement.style.setProperty("--vvh", "420px")); await p.locator('[data-campo="cantidad"]').focus(); await foto("06-agregar-item-teclado", { completa: false }); }
      await c.close();
    }
  } finally { await nav.close(); srv.parar(); }
  console.log(fs.readdirSync(SAL).length, "capturas en", SAL);
})().catch((e) => { console.error(e); process.exit(1); });
