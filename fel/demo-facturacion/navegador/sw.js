// Service worker de la demostracion EN EL NAVEGADOR (reemplaza a web/sw.js en esta variante). Hace TRES cosas y nunca guarda datos de facturas ni sesiones:
//  1) Reenvia a la PAGINA las peticiones GET a /api/* que no pasan por fetch() de la pagina (p. ej. <img src="/api/empresa/logotipo">); la pagina las atiende en el Web Worker.
//  2) Guarda en cache lo ESTATICO (interfaz, motor de base de datos) para volver a abrir la demostracion sin descargar de nuevo y sin conexion.
//  3) No cachea nunca /api/*.
const VERSION = "__VERSION__", CACHE = "fel-nav-" + VERSION, GRANDES = __GRANDES__;
const ESTATICO = /^\/(web\/(css|js|icons)\/[A-Za-z0-9._-]+|app\/(css|js)\/[A-Za-z0-9._-]+|navegador\/[A-Za-z0-9._\/-]+|manifest\.webmanifest|index\.html)?$/;
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/", "/web/css/demo.css", "/app/css/fel.css", "/navegador/puente.js", "/navegador/fuentes/fuentes.css"])).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("fel-nav-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("message", (e) => { if (e.data && e.data.t === "cachear-grandes") e.waitUntil(caches.open(CACHE).then(async (c) => { for (const u of GRANDES) { if (!(await c.match(u))) { try { const r = await fetch(u, { cache: "force-cache" }); if (r.ok) await c.put(u, r); } catch { /* sin red: se reintenta en la proxima visita */ } } } })); });
async function relevar(e) {
  const r = e.request; const cliente = e.clientId ? await self.clients.get(e.clientId) : null;
  if (!cliente) return new Response(JSON.stringify({ codigo: "sin_pagina", mensaje: "No hay página de la demostración para atender esta solicitud." }), { status: 503, headers: { "content-type": "application/json" } });
  const canal = new MessageChannel();
  const resp = new Promise((ok, mal) => { canal.port1.onmessage = (ev) => (ev.data && ev.data.ok ? ok(ev.data) : mal(new Error("sin respuesta"))); setTimeout(() => mal(new Error("tiempo agotado")), 30000); });
  cliente.postMessage({ t: "api", method: r.method, url: r.url, headers: [...r.headers.entries()] }, [canal.port2]);
  try { const d = await resp; return new Response([101, 204, 205, 304].includes(d.status) ? null : d.body, { status: d.status, statusText: d.statusText, headers: d.headers }); }
  catch { return new Response("No disponible", { status: 504 }); }
}
self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== self.location.origin) return;
  if (u.pathname.startsWith("/api/")) { e.respondWith(relevar(e)); return; }
  if (GRANDES.includes(u.pathname)) { e.respondWith(caches.match(r).then((x) => x || fetch(r).then((resp) => { if (resp.ok) { const c = resp.clone(); caches.open(CACHE).then((k) => k.put(r, c)); } return resp; }))); return; }   // inmutables (nombre con huella): cache primero
  if (r.mode === "navigate" || ESTATICO.test(u.pathname)) {   // red primero (la version mas nueva); la copia solo sirve sin red. Nunca se mezclan versiones: todo el paquete cambia junto.
    e.respondWith(fetch(r).then((resp) => { if (resp.ok && u.pathname !== "/sw.js") { const c = resp.clone(); caches.open(CACHE).then((k) => k.put(r.mode === "navigate" ? "/" : r, c)); } return resp; }).catch(() => caches.match(r.mode === "navigate" ? "/" : r, { ignoreSearch: true }).then((x) => x || Response.error())));
  }
});
