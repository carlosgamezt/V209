// Service worker de NEXA FEL: (1) la caché guarda SOLO archivos estáticos de UNA construcción (nunca /api/); (2) sin conexión la aplicación abre desde la copia pero la API NO responde (nada se consulta ni se certifica);
// (3) una construcción NUEVA se descarga en segundo plano, se activa al abrir (una recarga) y queda TODO de la misma construcción (HTML, JS y CSS); (4) la apertura con caché no pide archivos al servidor.
// Uso: node e2e_sw.cjs <carpeta de la página construida>
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert/strict"), pw = require("playwright");
const ORIGEN = path.resolve(process.argv[2]), A = fs.mkdtempSync(path.join(os.tmpdir(), "swA-")), B = fs.mkdtempSync(path.join(os.tmpdir(), "swB-"));
fs.cpSync(ORIGEN, A, { recursive: true }); fs.cpSync(ORIGEN, B, { recursive: true });
const buildDe = (d) => /const BUILD = "([0-9a-f]+)"/.exec(fs.readFileSync(path.join(d, "sw.js"), "utf8"))[1];
const sw = fs.readFileSync(path.join(B, "sw.js"), "utf8").replace(buildDe(B), "bbbbbbbbbbbbbbbb"); fs.writeFileSync(path.join(B, "sw.js"), sw);   // construcción B: otra huella y un archivo distinto
fs.appendFileSync(path.join(B, "web/js/main.js"), "\nglobalThis.__CONSTRUCCION__ = 'B';\n"); fs.appendFileSync(path.join(A, "web/js/main.js"), "\nglobalThis.__CONSTRUCCION__ = 'A';\n");
let DIR = A, pedidosApi = 0, pedidos = 0; const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const srv = http.createServer((req, res) => { let p = new URL(req.url, "http://x").pathname; pedidos++; if (p.startsWith("/api/")) { pedidosApi++; res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ autenticado: false, usuarios: [{ clave: "ana", nombre: "Ana", rol: "emisor", descripcion: "" }] })); }
  if (p === "/index.html") { res.writeHead(308, { location: "/" }); return res.end(); }   // como Cloudflare Pages: /index.html redirige a /
  if (p === "/") p = "/index.html"; const f = path.join(DIR, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store" }); res.end(fs.readFileSync(f)); });
(async () => {
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${srv.address().port}/`;
  const nav = await pw.chromium.launch(), c = await nav.newContext({ viewport: { width: 390, height: 780 } }); await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await c.newPage();  await p.goto(url); await p.waitForSelector("#login-usuario"); await p.evaluate(() => navigator.serviceWorker.ready); await new Promise((ok) => setTimeout(ok, 3000));
  // (1) contenido de la caché
  const cont = await p.evaluate(async () => { const o = {}; for (const k of await caches.keys()) o[k] = (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname); return o; });
  const nombres = Object.keys(cont); assert.equal(nombres.length, 1, `una sola caché: ${nombres}`); assert.match(nombres[0], /^fel-est2-[0-9a-f]+$/);
  assert.ok(cont[nombres[0]].length >= 50 && cont[nombres[0]].includes("/index.html") && cont[nombres[0]].includes("/web/js/main.js"), "la construcción completa está en la caché");
  assert.ok(cont[nombres[0]].every((x) => /^\/(web\/(css|js|icons)\/|app\/(css|js)\/|manifest\.webmanifest$|index\.html$)/.test(x)), "SOLO archivos estáticos; ninguna ruta de API ni de datos");
  // (4) la apertura con caché no pide archivos al servidor
  pedidos = 0; pedidosApi = 0; await p.reload(); await p.waitForSelector("#login-usuario"); assert.equal(pedidos - pedidosApi, 0, `con caché NO se piden archivos al servidor (pidió ${pedidos - pedidosApi})`); assert.ok(pedidosApi >= 1, "la API siempre va a la red");
  assert.equal(await p.evaluate(() => globalThis.__CONSTRUCCION__), "A");
  // navegación con parámetros en la URL: abre igual desde la copia
  await p.goto(url + "?utm=1&x=2"); await p.waitForSelector("#login-usuario"); await p.goto(url + "index.html?z=1"); await p.waitForSelector("#login-usuario");
  // (2) sin conexión: abre desde la copia, pero la API no responde
  await c.setOffline(true); await p.reload(); await p.waitForSelector("#app", { timeout: 15000 });
  const sinRed = await p.evaluate(async () => { try { const r = await fetch("/api/sesion"); return "respondió " + r.status; } catch { return "sin respuesta"; } }); assert.equal(sinRed, "sin respuesta", "sin conexión la API NO se sirve de ninguna caché");
  assert.equal(await p.evaluate(() => globalThis.__CONSTRUCCION__), "A", "sin conexión abre la construcción guardada"); await c.setOffline(false);
  // un archivo FALTANTE en la caché se pide a la red (la página abre igual); las cachés de formato anterior se retiran al instalar la construcción siguiente
  await p.evaluate(async () => { const k = (await caches.keys())[0], c = await caches.open(k); await c.delete("/web/js/main.js"); await caches.open("fel-est-0123456789abcdef"); await caches.open("fel-estaticos-v6"); });
  await p.reload(); await p.waitForSelector("#login-usuario"); assert.equal(await p.evaluate(() => globalThis.__CONSTRUCCION__), "A", "con un archivo faltante en la caché, la página abre pidiéndolo a la red");
  await p.evaluate(async () => { const c = await caches.open((await caches.keys()).find((k) => k.startsWith("fel-est2-"))); await c.add("/web/js/main.js"); });   // se repone la entrada (solo para la prueba siguiente)
  // (3) construcción nueva: se instala en segundo plano, se activa al abrir (una recarga) y TODO es de la misma construcción
  DIR = B; await p.reload(); await p.waitForFunction(() => globalThis.__CONSTRUCCION__ === "B", null, { timeout: 30000 }); await p.waitForSelector("#login-usuario");
  const post = await p.evaluate(async () => { const o = {}; for (const k of await caches.keys()) o[k] = (await (await caches.open(k)).keys()).length; return { cajas: o, js: await (await fetch("/web/js/main.js")).text() }; });
  assert.deepEqual(Object.keys(post.cajas), ["fel-est2-bbbbbbbbbbbbbbbb"], `la caché de la construcción anterior se retira: ${Object.keys(post.cajas)}`); assert.ok(post.js.includes("__CONSTRUCCION__ = 'B'"), "JS de la construcción B");
  await nav.close(); srv.close(); console.log("OK e2e_sw: caché solo de archivos estáticos de UNA construcción, sin API ni datos; apertura con caché sin pedir archivos; sin conexión abre pero la API no responde; construcción nueva en segundo plano, una recarga y todo coherente");
})().catch((e) => { console.error(e); process.exit(1); });
