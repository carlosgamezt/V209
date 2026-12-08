/* NEXA · tema Claro / Oscuro / Automático (v580, contraste AA v587). Solo presentación: no toca datos, permisos ni Supabase.
   - Se carga en el <head> de cada app: <script src="apple/tema.js" data-oscuro="apple/oscuro-xxx.css"></script>
   - Automático por omisión (sigue al teléfono o a la computadora). La elección se guarda en este dispositivo (localStorage nexa_tema)
     y vale para todas las apps de Nexa (mismo dominio).
   - La hoja oscura solo se descarga cuando hace falta: quien usa Claro no descarga nada extra.
   - Botones de elección: cualquier elemento con data-nx-tema="claro|oscuro|auto" (se marcan con la clase selected).
   - Las impresiones y facturas siguen en blanco: la hoja oscura va dentro de @media screen.
   - Interruptor de apagado: localStorage nexa_tema_off=1 deja todo en claro como antes. */
(function () {
  var D = document.documentElement, K = 'nexa_tema', me = document.currentScript, HOJA = me && me.dataset.oscuro;
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : { matches: false, addEventListener: function () {} };
  function lee(k) { try { return localStorage.getItem(k) } catch (_) { return null } }
  function elegido() { var t = lee(K); return t === 'claro' || t === 'oscuro' ? t : 'auto' }
  function real() { if (lee('nexa_tema_off') === '1') return 'claro'; var t = elegido(); return t === 'auto' ? (mq.matches ? 'oscuro' : 'claro') : t }
  var cargada = false;
  function hoja(sincrono) {
    if (cargada || !HOJA) return; cargada = true;
    var href = HOJA + (HOJA.indexOf('?') < 0 ? '?v=587' : '');
    if (sincrono && document.readyState === 'loading') document.write('<link rel="stylesheet" id="nx-oscuro" href="' + href + '">');
    else { var l = document.createElement('link'); l.rel = 'stylesheet'; l.id = 'nx-oscuro'; l.href = href; document.head.appendChild(l) }
  }
  /* Colores que la app pone por código (estilos en línea y gráficas SVG): se traducen al pasar a oscuro y se restauran al volver. */
  var PAL = [[3, [255, 69, 58]], [25, [255, 159, 10]], [52, [255, 214, 10]], [135, [48, 209, 88]], [178, [102, 212, 207]], [192, [64, 200, 224]], [218, [10, 132, 255]], [252, [94, 92, 230]], [280, [191, 90, 242]], [345, [255, 55, 95]]];
  /* Contraste AA: texto de color más claro; fondo sólido (con letra blanca) más profundo. */
  var TXT = { '255,69,58': [255, 129, 121], '10,132,255': [93, 174, 255], '94,92,230': [158, 157, 240], '255,55,95': [255, 123, 149], '191,90,242': [211, 143, 246] };
  var FON = { '255,69,58': [215, 0, 21], '10,132,255': [0, 113, 227], '94,92,230': [88, 86, 214], '255,55,95': [211, 15, 69], '191,90,242': [154, 69, 200] };
  function rgb(c) {
    c = String(c || '').trim().toLowerCase(); if (c === 'white') c = '#fff'; if (c === 'black') c = '#000';
    var m = c.match(/^#([0-9a-f]{3,8})$/), h;
    if (m) { h = m[1]; if (h.length < 5) h = h.split('').map(function (x) { return x + x }).join(''); return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16), h.length === 8 ? parseInt(h.substr(6, 2), 16) / 255 : 1] }
    m = c.match(/^rgba?\(([^)]*)\)/); if (!m) return null;
    var p = m[1].split(/[\s,\/]+/).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  function sal(r, g, b, a) { return a >= .999 ? 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')' : 'rgba(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ',' + (+a.toFixed(3)) + ')' }
  function gris(v, a) { return sal(v, v, v + 2, a) }
  function mapa(c, papel, soloGris) {
    var x = rgb(c); if (!x) return null;
    var r = x[0] / 255, g = x[1] / 255, b = x[2] / 255, M = Math.max(r, g, b), n = Math.min(r, g, b), l = (M + n) / 2, d = M - n, h = 0, a = x[3];
    if (d) { h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360 }
    var sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    if (Math.max(x[0], x[1], x[2]) - Math.min(x[0], x[1], x[2]) >= 20 && !(l < .5 && sat < .25)) {
      if (soloGris) return null;
      if (papel === 'texto' && l > .85) return null;
      var v = PAL.reduce(function (m, p) { var dd = Math.min(Math.abs(p[0] - h), 360 - Math.abs(p[0] - h)); return dd < m[0] ? [dd, p[1]] : m }, [999, null])[1];
      if (papel === 'texto') { v = TXT[v.join()] || v; return sal(v[0], v[1], v[2], a) }
      if (papel === 'linea') return sal(v[0], v[1], v[2], l > .8 ? a * .45 : a);
      if (l > .82) return sal(v[0], v[1], v[2], a * .2);
      if (a >= .5) v = FON[v.join()] || v;
      return sal(v[0], v[1], v[2], a);
    }
    if (papel === 'texto') { if (l > .97) return null; return gris(Math.round(l <= .13 ? 245 : l <= .5 ? 245 - (l - .13) / .37 * 93 : l <= .75 ? 152 - (l - .5) / .25 * 10 : 142), a < 1 ? Math.max(a, .85) : a) }
    if (papel === 'linea') return l > .97 ? '#1c1c1e' : gris(l >= .9 ? 56 : l >= .8 ? 72 : 99, a);
    if (a < .5 && l < .3) return sal(255, 255, 255, Math.min(1, a * 1.6));
    return gris(l >= .985 ? 28 : l >= .94 ? 44 : l >= .88 ? 58 : l >= .75 ? 72 : l >= .45 ? 99 : 58, a);
  }
  var PROPS = [['color', 'texto'], ['background-color', 'fondo'], ['border-color', 'linea'], ['border-top-color', 'linea'], ['border-bottom-color', 'linea'], ['border-left-color', 'linea'], ['border-right-color', 'linea'], ['outline-color', 'linea']];
  var tocados = [], NO = '.nx-claro,.nx-claro *,svg.kr,svg.kr *'; /* .nx-claro: zonas que deben verse siempre en claro (vista de factura, etc.) */
  function uno(e) {
    if (e.__nxo || (e.closest && e.closest(NO.split(',')[0]))) return;
    if (e.closest && e.closest('svg.kr')) return;
    var o = null, svg = e instanceof SVGElement;
    if (svg) {
      var t = /^(text|tspan)$/i.test(e.tagName), f = e.getAttribute('fill'), s = e.getAttribute('stroke'), nv;
      if (f && (nv = mapa(f, t ? 'texto' : 'fondo', !t))) { o = o || {}; o.fill = f; e.setAttribute('fill', nv) }
      if (s && (nv = mapa(s, 'linea', true))) { o = o || {}; o.stroke = s; e.setAttribute('stroke', nv) }
    }
    var st = e.getAttribute && e.getAttribute('style');
    if (st && /#|rgb|white|black/i.test(st)) {
      var cambio = false;
      PROPS.forEach(function (pp) { var v = e.style.getPropertyValue(pp[0]), n; if (v && (n = mapa(v, pp[1], svg && pp[1] !== 'texto'))) { e.style.setProperty(pp[0], n, e.style.getPropertyPriority(pp[0])); cambio = true } });
      if (cambio) { o = o || {}; o.__s = st }
    }
    if (o) { e.__nxo = o; tocados.push(e) }
  }
  function pasar(raiz) { if (D.dataset.tema !== 'oscuro') return; raiz = raiz && raiz.querySelectorAll ? raiz : document; if (raiz.nodeType === 1) uno(raiz); var l = raiz.querySelectorAll('[style],svg [fill],svg [stroke]'); for (var i = 0; i < l.length; i++) uno(l[i]) }
  function restaurar() { tocados.forEach(function (e) { var o = e.__nxo; if (!o) return; for (var k in o) { if (k === '__s') e.setAttribute('style', o.__s); else e.setAttribute(k, o[k]) } e.__nxo = null }); tocados = [] }
  function marcar() { var t = elegido(), l = document.querySelectorAll('[data-nx-tema]'); for (var i = 0; i < l.length; i++) { var on = l[i].getAttribute('data-nx-tema') === t; l[i].classList.toggle('selected', on); l[i].setAttribute('aria-pressed', on) } }
  function barra() { var mc = document.querySelector('meta[name=theme-color]'); if (mc) { if (mc.__nxc == null) mc.__nxc = mc.content; mc.content = D.dataset.tema === 'oscuro' ? '#000000' : mc.__nxc } }
  function aplicar(primera) {
    var r = real(); D.setAttribute('data-tema', r);
    if (r === 'oscuro') { hoja(primera); if (!primera) pasar(document) } else restaurar();
    barra(); marcar();
  }
  aplicar(true);
  if (mq.addEventListener) mq.addEventListener('change', function () { aplicar() }); else if (mq.addListener) mq.addListener(function () { aplicar() });
  new MutationObserver(function (m) { var osc = D.dataset.tema === 'oscuro', mk = false; for (var i = 0; i < m.length; i++) for (var j = 0; j < m[i].addedNodes.length; j++) { var n = m[i].addedNodes[j]; if (n.nodeType === 1) { if (osc) pasar(n); if (!mk && n.querySelector && (n.matches('[data-nx-tema]') || n.querySelector('[data-nx-tema]'))) mk = true } } if (mk) marcar() }).observe(D, { childList: true, subtree: true });
  document.addEventListener('click', function (ev) { var b = ev.target.closest && ev.target.closest('[data-nx-tema]'); if (!b) return; ev.preventDefault(); try { localStorage.setItem(K, b.getAttribute('data-nx-tema')) } catch (_) {} aplicar() }, true);
  window.addEventListener('storage', function (e) { if (e.key === K || e.key === 'nexa_tema_off') aplicar() });
  document.addEventListener('DOMContentLoaded', function () { pasar(document); barra(); marcar() });
  window.nexaTema = { elegido: elegido, real: real, poner: function (t) { try { localStorage.setItem(K, t) } catch (_) {} aplicar() } };
})();
