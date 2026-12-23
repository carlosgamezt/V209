/* Service worker de Nexa (v715).
   Primero red y, si no hay internet, la copia guardada. También muestra los avisos push. No toca datos ni fotos. */
const CACHE = 'pa-shell-nexacorp-v715';
const SHELL = ['./', './index.html', './config.js', './supabase.js', './manifest.webmanifest', './icon-192.png?v=424', './icon-512.png?v=424', './apple-touch-icon.png?v=424', './badge-96.png?v=424'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('pa-shell-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
/* Arranque rápido: los archivos fijos (librería, íconos) salen de la copia guardada al instante y se renuevan por detrás.
   index.html y config.js usan la red, pero si tarda más de 2.5 s se abre la copia guardada (no queda la pantalla en blanco). */
const FIJOS = /\/(supabase\.js|591\.supabase\.js|[^/]*\.png|manifest\.webmanifest)$/;
const guardar = (req, res) => { if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)) } return res };
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const u = new URL(req.url);
  if (u.pathname.endsWith('/version.json')) return;
  /* v677 · «Actualizar» abre ?nxv=vNNN: siempre de la red (sin la espera de 2.5 s que podía mostrar la copia vieja) y la copia
     guardada de la pantalla (./ e index.html, o la app) se reemplaza por la nueva, para que al volver a abrir no salga la anterior. */
  if (u.searchParams.has('nxv')) {
    e.respondWith(fetch(req).then(r => {
      if (r && r.ok && r.type === 'basic') {
        const plano = u.origin + u.pathname, raiz = /\/(index\.html)?$/.test(u.pathname);
        const c1 = r.clone(), c2 = raiz ? r.clone() : null;
        caches.open(CACHE).then(c => { c.put(raiz ? new URL('./', self.registration.scope).href : plano, c1); if (c2) c.put(new URL('./index.html', self.registration.scope).href, c2) });
      }
      return r;
    }).catch(() => caches.match(u.origin + u.pathname).then(h => h || caches.match('./index.html'))));
    return;
  }
  if (FIJOS.test(u.pathname)) {
    e.respondWith(caches.match(req).then(hit => { const red = fetch(req).then(r => guardar(req, r)).catch(() => hit); return hit || red }));
    return;
  }
  e.respondWith((async () => {
    const hit = await caches.match(req);
    const red = fetch(req).then(r => guardar(req, r));
    if (!hit) return red.catch(() => caches.match('./index.html'));
    const espera = new Promise(ok => setTimeout(() => ok(hit), 2500));
    return Promise.race([red.catch(() => hit), espera]);
  })());
});
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json() } catch (_) { d = { body: e.data ? e.data.text() : '' } }
  try { self.navigator.setAppBadge && self.navigator.setAppBadge() } catch (_) {}
  if (d.refresh) {
    /* repone el aviso fijo (y el numerito del ícono) si el usuario lo borró; siempre muestra algo para cumplir con el permiso de avisos */
    e.waitUntil((async () => {
      const n = Number(d.pend) || 0
      await pendSet(n); if (typeof d.kind === 'string') await kindSet(d.kind); if (typeof d.lab === 'string') await labSet(n > 0 ? d.lab : '')
      if (n > 0 && (await pendOnGet())) { await pendShow(n); return }
      try { await self.registration.showNotification('Nexa', { tag: 'nexa-refresh', silent: true, body: '' }); (await self.registration.getNotifications({ tag: 'nexa-refresh' })).forEach(x => x.close()) } catch (_) {}
    })())
    return
  }
  e.waitUntil((async () => { await self.registration.showNotification(d.title || 'Nexa', { body: d.body || '', icon: 'icon-192.png?v=424', badge: 'badge-96.png?v=424', tag: d.pid || 'nexa', data: { pid: d.pid || null } }); if (typeof d.pend === 'number' && (await kindGet()) !== 'dl') { await pendSet(d.pend); const m = /envió evidencias/i.test(d.body || '') && /^Nexa · (.+)$/.exec(d.title || ''); if (m) await labSet(m[1]); await pendShow(d.pend) } })())
});
self.addEventListener('notificationclick', e => {
  e.notification.close(); const nd = e.notification.data || {}, pid = nd.pid, go = nd.go;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => {
    for (const c of l) { if ('focus' in c) { c.postMessage({ pa: pid, go }); return c.focus() } }
    return clients.openWindow(new URL('./' + (pid ? '?pa=' + encodeURIComponent(pid) : go ? '?go=' + encodeURIComponent(go) : ''), self.registration.scope).href)
  }))
});

