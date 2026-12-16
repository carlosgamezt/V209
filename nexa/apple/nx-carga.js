/* NEXA · Indicador de carga ondulado (v652, Carlos 14-dic-2026; v674 16-dic: estilo B, aro fino de 12 ondas como el anillo de descarga de Google Play, más grueso en botones y filas).
   Pone el «gusano» azul (nace, se estira y se recoge mientras gira) junto a cada texto
   «Cargando…», «Buscando…», «Guardando…», «Certificando…» o «Enviando…» que ya muestran las apps.
   No cambia textos ni funciones y no hace ninguna consulta: solo dibuja en el dispositivo.
   Grande y en columna cuando el aviso está solo; pequeño en línea en tablas, campos y botones
   (en botones toma el color de la letra). Gira aunque la hoja V48 apague las animaciones (es un aviso de espera). Oscuro: azul claro. «Reducir movimiento»: queda quieto.
   Interruptor de apagado: localStorage nexa_carga_off=1. */
(function () {
  try { if (localStorage.getItem('nexa_carga_off') === '1') return } catch (_) {}
  if (window.__nxCarga) return; window.__nxCarga = 1;
  var RE = /^(Cargando|Buscando|Guardando|Certificando|Enviando)\b[^\n]{0,90}…$/;
  var d = ''; for (var i = 0; i <= 120; i++) { var t = 2 * Math.PI * i / 120 - Math.PI / 2, r = 19 + 1.4 * Math.sin(12 * (t + Math.PI / 2)); d += (i ? 'L' : 'M') + (24 + r * Math.cos(t)).toFixed(1) + ' ' + (24 + r * Math.sin(t)).toFixed(1) }
  var SVG = '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle class="nxc-p" cx="24" cy="24" r="19" pathLength="100" transform="rotate(-90 24 24)"/><path class="nxc-a" d="' + d + '" pathLength="100"/></svg>';
  var css = '.nxc{display:inline-block;width:20px;height:20px;flex:none;vertical-align:-5px;margin-right:8px;--nxc:#0071e3;--nxc-pista:#d6e4f7;--nxc-g:2.8}'
    + '.nxc svg{display:block;width:100%;height:100%;overflow:visible;animation:nxcG 2.2s linear infinite!important}'
    + '.nxc .nxc-a,.nxc .nxc-p{fill:none;stroke-width:var(--nxc-g);stroke-linecap:round}'
    + '.nxc .nxc-a{stroke:var(--nxc);stroke-dasharray:3 97;animation:nxcA 1.8s cubic-bezier(.6,0,.3,1) infinite!important}'
    + '.nxc .nxc-p{stroke:var(--nxc-pista);stroke-dasharray:85 15;stroke-dashoffset:-9;animation:nxcP 1.8s cubic-bezier(.6,0,.3,1) infinite!important}'
    + '@keyframes nxcG{to{transform:rotate(360deg)}}'
    + '@keyframes nxcA{0%{stroke-dasharray:3 97;stroke-dashoffset:0}50%{stroke-dasharray:78 22;stroke-dashoffset:-6}100%{stroke-dasharray:3 97;stroke-dashoffset:-100}}'
    + '@keyframes nxcP{0%{stroke-dasharray:85 15;stroke-dashoffset:-9}50%{stroke-dasharray:10 90;stroke-dashoffset:-90}100%{stroke-dasharray:85 15;stroke-dashoffset:-109}}'
    + '.nxc-col{display:flex!important;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center}'
    + '.nxc-col>.nxc{width:32px;height:32px;margin:0;--nxc-g:2.2}'
    + 'html[data-tema=oscuro] .nxc{--nxc:#5daeff;--nxc-pista:#2a3a52}'
    + 'button .nxc,.nxc.btn-c{--nxc:currentColor;--nxc-pista:currentColor;width:18px;height:18px;vertical-align:-4px}button .nxc .nxc-p{opacity:.28}'
    + '@media (prefers-reduced-motion:reduce){.nxc svg,.nxc .nxc-a,.nxc .nxc-p{animation:none!important}.nxc .nxc-a{stroke-dasharray:74 26}.nxc .nxc-p{stroke-dasharray:14 86;stroke-dashoffset:-80}}'
    + '@media print{.nxc{display:none!important}}';
  var INL = { TD: 1, TH: 1, SPAN: 1, SMALL: 1, B: 1, A: 1, LABEL: 1, BUTTON: 1, OPTION: 1, LI: 1, I: 1, EM: 1, STRONG: 1 };
  function solo(el) { // texto propio del elemento (sin hijos elemento salvo nuestro círculo)
    var s = '', n = el.firstChild;
    for (; n; n = n.nextSibling) { if (n.nodeType === 3) s += n.nodeValue; else if (!(n.nodeType === 1 && n.classList.contains('nxc'))) return null }
    return s.trim();
  }
  function poner(el) {
    if (el.closest('.boot,script,style,textarea,select,option,[data-nxc-no]')) return;
    var tx = solo(el); if (!tx || !RE.test(tx)) return;
    if (el.firstChild && el.firstChild.nodeType === 1 && el.firstChild.classList.contains('nxc')) return;
    var s = document.createElement('span'); s.className = 'nxc'; s.setAttribute('aria-hidden', 'true'); s.innerHTML = SVG;
    el.insertBefore(s, el.firstChild); el.setAttribute('data-nxc', '1'); el.setAttribute('aria-busy', 'true');
    var p = el.parentElement;
    if (!INL[el.tagName] && !el.closest('button') && p && p.children.length === 1) el.classList.add('nxc-col');
  }
  function quitar(el) { // el texto cambió (p. ej. «Guardar» otra vez): se quita el círculo
    var tx = solo(el); if (tx && RE.test(tx)) return;
    var c = el.querySelector(':scope>.nxc'); if (c) c.remove();
    el.classList.remove('nxc-col'); el.removeAttribute('data-nxc'); el.removeAttribute('aria-busy');
  }
  function revisar(raiz) {
    if (!raiz || raiz.nodeType !== 1) return;
    var t = raiz.textContent; if (!t || t.indexOf('…') < 0) return;
    if (t.length < 140) poner(raiz);
    var w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) { if (n.nodeValue.indexOf('…') >= 0 && n.parentElement) poner(n.parentElement) }
  }
  var pend = new Set(), prog = 0;
  function correr() {
    prog = 0; var L = pend; pend = new Set();
    L.forEach(function (el) { if (el.isConnected) revisar(el) });
    var V = document.querySelectorAll('[data-nxc]'); for (var i = 0; i < V.length; i++) quitar(V[i]);
  }
  function encolar(el) { if (el) { pend.add(el); if (!prog) { prog = 1; (window.requestAnimationFrame || setTimeout)(correr) } } }
  function iniciar() {
    var st = document.createElement('style'); st.setAttribute('data-oscuro', 'propio'); st.textContent = css; (document.head || document.documentElement).appendChild(st);
    if (document.body) encolar(document.body);
    new MutationObserver(function (M) {
      for (var i = 0; i < M.length; i++) {
        var m = M[i];
        if (m.type === 'characterData') { encolar(m.target.parentElement); continue }
        if (m.target.nodeType === 1 && m.target.hasAttribute('data-nxc')) encolar(m.target);
        for (var j = 0; j < m.addedNodes.length; j++) { var n = m.addedNodes[j]; encolar(n.nodeType === 1 ? n : n.parentElement) }
      }
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }
  iniciar(); // se carga en el <head> sin defer: ve también el «Cargando…» del HTML mientras bajan los demás scripts
})();
