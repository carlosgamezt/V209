// MEDICIÓN del tiempo de apertura (hasta que se ve el formulario de acceso) con el service worker ANTERIOR frente al NUEVO, en condiciones equivalentes: el mismo navegador (Chromium), el mismo servidor de archivos con
// «Cache-Control: no-store» (como el de producción) y la API simulada igual para ambos. Tres escenarios: apertura EN FRÍO (primera visita), CON CACHÉ (segunda apertura) y CONEXIÓN LENTA (latencia y ancho de banda limitados en el servidor,
// de modo que también afecta al service worker). No toca ningún servicio externo. Uso: node medicion_sw.cjs <carpeta de la página> [repeticiones]
const http = require("http"), fs = require("fs"), path = require("path"), pw = require("playwright");
const DIR = path.resolve(process.argv[2]), N = Number(process.argv[3] ?? 5);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const red = { lat: 0, bw: 0 };   // latencia (ms) y ancho de banda (bytes/s; 0 = sin límite), cambiables entre escenarios
const servidor = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p === "/") p = "/index.html"; const f = path.join(DIR, p);
  if (!f.startsWith(DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const cuerpo = fs.readFileSync(f); servidor.pedidos = (servidor.pedidos ?? 0) + 1; servidor.bytes = (servidor.bytes ?? 0) + cuerpo.length;
  setTimeout(() => {
    res.writeHead(200, { "content-type": MIME[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store", "content-length": cuerpo.length });
    if (!red.bw) return res.end(cuerpo);
    let o = 0; const paso = () => { if (o >= cuerpo.length) return res.end(); const t = cuerpo.subarray(o, o + 16384); o += t.length; res.write(t); setTimeout(paso, (t.length / red.bw) * 1000); }; paso();
  }, red.lat);
});
const mediana = (v) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
async function preparar(ctx) {
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route("**/api/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ autenticado: false, usuarios: [{ clave: "ana", nombre: "Ana", rol: "emisor", descripcion: "" }] }) }));
}
async function abrir(ctx, url) {
  const p = await ctx.newPage(), t0 = Date.now(); servidor.pedidos = 0; servidor.bytes = 0;
  await p.goto(url, { waitUntil: "commit" }); await p.waitForSelector("#login-usuario", { timeout: 90000 }); const ms = Date.now() - t0; const ped = servidor.pedidos, kb = Math.round(servidor.bytes / 1024);
  await p.close(); return { ms, ped, kb };
}
(async () => {
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok)); const url = `http://127.0.0.1:${servidor.address().port}/`;
  const nav = await pw.chromium.launch(), r = { frio: [], cache: [], lenta: [], lentaFrio: [] }, ped = {};
  const nuevo = async () => { const c = await nav.newContext({ viewport: { width: 390, height: 780 } }); await preparar(c); return c; };
  // en frío: contexto nuevo en cada repetición (sin service worker ni caché)
  for (let i = 0; i < N; i++) { const c = await nuevo(); const x = await abrir(c, url); r.frio.push(x.ms); ped.frio = x; await c.close(); }
  // con caché: se abre una vez, se espera a que el service worker termine de instalarse (descarga en segundo plano) y se mide la apertura siguiente
  const c = await nuevo(); await abrir(c, url); const p0 = await c.newPage(); await p0.goto(url); await p0.evaluate(() => navigator.serviceWorker.ready); await new Promise((ok) => setTimeout(ok, 6000)); await p0.close();
  for (let i = 0; i < N; i++) { const x = await abrir(c, url); r.cache.push(x.ms); ped.cache = x; }
  // conexión lenta: latencia 600 ms y 150 KB/s en el servidor; el contexto ya tiene su caché
  red.lat = 600; red.bw = 150 * 1024;
  for (let i = 0; i < Math.min(N, 3); i++) { const x = await abrir(c, url); r.lenta.push(x.ms); ped.lenta = x; }
  // conexión lenta Y en frío (primera visita)
  for (let i = 0; i < Math.min(N, 2); i++) { const c2 = await nuevo(); const x = await abrir(c2, url); r.lentaFrio.push(x.ms); ped.lentaFrio = x; await c2.close(); }
  await c.close(); await nav.close(); servidor.close();
  console.log(JSON.stringify({ carpeta: path.basename(DIR), repeticiones: N, medianas_ms: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, mediana(v)])), todas_ms: r, ultima_apertura_pedidos_y_KB_al_servidor: ped }));
})().catch((e) => { console.error(e); process.exit(1); });
