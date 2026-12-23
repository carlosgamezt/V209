/* NEXA · v677 · Aviso «Nueva versión» en Hotel, Restaurantes, Pisos, Herrería y POS (Planes de Acción tiene el suyo en index.html, con la misma lógica).
   - La versión de esta pantalla viene en <meta name="nx-ver"> (el flujo «Publicar Nexa» la sella al publicar, igual que version.json).
   - Revisa version.json (archivo estático, sin caché). Cero consultas a Supabase.
   - «Actualizar ahora» lleva SIEMPRE a la última versión publicada (aunque haya muchas en medio): antes de recargar confirma
     que el servidor ya entrega esa versión y abre la pantalla con ?nxv=vNNN, una dirección nueva que ninguna caché tiene guardada.
     Así el aviso no vuelve a salir con la misma versión. Si el servidor aún no la entrega, lo dice y no recarga.
   - No se actualiza sola: solo cuando la persona toca «Actualizar ahora» (puede estar cobrando). */
(function () {
  if (window.NXUPD || !/^https?:$/.test(location.protocol)) return;
  var m = document.querySelector('meta[name="nx-ver"]'), YO = (m && m.content) || '';
  try { var q = new URL(location.href); if (q.searchParams.has('nxv')) { q.searchParams.delete('nxv'); history.replaceState(history.state, '', q.pathname + q.search + q.hash) } } catch (_) { }
  if (!/^v\d+$/.test(YO)) return;
  var n = function (v) { return parseInt(String(v || '').replace(/\D/g, ''), 10) || 0 };
  var dormir = function (ms) { return new Promise(function (r) { setTimeout(r, ms) }) };
  function ultima() {
    return fetch('version.json?_=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null })
      .then(function (j) { return j && /^v\d+$/.test(j.v || '') ? j.v : null }).catch(function () { return null });
  }
  function enServidor(v) {
    var u = new URL(location.pathname, location.href); u.searchParams.set('nxv', v);
    return fetch(u.href, { cache: 'reload' }).then(function (r) { return r.ok ? r.text() : '' }).then(function (t) {
      var x = /<meta name="nx-ver" content="(v\d+)">/.exec(t); return x ? x[1] : null
    }).catch(function () { return null });
  }
  var st = document.createElement('style');
  st.textContent = '.nxupd{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 16px);transform:translateX(-50%);z-index:2147483000;box-sizing:border-box;width:min(calc(100vw - 24px),400px);display:flex;align-items:center;gap:10px;padding:10px 10px 10px 16px;border-radius:14px;background:#1d1d1f;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.32),0 0 0 1px rgba(255,255,255,.08);font:600 13px/1.35 Inter,-apple-system,system-ui,sans-serif}'
    + '.nxupd .t{flex:1;min-width:0}.nxupd .t small{display:block;font-weight:500;color:rgba(255,255,255,.66)}'
    + '.nxupd button{flex:none;border:0;border-radius:99px;font:600 13px Inter,-apple-system,system-ui,sans-serif;padding:8px 13px;cursor:pointer;-webkit-tap-highlight-color:transparent}'
    + '.nxupd .p{background:#0071E3;color:#fff}.nxupd .p:disabled{opacity:.7;cursor:default}.nxupd .g{background:transparent;color:rgba(255,255,255,.75)}.nxupd button:active{transform:scale(.97)}'
    + '@media(max-width:760px){.nxupd{bottom:calc(env(safe-area-inset-bottom,0px) + 84px)}}body.demo .nxupd{display:none!important}';
  (document.head || document.documentElement).appendChild(st);
  var caja = null, nueva = null, aplicando = false, ult = 0;
  function mostrar(v) {
    if (caja && caja.isConnected && nueva === v) return;
    if (caja) caja.remove(); nueva = v;
    caja = document.createElement('div'); caja.className = 'nxupd'; caja.setAttribute('role', 'status');
    caja.innerHTML = '<div class="t">Nueva versión de Nexa<small>Tienes ' + YO + ' · última ' + v + '</small></div><button class="g" type="button">Más tarde</button><button class="p" type="button">Actualizar</button>';
    caja.querySelector('.g').onclick = function () { caja.remove() };
    caja.querySelector('.p').onclick = aplicar;
    document.body.appendChild(caja);
  }
  async function aplicar() {
    if (aplicando) return; aplicando = true;
    var b = caja && caja.querySelector('.p'), t = caja && caja.querySelector('.t small');
    if (b) { b.disabled = true; b.textContent = 'Actualizando…' }
    var meta = (await ultima()) || nueva, tiene = null;
    for (var i = 0; i < 5; i++) { if (i) await dormir(i * 3000); tiene = await enServidor(meta); if (tiene && n(tiene) >= n(meta)) break; tiene = null }
    if (!tiene) {
      aplicando = false; if (b) { b.disabled = false; b.textContent = 'Actualizar' }
      if (t) t.textContent = 'La ' + meta + ' aún se está publicando. Intenta en un minuto.'; return;
    }
    try { var rg = await navigator.serviceWorker.getRegistration(); if (rg) rg.update().catch(function () { }) } catch (_) { }
    var u = new URL(location.href); u.searchParams.set('nxv', tiene); location.replace(u.href);
  }
  async function revisar(manual) {
    if ((document.hidden && !manual) || aplicando) return;
    if (!manual && Date.now() - ult < 30000) return; ult = Date.now();
    var v = await ultima(); if (v && n(v) > n(YO)) mostrar(v);
  }
  setTimeout(revisar, 5000); setInterval(revisar, 5 * 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) revisar() });
  window.NXUPD = { ver: YO, revisar: revisar, aplicar: aplicar };
})();
