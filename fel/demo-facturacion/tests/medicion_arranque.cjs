// MEDICIÓN de la apertura con sesión y de la entrada a «Nueva factura» (servidor local de la demostración, API con 250 ms de latencia simulada por solicitud, sin service worker para aislar el efecto de la API).
// Mide: primer pintado, momento en que la estructura queda operativa (cabecera y menú), solicitudes y bytes de la API al abrir, y la entrada a Nueva factura. Uso: node medicion_arranque.cjs <carpeta de demo-facturacion> [repeticiones]
const { spawn } = require("child_process"), path = require("path"), pw = require("playwright"), { puertoLibre } = require("./puerto_libre.cjs");
const DIR = path.resolve(process.argv[2]), N = Number(process.argv[3] ?? 5), LAT = 250;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms)), mediana = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
(async () => {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: DIR, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  await new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => mal(new Error("sin arranque")), 120000); const f = (d) => { s += d; if (s.includes("Abre:")) { clearTimeout(t); ok(); } }; hijo.stdout.on("data", f); hijo.stderr.on("data", f); });
  const url = `http://127.0.0.1:${puerto}`, nav = await pw.chromium.launch();
  const c = await nav.newContext({ viewport: { width: 390, height: 780 }, serviceWorkers: "block" });
  let api = [];
  await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await c.route("**/api/**", async (r) => { const t0 = Date.now(); await dormir(LAT); const resp = await r.fetch(); const cuerpo = await resp.body(); api.push({ ruta: new URL(r.request().url()).pathname + new URL(r.request().url()).search, bytes: cuerpo.length, status: resp.status() }); await r.fulfill({ response: resp, body: cuerpo }); });
  const p0 = await c.newPage(); await p0.goto(url); await p0.waitForSelector("#login-usuario"); await p0.selectOption("#login-usuario", "ana"); await p0.fill("#login-clave", "demo1234"); await p0.click("#login-entrar"); await p0.waitForSelector(".cab-demo"); await p0.close();
  const r = { shell: [], fcp: [], reqs: [], bytes: [], nueva: [], reqsNueva: [], bytesNueva: [] }; let rutas = [], rutasNueva = [];
  for (let i = 0; i < N; i++) {
    api = []; const p = await c.newPage(); const t0 = Date.now(); await p.goto(url, { waitUntil: "commit" }); await p.waitForSelector(".cab-demo", { timeout: 60000 }); r.shell.push(Date.now() - t0);
    await p.waitForLoadState("networkidle"); await dormir(800); r.fcp.push(Math.round(await p.evaluate(() => performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0)));
    r.reqs.push(api.length); r.bytes.push(api.reduce((s, x) => s + x.bytes, 0)); rutas = api.map((x) => x.ruta);
    api = []; const t1 = Date.now(); await p.locator('a[href="#/nueva"]').locator('visible=true').first().click(); await p.waitForSelector("#guardar-certificar, #guardar", { timeout: 60000 }); r.nueva.push(Date.now() - t1); await p.waitForLoadState("networkidle"); await dormir(500);
    r.reqsNueva.push(api.length); r.bytesNueva.push(api.reduce((s, x) => s + x.bytes, 0)); rutasNueva = api.map((x) => x.ruta); await p.close();
  }
  console.log(JSON.stringify({ carpeta: path.basename(path.dirname(DIR)), latencia_api_ms: LAT, repeticiones: N, medianas: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, mediana(v)])), todas: r, solicitudes_al_abrir: rutas, solicitudes_al_entrar_a_nueva: rutasNueva }, null, 1));
  await nav.close(); hijo.kill();
})().catch((e) => { console.error(e); process.exit(1); });
