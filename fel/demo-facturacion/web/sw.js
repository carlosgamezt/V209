// Service worker de NEXA FEL: SOLO archivos estáticos públicos de ESTA construcción (HTML, hojas de estilo, scripts, íconos, manifiesto). NUNCA toca /api/ ni guarda respuestas de la API, facturas, PDF, XML, sesiones,
// credenciales ni datos fiscales: sin conexión la aplicación abre, pero no consulta ni certifica nada (las llamadas a la API siempre van directo a la red).
// COHERENCIA: la construcción reemplaza BUILD (huella SHA-256 de TODOS los archivos) y ARCHIVOS (la lista exacta). Se precargan juntos en la caché «fel-est-<BUILD>» y se sirven SIEMPRE de esa misma caché: HTML, JavaScript y CSS
// de un despliegue no se mezclan con los de otro. Una versión nueva se descarga en segundo plano (caché propia) y se activa al abrir la aplicación (si no hay una factura en pantalla) o cuando se cierran las pestañas.
const BUILD = "__BUILD__";
const ARCHIVOS = ["__ARCHIVOS__"];
const CONSTRUIDO = !BUILD.startsWith("__");
const CACHE = `fel-est2-${BUILD}`;   // «est2»: formato corregido (la versión anterior guardaba /index.html con la marca de redirección que Cloudflare Pages le pone, y Chrome rechazaba esa respuesta: ERR_FAILED)
const ESTATICO = /^\/(web\/(css|js|icons)\/[A-Za-z0-9._-]+|app\/(css|js)\/[A-Za-z0-9._-]+|manifest\.webmanifest|index\.html)$/;

if (CONSTRUIDO) {
  // Respuesta LIMPIA para guardar y servir: Cloudflare Pages redirige /index.html a / y una respuesta con «redirected» NO puede entregarse a una navegación (Chrome da ERR_FAILED); se copia sin esa marca.
  const limpia = async (resp) => resp.redirected ? new Response(await resp.blob(), { status: resp.status, statusText: resp.statusText, headers: resp.headers }) : resp;
  const traer = async (a) => { const resp = await fetch(new Request(a === "/index.html" ? "/" : a, { cache: "reload", redirect: "follow" })); if (!resp.ok) throw new Error(`${a}: HTTP ${resp.status}`); return limpia(resp); };
  // sin skipWaiting automático (una versión nueva espera, o la activa la página con «activar» cuando es seguro) EXCEPTO al reemplazar un service worker de formato anterior (puede estar fallando): se activa de inmediato
  self.addEventListener("install", (e) => { e.waitUntil((async () => {
    const c = await caches.open(CACHE); await Promise.all(ARCHIVOS.map(async (a) => c.put(a, await traer(a))));
    if ((await caches.keys()).some((k) => /^fel-est-[0-9a-f]+$/.test(k) || k === "fel-estaticos-v6")) self.skipWaiting();
  })()); });
  self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && /^fel-est(\d|aticos)?-/.test(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
  self.addEventListener("message", (e) => { if (e.data?.tipo === "activar") self.skipWaiting(); });
  self.addEventListener("fetch", (e) => {
    const r = e.request, u = new URL(r.url);
    if (r.method !== "GET" || u.origin !== self.location.origin) return;
    const doc = r.mode === "navigate" && (u.pathname === "/" || u.pathname === "/index.html"), ruta = doc ? "/index.html" : u.pathname;
    if (!doc && !ESTATICO.test(ruta)) return;   // la API y todo lo demás: directo a la red, sin tocar
    // la copia de ESTA construcción (instantánea, sin marca de redirección); si falta o falla algo, SIEMPRE la red: nunca una página de error por culpa de la caché
    e.respondWith((async () => { try { const x = await (await caches.open(CACHE)).match(ruta); if (x && !x.redirected) return x; } catch { /* sigue a la red */ } return fetch(r); })());
  });
} else {
  // sin construcción (servidor local de desarrollo): comportamiento anterior, red primero
  const CACHE_DEV = "fel-estaticos-v6";
  self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE_DEV).then(() => self.skipWaiting())); });
  self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_DEV).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
  self.addEventListener("fetch", (e) => {
    const r = e.request, u = new URL(r.url);
    if (r.method !== "GET" || u.origin !== self.location.origin || !ESTATICO.test(u.pathname)) return;
    e.respondWith(fetch(r).then((resp) => { if (resp.ok) { const copia = resp.clone(); caches.open(CACHE_DEV).then((c) => c.put(r, copia)); } return resp; }).catch(() => caches.match(r).then((x) => x || Response.error())));
  });
}
