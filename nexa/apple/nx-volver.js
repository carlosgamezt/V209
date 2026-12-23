/* NEXA · v614 · Botón «‹ NEXA» con la versión, igual en todas las apps (teléfono y PC).
   - Cada app pone <span data-nxv></span> donde lo quiere; este archivo lo llena (también lo que se vuelve a pintar después).
   - Lleva a ./#apps (la pantalla Apps de NEXA), como el botón ATRÁS de v584.
   - Versión: version.json (archivo estático que se genera al publicar). Cero consultas a Supabase.
   - Colores que heredan del texto: sirve en claro y en oscuro sin hoja aparte. */
(function () {
  if (window.NXV) return;
  /* v676 · la app abierta se guarda como «última app» al entrar a ella por cualquier camino (antes solo al tocar su mosaico en Apps; en PC se perdía) */
  try { var ap = (location.pathname.match(/(hotel|restaurante|pisos|herreria|pos)\.html$/) || [])[1]; if (ap && !/[?&]demo/.test(location.search) && !/demo/.test(location.hash)) localStorage.setItem('nx_ultima', ap + '.html') } catch (_) { }
  var V = null, K = 'nxv.ver';
  try { V = sessionStorage.getItem(K) } catch (_) { }
  /* v677 · si la pantalla trae su versión sellada al publicar (<meta name="nx-ver">), se muestra esa: es la que de verdad está abierta */
  var MV = document.querySelector('meta[name="nx-ver"]'); MV = MV && /^v\d+$/.test(MV.content) ? MV.content : null; if (MV) V = MV;
  var st = document.createElement('style');
  st.textContent = '.nxv{display:inline-flex;align-items:center;gap:5px;height:32px;padding:0 11px 0 7px;border-radius:16px;background:rgba(120,120,128,.14);color:inherit;text-decoration:none;font:inherit;font-size:14px;font-weight:600;line-height:1;white-space:nowrap;flex:none;-webkit-tap-highlight-color:transparent;transition:background .15s}'
    + '.nxv:hover{background:rgba(120,120,128,.22)}.nxv:active{transform:scale(.97)}.nxv:focus-visible{outline:2px solid #0071E3;outline-offset:2px}'
    + '.nxv svg{width:15px;height:15px;stroke:currentColor;stroke-width:2.4;fill:none;stroke-linecap:round;stroke-linejoin:round}'
    + '.nxv .nxv-v{font-size:12px;font-weight:500;opacity:.62;letter-spacing:0}'
    + '[data-nxv]{display:inline-flex;flex:none}[data-nxv]:empty{display:none}body.demo [data-nxv]{display:none!important}';
  (document.head || document.documentElement).appendChild(st);
  function html() {
    return '<a class="nxv" href="./#apps" aria-label="Volver a NEXA' + (V ? ', versión ' + V : '') + '" title="Volver a NEXA">'
      + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>NEXA' + (V ? '<span class="nxv-v">' + V + '</span>' : '') + '</a>';
  }
  var pend = false;
  function pintar(todo) {
    pend = false;
    var l = document.querySelectorAll(todo ? '[data-nxv]' : '[data-nxv]:empty');
    for (var i = 0; i < l.length; i++) l[i].innerHTML = html();
  }
  function luego() { if (!pend) { pend = true; (window.requestAnimationFrame || setTimeout)(function () { pintar(false) }) } }
  function iniciar() {
    pintar(true);
    if (window.MutationObserver) new MutationObserver(luego).observe(document.body, { childList: true, subtree: true });
  }
  if (document.body) iniciar(); else document.addEventListener('DOMContentLoaded', iniciar);
  if (!MV) try {
    fetch('version.json?_=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null }).then(function (j) {
      if (j && /^v\d+$/.test(j.v || '') && j.v !== V) { V = j.v; try { sessionStorage.setItem(K, V) } catch (_) { } if (document.body) pintar(true) }
    }).catch(function () { });
  } catch (_) { }
  window.NXV = { ver: function () { return V }, pintar: function () { pintar(true) } };
})();