/* Aviso fijo "N planes por revisar": se vuelve a mostrar si lo deslizas, hasta que ya no haya pendientes. */
const PEND_URL = './__pend';
async function pendGet() { try { const r = await (await caches.open('pa-state')).match(PEND_URL); return r ? parseInt(await r.text(), 10) || 0 : 0 } catch (_) { return 0 } }
async function pendSet(n) { try { await (await caches.open('pa-state')).put(PEND_URL, new Response(String(n))) } catch (_) {} }
async function pendOnGet() { try { const r = await (await caches.open('pa-state')).match('./__pendon'); return r ? (await r.text()) !== '0' : true } catch (_) { return true } }
async function labGet() { try { const r = await (await caches.open('pa-state')).match('./__pendlab'); return r ? await r.text() : '' } catch (_) { return '' } }
async function labSet(v) { try { await (await caches.open('pa-state')).put('./__pendlab', new Response(String(v || ''))) } catch (_) {} }
async function kindGet() { try { const r = await (await caches.open('pa-state')).match('./__pendkind'); return r ? await r.text() : '' } catch (_) { return '' } }
async function kindSet(v) { try { await (await caches.open('pa-state')).put('./__pendkind', new Response(String(v || ''))) } catch (_) {} }
async function pendShow(n) {
  try { self.navigator.setAppBadge && (n > 0 ? self.navigator.setAppBadge(n) : self.navigator.clearAppBadge()) } catch (_) {}
  const old = await self.registration.getNotifications({ tag: 'nexa-pend' });
  const lab = await labGet(), kind = await kindGet();
  if (n <= 0 || !(await pendOnGet())) { old.forEach(x => x.close()); return }
  if (n <= 0) { old.forEach(x => x.close()); return }
  return self.registration.showNotification('Nexa', { body: (kind === 'dl' ? (n === 1 ? '1 plan por descargar' : n + ' planes por descargar') : (n === 1 ? '1 plan por revisar' : n + ' planes por revisar')) + (lab ? ' · ' + lab : ''), tag: 'nexa-pend', renotify: false, silent: true, requireInteraction: true, icon: 'icon-192.png?v=424', badge: 'badge-96.png?v=424', data: { pid: null, pend: 1, go: 'pend' } });
}
self.addEventListener('message', e => {
  const d = e.data || {}; if (typeof d.pend !== 'number') return;
  e.waitUntil((async () => { if (typeof d.lab === 'string') await labSet(d.pend > 0 ? d.lab : ''); if (typeof d.kind === 'string') await kindSet(d.kind); if (typeof d.on === 'boolean') await (await caches.open('pa-state')).put('./__pendon', new Response(d.on ? '1' : '0')); await pendSet(d.pend); if (d.pend <= 0 || !d.show) { const o = await self.registration.getNotifications({ tag: 'nexa-pend' }); if (d.pend <= 0 || o.length) o.forEach(x => x.close()); if (d.pend > 0) return; return } await pendShow(d.pend) })());
});
self.addEventListener('notificationclose', e => {
  if (e.notification.tag !== 'nexa-pend') return;
  e.waitUntil((async () => { const n = await pendGet(); if (n > 0) await pendShow(n) })());
});
