// Capturas (390 px) de la lista de productos al tocar «Buscar producto…» y de las sugerencias de «Agregar ítem». Uso: node capturas_busqueda.cjs
const { spawn } = require("child_process"), path = require("path"), fs = require("fs");
const { chromium } = require("playwright"); const { puertoLibre } = require("./puerto_libre.cjs"); const { esperarNueva } = require("./ayudas_nueva.cjs");
(async () => {
  const puerto = await puertoLibre(), hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  await new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("sin servidor")); }, 120000); const f = (d) => { s += d; if (s.includes("Abre:")) { clearTimeout(t); ok(); } }; hijo.stdout.on("data", f); hijo.stderr.on("data", f); });
  const url = `http://127.0.0.1:${puerto}`, dir = path.join(__dirname, "../../docs/diseno/capturas-minimal-pro"); fs.mkdirSync(dir, { recursive: true });
  const nav = await chromium.launch(); const c = await nav.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: "es-GT", serviceWorkers: "block", hasTouch: true, isMobile: true });
  const p = await c.newPage(); await p.goto(url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
  for (const [cod, desc, precio] of [["2000007770010", "[PRUEBA] FER-001 · Martillo de uña 16 oz", "45.50"], ["2000007770020", "[PRUEBA] LIB-002 · Cuaderno rayado 100 hojas", "14.00"], ["2000007770030", "[PRUEBA] SRV-003 · Instalación", "150.00"]])
    await c.request.post(url + "/api/conceptos", { headers: { "x-demo": "1" }, data: { codigo: cod, descripcion: desc, tipo: cod.endsWith("30") ? "servicio" : "bien", unidad_medida: "UNI", precio_unitario: precio } });
  await p.goto(url + "/#/nueva"); await p.reload(); await esperarNueva(p); await p.locator("#buscar-concepto").click(); await p.waitForSelector("#buscar-sug:not([hidden])"); await p.locator("#buscar-concepto").scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(dir, "07-buscar-producto-al-tocar-390.png") });
  await p.keyboard.press("Escape"); await p.evaluate(() => document.activeElement?.blur()); await p.click("#agregar-item"); await p.waitForSelector("#ed-sug:not([hidden])"); await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(dir, "08-agregar-item-sugerencias-390.png") });
  await nav.close(); hijo.kill(); console.log("capturas listas");
})().catch((e) => { console.error(e); process.exit(1); });
