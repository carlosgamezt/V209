// Service worker de NEXA FEL: SOLO archivos estáticos públicos de ESTA construcción (HTML, hojas de estilo, scripts, íconos, manifiesto). NUNCA toca /api/ ni guarda respuestas de la API, facturas, PDF, XML, sesiones,
// credenciales ni datos fiscales: sin conexión la aplicación abre, pero no consulta ni certifica nada (las llamadas a la API siempre van directo a la red).
// COHERENCIA: la construcción reemplaza BUILD (huella SHA-256 de TODOS los archivos) y ARCHIVOS (la lista exacta). Se precargan juntos en la caché «fel-est-<BUILD>» y se sirven SIEMPRE de esa misma caché: HTML, JavaScript y CSS
// de un despliegue no se mezclan con los de otro. Una versión nueva se descarga en segundo plano (caché propia) y se activa al abrir la aplicación (si no hay una factura en pantalla) o cuando se cierran las pestañas.
const BUILD = "__BUILD__";
const ARCHIVOS = ["__ARCHIVOS__"];
const CONSTRUIDO = !BUILD.startsWith("__");
const CACHE = `fel-est-${BUILD}`;
const ESTATICO = /^\/(web\/(css|js|icons)\/[A-Za-z0-9._-]+|app\/(css|js)\/[A-Za-z0-9._-]+|manifest\.webmanifest|index\.html)$/;

if (CONSTRUIDO) {
  // sin skipWaiting automático: una versión nueva espera (o la activa la página con el mensaje «activar» cuando es seguro) para no mezclar construcciones en una pantalla abierta
  self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => Promise.all(ARCHIVOS.map((a) => c.add(new Request(a, { cache: "reload" })))))); });
  self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && /^fel-est(aticos)?-/.test(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
  self.addEventListener("message", (e) => { if (e.data?.tipo === "activar") self.skipWaiting(); });
  self.addEventListener("fetch", (e) => {
    const r = e.request, u = new URL(r.url);
    if (r.method !== "GET" || u.origin !== self.location.origin) return;
    const doc = r.mode === "navigate" && (u.pathname === "/" || u.pathname === "/index.html"), ruta = doc ? "/index.html" : u.pathname;
    if (!doc && !ESTATICO.test(ruta)) return;   // la API y todo lo demás: directo a la red, sin tocar
    e.respondWith(caches.open(CACHE).then((c) => c.match(ruta)).then((x) => x || fetch(r)));   // la copia de ESTA construcción (instantánea); si faltara, la red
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
