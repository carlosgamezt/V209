// Medición local (sin red real) de agregar un producto ya seleccionado (selección → línea visible) y registro de los importes mostrados para compararlos entre dos versiones del código.
// Uso: OUT=/ruta/salida.json node medicion_producto.cjs   (se ejecuta igual contra una copia del código anterior para comparar). Servidor local con PGlite y datos ficticios.
const { spawn } = require("child_process"), path = require("path"), fs = require("fs");
const { chromium } = require("playwright"); const { puertoLibre } = require("./puerto_libre.cjs"); const { esperarNueva } = require("./ayudas_nueva.cjs");
const RAIZ = process.env.RAIZ_DEMO ? path.resolve(process.env.RAIZ_DEMO) : path.join(__dirname, "..");
(async () => {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: RAIZ, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  const url = await new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("no arrancó\n" + s)); }, 120000); const f = (d) => { s += d; if (s.includes("Abre:")) { clearTimeout(t); ok(`http://127.0.0.1:${puerto}`); } }; hijo.stdout.on("data", f); hijo.stderr.on("data", f); });
  const nav = await chromium.launch(); const sal = { importes: [], tiempos: {} };
  try {
    const c = await nav.newContext({ viewport: { width: 390, height: 844 }, locale: "es-GT", serviceWorkers: "block", hasTouch: true, isMobile: true });
    await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
    const p = await c.newPage();
    await p.goto(url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".c", { timeout: 20000 }).catch(() => {});
    for (const [cod, d, pr] of [["MP1", "Zeta uno", "5.00"], ["MP2", "Zeta dos", "12.35"], ["MP3", "Zeta tres", "3.333333"]])
      await c.request.post(url + "/api/conceptos", { headers: { "x-demo": "1" }, data: { codigo: cod, descripcion: d, tipo: "bien", unidad_medida: "UNI", precio_unitario: pr } });
    await p.goto(url + "/#/nueva"); await p.reload(); await esperarNueva(p); await p.waitForSelector("#agregar-item");
    await p.evaluate(() => { globalThis.__dts = []; document.addEventListener("click", (e) => { if (!e.target.closest?.(".bp-op")) return; const t0 = performance.now(), n = document.querySelectorAll(".it[data-linea]").length;
      const chk = () => { if (document.querySelectorAll(".it[data-linea]").length > n) requestAnimationFrame(() => globalThis.__dts.push(performance.now() - t0)); else requestAnimationFrame(chk); }; chk(); }, true); });
    const obs = async (etq) => sal.importes.push({ etq, netos: await p.locator(".it-neto").allInnerTexts(), sub: await p.locator(".it-s").allInnerTexts(), total: await p.locator(".tot-total").allInnerTexts(), det: await p.locator(".tot-det .tot").allInnerTexts(), problemas: await p.locator(".aviso, .tot-ad, .problemas").allInnerTexts() });
    const escanear = async (cod) => { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.type(cod, { delay: 5 }); await p.keyboard.press("Enter"); await p.waitForTimeout(250); };
    const nombres = ["Zeta uno", "Zeta dos", "Zeta tres"];
    for (let i = 0; i < 24; i++) {   // 24 productos elegidos desde el buscador (tiempo de selección → línea visible)
      await p.fill("#buscar-concepto", nombres[i % 3]); await p.waitForSelector(".bp-op"); const antes = await p.evaluate(() => globalThis.__dts.length);
      await p.locator(".bp-op").first().click(); await p.waitForFunction((a) => globalThis.__dts.length > a, antes, { timeout: 8000 });
      if ([0, 1, 2, 5, 11, 23].includes(i)) await obs("buscador " + (i + 1));
    }
    for (const cod of ["MP1", "MP1", "MP2", "MP3", "MP3"]) { await escanear(cod); await obs("escaneo " + cod); }   // cantidades que cambian
    const dts = await p.evaluate(() => globalThis.__dts), med = (a) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.floor(s.length / 2)] * 10) / 10; };
    sal.tiempos = { n: dts.length, primeras3_ms: dts.slice(0, 3).map((x) => Math.round(x * 10) / 10), medianaMs: med(dts), ultimas5_ms: dts.slice(-5).map((x) => Math.round(x * 10) / 10), max_ms: Math.round(Math.max(...dts) * 10) / 10 };
    const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });   // teléfono de gama media (aprox.)
    const antes = await p.evaluate(() => globalThis.__dts.length); await p.fill("#buscar-concepto", "Zeta"); await p.waitForSelector(".bp-op");
    for (let i = 0; i < 6; i++) { const a = await p.evaluate(() => globalThis.__dts.length); await p.fill("#buscar-concepto", nombres[i % 3]); await p.waitForSelector(".bp-op"); await p.locator(".bp-op").first().click(); await p.waitForFunction((x) => globalThis.__dts.length > x, a, { timeout: 15000 }); }
    const d4 = (await p.evaluate(() => globalThis.__dts)).slice(antes); sal.tiempos.cpu4x = { n: d4.length, medianaMs: med(d4), max_ms: Math.round(Math.max(...d4) * 10) / 10 };
    await obs("final");
  } finally { await nav.close(); hijo.kill(); }
  fs.writeFileSync(process.env.OUT || "/dev/stdout", JSON.stringify(sal, null, 1)); console.log("OK medicion_producto", JSON.stringify(sal.tiempos));
})().catch((e) => { console.error(e); process.exit(1); });
