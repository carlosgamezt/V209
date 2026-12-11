/* NEXA v613 · El CREADOR elige empresa al entrar a cada app (Restaurantes, Hotel, Pisos) + «Usuarios de inicio».
   - Solo actúa si mi_contexto dice plataforma = true; el servidor vuelve a comprobarlo (api.creador_empresas / api.creador_entrar exigen administrador MAESTRO, C23).
     Para cualquier otra persona este archivo no hace nada: entra directo a su empresa como antes.
   - Consumo: UNA consulta (api.creador_empresas) al abrir la app; el listado queda en la sesión para el cambio rápido. Sin sondeos.
   - Entrar «como creador» a una empresa sin rol llama api.creador_entrar (membresía + rol de administración del módulo, auditado). La RLS de cada módulo no cambia.
   - Usuarios de inicio: usa la función core-accesos (accion crear, nuevo = true: si el usuario ya existe NO se le da acceso). Las contraseñas temporales solo se muestran aquí.
   - Interruptor de apagado: localStorage nxe_off = 1 → la app se comporta como antes de v613. */
(function () {
  'use strict';
  var PL = {
    restaurante: [['mesero', 'Meseros', 'mesero', 'Mesero', 2], ['cocina', 'Cocina', 'cocina', 'Cocina', 1], ['barra', 'Barra', 'bartender', 'Bartender', 1], ['caja', 'Caja', 'cajero', 'Cajero', 1], ['encargado', 'Encargado', 'encargado', 'Encargado de turno', 1]],
    hotel: [['recepcion', 'Recepción', 'recepcion', 'Recepción', 2], ['caja', 'Caja', 'cajero', 'Cajero', 1], ['limpieza', 'Limpieza', 'limpieza', 'Limpieza', 2]],
    pisos: [['vendedor', 'Vendedores', 'vendedor', 'Vendedor', 2], ['bodega', 'Bodega', 'bodega', 'Bodega', 1]]
  };
  var TINT = [['#fbd9d6', '#c4302b', '#4a1e1b', '#ff8179'], ['#ffe3b8', '#9a5b00', '#4a3410', '#ffb340'], ['#cdeed6', '#1a7f37', '#163d22', '#30d158'], ['#dcdbf7', '#4b48c8', '#2e2d5a', '#a3a1ff'], ['#cfe3fb', '#0058b0', '#1f3a5c', '#5daeff'], ['#c8edf2', '#0b7285', '#123d45', '#40c8e0']];
  var ICO = {
    restaurante: '<svg viewBox="0 0 48 48" width="32" height="32"><circle cx="24" cy="26" r="16" fill="#fbd9d6"/><circle cx="24" cy="26" r="9" fill="#e0453a"/><rect x="5" y="8" width="3.5" height="32" rx="1.75" fill="#e0453a"/><rect x="39.5" y="8" width="3.5" height="32" rx="1.75" fill="#e0453a"/></svg>',
    hotel: '<svg viewBox="0 0 48 48" width="32" height="32"><rect x="5" y="22" width="38" height="13" rx="4" fill="#dcdbf7"/><rect x="5" y="10" width="5" height="30" rx="2.5" fill="#5856d6"/><circle cx="17" cy="18" r="5" fill="#5856d6"/><path d="M24 22v-5a4 4 0 0 1 4-4h9a6 6 0 0 1 6 6v3z" fill="#5856d6"/><rect x="38" y="33" width="5" height="7" rx="2.5" fill="#5856d6"/></svg>',
    pisos: '<svg viewBox="0 0 48 48" width="32" height="32"><rect x="6" y="6" width="17" height="17" rx="3" fill="#0fa3b8"/><rect x="25" y="6" width="17" height="17" rx="3" fill="#c8edf2"/><rect x="6" y="25" width="17" height="17" rx="3" fill="#c8edf2"/><rect x="25" y="25" width="17" height="17" rx="3" fill="#0fa3b8"/></svg>'
  };
  var USR = /^[a-z0-9][a-z0-9._-]{2,39}$/;
  var X = { o: null, lista: null, actual: null, abierta: null, cb: null };
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch (_) { return null } }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v) } catch (_) { return null } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  function ini(n) { var w = String(n || '').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(function (x) { return x && !/^(el|la|los|las|de|del|y|hotel|restaurante)$/i.test(x) }); var a = (w[0] || n || '?').charAt(0), b = w[1] ? w[1].charAt(0) : (w[0] || '').charAt(1); return (a + (b || '')).toUpperCase() }
  function oscuro() { var d = document.documentElement; return d.getAttribute('data-tema') === 'oscuro' || d.getAttribute('data-theme') === 'dark' }
  function tinte(id) { var h = 0, s = String(id); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; var t = TINT[h % TINT.length]; return oscuro() ? 'background:' + t[2] + ';color:' + t[3] : 'background:' + t[0] + ';color:' + t[1] }
  function msg(e) { var m = String((e && e.message) || e || ''); if (/PLATAFORMA_REQUERIDA/.test(m)) return 'Solo el creador puede hacer esto.'; if (/EMPRESA_INACTIVA/.test(m)) return 'La empresa está suspendida.'; if (/MODULO_NO_VIGENTE/.test(m)) return 'La app no está activa en esa empresa.'; if (/MFA/.test(m)) return 'Falta la verificación de seguridad.'; if (/fetch|network|Failed/i.test(m)) return 'Sin conexión. Intenta de nuevo.'; return m.replace(/^CORE_[A-Z_]+:?\s*/, '') || 'No se pudo completar.' }
  function prefijo(n) {
    var w = String(n || '').normalize('NFD').replace(/[\u0300-\u036f'\u2019]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(function (x) { return x && !/^(el|la|los|las|de|del|y|sa|hotel|hoteles|hostal|restaurante|restaurantes|pizzeria|cafe|cafeteria|comedor|pisos|ceramica|ceramicas|tienda|ferreteria|herreria|distribuidora|comercial|inversiones|grupo|corporacion)$/.test(x) });
    var p = (w[0] || 'empresa').slice(0, 14); return p.length < 2 ? (p + 'nx') : p
  }
  function rec(m) { try { return JSON.parse(ls('nxe.rec.' + m) || '[]') } catch (_) { return [] } }
  function recPon(m, id) { var r = rec(m).filter(function (x) { return x !== id }); r.unshift(id); ls('nxe.rec.' + m, JSON.stringify(r.slice(0, 3))) }

  var CSS = '.nxe-ov{position:fixed;inset:0;z-index:100050;background:rgba(0,0,0,.34);display:flex;align-items:flex-end;justify-content:center;font-family:Inter,-apple-system,system-ui,sans-serif;-webkit-font-smoothing:antialiased}'
    + '.nxe{--b:#f5f5f7;--c:#fff;--e:#f2f2f7;--s:#e5e5ea;--t:#1d1d1f;--m:#6e6e73;--a:#0066cc;--ab:#0071e3;--ok:#1a7f37;--okb:#dff3e4;--cr:#0058b0;--crb:#e3effc;color:var(--t);background:var(--b);width:100%;max-height:calc(100% - 40px);border-radius:24px 24px 0 0;display:flex;flex-direction:column;padding:8px 0 calc(18px + env(safe-area-inset-bottom));box-shadow:0 -10px 40px rgba(0,0,0,.18);animation:nxeUp .28s cubic-bezier(.32,.72,0,1)}'
    + '.nxe.dk{box-shadow:0 0 0 1px #38383a,0 -10px 40px rgba(0,0,0,.5);--b:#000;--c:#1c1c1e;--e:#2c2c2e;--s:#38383a;--t:#f5f5f7;--m:#a1a1a6;--a:#5daeff;--ab:#0071e3;--ok:#30d158;--okb:#163d22;--cr:#5daeff;--crb:#1f3a5c}'
    + '@media(min-width:761px){.nxe-ov{align-items:center}.nxe{width:600px;max-height:min(760px,calc(100% - 60px));border-radius:22px;padding-bottom:18px;animation:nxeIn .2s ease-out}.nxe .grab{display:none}}'
    + '@keyframes nxeUp{from{transform:translateY(100%)}to{transform:none}}@keyframes nxeIn{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.nxe{animation:none}}'
    + '.nxe .grab{width:38px;height:5px;border-radius:3px;background:var(--s);margin:0 auto 8px;flex:none}'
    + '.nxe .hd{display:flex;align-items:center;gap:12px;padding:6px 20px 12px;flex:none}.nxe .hd h2{flex:1;margin:0;font-size:21px;line-height:1.15;letter-spacing:-.02em;font-weight:700}.nxe .hd h2 small{display:block;font-size:13px;font-weight:500;color:var(--m);letter-spacing:0;margin-top:3px}'
    + '.nxe .x{width:34px;height:34px;border-radius:50%;border:0;background:var(--e);color:var(--m);font-size:15px;cursor:pointer;flex:none}'
    + '.nxe .q{margin:0 18px 12px;display:flex;align-items:center;gap:8px;background:var(--e);border-radius:11px;padding:0 12px;height:42px;flex:none}.nxe .q input{flex:1;border:0;background:none;font:inherit;font-size:16px;color:var(--t);outline:none;min-width:0}.nxe .q svg{width:18px;height:18px;stroke:var(--m);fill:none;stroke-width:2}'
    + '.nxe .bd{overflow:auto;-webkit-overflow-scrolling:touch;flex:1;min-height:0}'
    + '.nxe .g{font-size:12.5px;font-weight:600;color:var(--m);text-transform:uppercase;letter-spacing:.04em;padding:4px 34px 7px}'
    + '.nxe .l{margin:0 18px 16px;background:var(--c);border-radius:16px;overflow:hidden}'
    + '.nxe .i{display:flex;align-items:center;gap:12px;padding:11px 14px;min-height:62px;width:100%;border:0;border-top:1px solid var(--s);background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}.nxe .i:first-child{border-top:0}.nxe .i:active,.nxe .i:focus-visible{background:var(--e);outline:none}.nxe .i[disabled]{cursor:default;opacity:.55}'
    + '.nxe .lg{width:40px;height:40px;border-radius:11px;display:grid;place-items:center;font-weight:700;font-size:15px;flex:none}'
    + '.nxe .t{flex:1;min-width:0;font-size:16px;font-weight:500}.nxe .t small{display:block;color:var(--m);font-size:13px;font-weight:400;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    + '.nxe .p{font-size:11.5px;font-weight:600;border-radius:8px;padding:3px 7px;white-space:nowrap;flex:none}.nxe .p.ok{background:var(--okb);color:var(--ok)}.nxe .p.cr{background:var(--crb);color:var(--cr)}.nxe .p.of{background:var(--e);color:var(--m)}'
    + '.nxe .ch{color:var(--m);font-size:22px;font-weight:300;flex:none}.nxe .ft{font-size:12.5px;color:var(--m);padding:0 34px 6px;line-height:1.45}.nxe .err{color:#d70015;font-size:13.5px;padding:0 34px 10px}'
    + '.nxe .b1,.nxe .b2{display:block;width:calc(100% - 36px);margin:8px 18px 0;height:50px;border-radius:14px;border:0;font:inherit;font-size:17px;font-weight:600;cursor:pointer}.nxe .b1{background:var(--ab);color:#fff}.nxe .b1[disabled]{opacity:.5}.nxe .b2{background:var(--c);color:var(--a)}.nxe .wa{background:#1f9d55;color:#fff}'
    + '.nxe .tx{padding:0 20px 12px;font-size:14px;color:var(--m);line-height:1.45}.nxe .mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14.5px}'
    + '.nxe .pf{margin:0 18px 14px;display:flex;align-items:center;gap:10px;background:var(--c);border-radius:12px;padding:0 14px;height:48px}.nxe .pf input{flex:1;min-width:0;border:0;background:none;font:inherit;font-size:16px;color:var(--t);outline:none}.nxe .pf span{color:var(--m);font-size:13px}'
    + '.nxe .st{display:flex;align-items:center;gap:4px;background:var(--e);border-radius:10px;padding:2px}.nxe .st button{width:36px;height:36px;border-radius:9px;border:0;background:var(--c);color:var(--t);font-size:20px;cursor:pointer}.nxe .st b{width:24px;text-align:center}'
    + '.nxe-chip{display:flex;align-items:center;gap:8px;margin:0 0 12px;max-width:100%;height:38px;border-radius:19px;border:1px solid var(--nxe-s,#e5e5ea);background:var(--nxe-c,#fff);color:inherit;padding:0 12px 0 4px;font:inherit;font-size:14.5px;font-weight:600;cursor:pointer}'
    + '.nxe-chip .lg{width:30px;height:30px;border-radius:15px;display:grid;place-items:center;font-size:11.5px;font-weight:700;flex:none}.nxe-chip span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.nxe-chip i{font-style:normal;opacity:.55;font-size:11px}'
    + 'html[data-tema=oscuro] .nxe-chip,html[data-theme=dark] .nxe-chip{--nxe-s:#38383a;--nxe-c:#1c1c1e}';
  function estilo() { if (document.getElementById('nxe-css')) return; var s = document.createElement('style'); s.id = 'nxe-css'; s.setAttribute('data-oscuro', 'propio'); s.textContent = CSS; document.head.appendChild(s) }
  var Q_SVG = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>';

  function abrir(html, cerrable) {
    estilo(); cerrar(true);
    var ov = document.createElement('div'); ov.className = 'nxe-ov'; ov.innerHTML = '<div class="nxe' + (oscuro() ? ' dk' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(ov); X.abierta = { ov: ov, cerrable: !!cerrable };
    if (cerrable) ov.addEventListener('click', function (e) { if (e.target === ov) cerrar() });
    if (cerrable && !window.__NXB && history.pushState) { try { history.pushState({ nxe: 1 }, ''); X.abierta.h = 1 } catch (_) { } }
    return ov.firstChild;
  }
  function cerrar(sinHistoria) {
    var a = X.abierta; if (!a) return false; X.abierta = null; a.ov.remove();
    if (a.h && !sinHistoria) { try { if (history.state && history.state.nxe) history.back() } catch (_) { } }
    return true;
  }
  addEventListener('popstate', function () { if (X.abierta && X.abierta.h) { X.abierta.h = 0; cerrar(true) } });
  addEventListener('keydown', function (e) { if (e.key === 'Escape' && X.abierta && X.abierta.cerrable) cerrar() });

  function fila(e, actual) {
    var est = !e.vigente ? '<span class="p of">' + (e.estado !== 'activa' ? 'Suspendida' : 'App inactiva') + '</span>' : e.id === actual ? '<span class="p ok">Estás aquí</span>' : e.mio ? '<span class="p ok">Tu acceso</span>' : '<span class="p cr">Como creador</span>';
    var sub = e.usuarios ? e.usuarios + (e.usuarios === 1 ? ' usuario' : ' usuarios') : 'Aún sin usuarios';
    return '<button class="i" data-nxe-id="' + esc(e.id) + '"' + (e.vigente ? '' : ' disabled') + '><div class="lg" style="' + tinte(e.id) + '">' + esc(ini(e.nombre)) + '</div><div class="t">' + esc(e.nombre) + '<small>' + esc(sub) + '</small></div>' + est + (e.vigente ? '<span class="ch">›</span>' : '') + '</button>';
  }
  function listaHtml(o, l, actual, filtro) {
    var f = String(filtro || '').trim().toLowerCase(), v = l.filter(function (e) { return !f || String(e.nombre).toLowerCase().indexOf(f) >= 0 });
    var r = rec(o.modulo), recientes = f ? [] : r.map(function (id) { return v.filter(function (e) { return e.id === id && e.vigente })[0] }).filter(Boolean);
    var h = '';
    if (recientes.length && l.length > 3) h += '<div class="g">Recientes</div><div class="l">' + recientes.map(function (e) { return fila(e, actual) }).join('') + '</div>';
    h += '<div class="g">' + (f ? 'Resultados · ' + v.length : 'Todas · ' + l.length) + '</div><div class="l">' + (v.length ? v.map(function (e) { return fila(e, actual) }).join('') : '<div class="i" style="cursor:default"><div class="t"><small>Ninguna coincide con «' + esc(filtro) + '».</small></div></div>') + '</div>';
    return h;
  }
  function selector(o, l, actual, cerrable) {
    return new Promise(function (listo) {
      var n = l.length;
      var el = abrir('<div class="grab"></div><div class="hd"><div class="lg" style="width:44px;height:44px;border-radius:12px;background:var(--c);display:grid;place-items:center">' + (ICO[o.modulo] || '') + '</div><h2>' + esc(o.titulo) + '<small>' + esc(o.app) + ' · ' + n + (n === 1 ? ' empresa' : ' empresas') + '</small></h2><button class="x" data-nxe="x" aria-label="' + (cerrable ? 'Cerrar' : 'Volver a Apps') + '">✕</button></div>'
        + (n > 4 ? '<label class="q">' + Q_SVG + '<input type="search" placeholder="' + esc(o.buscar || 'Buscar empresa') + '" aria-label="Buscar" autocomplete="off"></label>' : '')
        + '<div class="err" hidden></div><div class="bd"><div data-nxe="l">' + listaHtml(o, l, actual) + '</div>'
        + (actual && PL[o.modulo] ? '<button class="b2" data-nxe="usr" style="margin-bottom:12px">Crear usuarios de inicio</button>' : '')
        + '<p class="ft">Solo tú ves este listado. Entrar a una empresa donde no tienes usuario te da acceso de administración de la app y queda anotado en la bitácora de esa empresa.</p></div>', cerrable);
      var inp = el.querySelector('input'), box = el.querySelector('[data-nxe=l]'), err = el.querySelector('.err'), ocup = false;
      if (inp) inp.addEventListener('input', function () { box.innerHTML = listaHtml(o, l, actual, inp.value) });
      if (inp) inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { var b = box.querySelector('button.i:not([disabled])'); if (b) b.click() } });
      el.addEventListener('click', function (e) {
        var b = e.target.closest('[data-nxe],[data-nxe-id]'); if (!b || ocup) return;
        if (b.dataset.nxe === 'x') { if (cerrable) { cerrar(); listo(null) } else location.href = './#apps'; return }
        if (b.dataset.nxe === 'usr') { cerrar(true); usuarios(o); return }
        var emp = l.filter(function (x) { return x.id === b.dataset.nxeId })[0]; if (!emp || !emp.vigente) return;
        if (emp.id === actual) { cerrar(); listo(null); return }
        ocup = true; err.hidden = true; var pill = b.querySelector('.p'); if (pill) { pill.className = 'p cr'; pill.textContent = 'Entrando…' }
        (emp.mio ? Promise.resolve({ ya: true }) : o.sb.schema('api').rpc('creador_entrar', { p_empresa: emp.id, p_modulo: o.modulo }).then(function (r) { if (r.error) throw r.error; return r.data || {} }))
          .then(function (r) { emp.mio = true; ss('nxe.l.' + o.modulo, JSON.stringify(l)); recPon(o.modulo, emp.id); listo({ id: emp.id, nombre: emp.nombre, entro: !r.ya, usuarios: emp.usuarios || 0 }) })
          .catch(function (e2) { ocup = false; err.textContent = msg(e2); err.hidden = false; if (pill) { pill.className = 'p of'; pill.textContent = 'No se pudo' } });
      });
      if (inp && matchMedia('(min-width:761px)').matches) setTimeout(function () { inp.focus() }, 50);
    });
  }

  /* Al arrancar la app. Devuelve {id, nombre, entro} o null (seguir como antes). */
  function iniciar(o) {
    X.o = o; var vuelta = ss('nxe.elegida.' + o.modulo);
    if (ls('nxe_off') === '1' || !o.sb || !o.me || !o.me.plataforma) return Promise.resolve(null);
    if (vuelta) { ss('nxe.elegida.' + o.modulo, null); ss('nxe.ya.' + o.modulo, vuelta); try { X.lista = JSON.parse(ss('nxe.l.' + o.modulo) || 'null') } catch (_) { } return Promise.resolve({ id: vuelta, entro: false, vuelta: true }) }
    /* Se pregunta al llegar desde Apps (o la primera vez en esta pestaña). Al recargar la app o volver a ella sin pasar por Apps, sigue en la misma empresa sin consultar. */
    var ya = ss('nxe.ya.' + o.modulo), desdeApps = false;
    try { var rf = new URL(document.referrer); desdeApps = rf.origin === location.origin && /\/(index\.html)?$/.test(rf.pathname) } catch (_) { }
    if (ya && !desdeApps) return Promise.resolve({ id: ya, entro: false, vuelta: true });
    return o.sb.schema('api').rpc('creador_empresas', { p_modulo: o.modulo }).then(function (r) {
      if (r.error) throw r.error; var l = Array.isArray(r.data) ? r.data : []; X.lista = l; ss('nxe.l.' + o.modulo, JSON.stringify(l));
      var ok = l.filter(function (e) { return e.vigente });
      if (!ok.length || (ok.length === 1 && ok[0].mio)) return null;
      return selector(o, l, null, false).then(function (x) { cerrar(true); if (x) ss('nxe.ya.' + o.modulo, x.id); return x });
    }).catch(function () { cerrar(true); return null });
  }
  /* Cuando la app ya cargó la empresa: muestra el botón con el nombre arriba del contenido (solo el creador) y ofrece usuarios de inicio si está vacía. */
  function montar(o2) {
    var o = X.o; if (!o || !o.me || !o.me.plataforma || ls('nxe_off') === '1') return;
    X.actual = { id: o2.id, nombre: o2.nombre }; estilo();
    if (window.__NXB && !window.__NXB.__nxe) { var c0 = window.__NXB.cerrar; window.__NXB.cerrar = function () { return (X.abierta && X.abierta.cerrable && cerrar()) || c0() }; window.__NXB.__nxe = 1 }
    var host = document.querySelector(o.host || '#main'); if (!host) return;
    var poner = function () {
      if (host.querySelector(':scope > .nxe-chip')) return;
      var ref = host.firstElementChild; if (ref && o.tras && ref.matches(o.tras)) ref = ref.nextSibling;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'nxe-chip'; b.setAttribute('aria-label', 'Cambiar de empresa');
      b.innerHTML = '<span class="lg" style="' + tinte(o2.id) + '">' + esc(ini(o2.nombre)) + '</span><span>' + esc(o2.nombre) + '</span><i>▾</i>';
      b.addEventListener('click', cambiar); host.insertBefore(b, ref || null);
    };
    poner(); new MutationObserver(poner).observe(host, { childList: true });
    if (o2.entro && o2.usuarios === 0 && PL[o.modulo]) setTimeout(function () { usuarios(o) }, 400);
  }
  function cambiar() {
    var o = X.o; if (!o) return; var l = X.lista;
    if (!l) { try { l = JSON.parse(ss('nxe.l.' + o.modulo) || 'null') } catch (_) { } }
    var seguir = function (l2) {
      X.lista = l2; selector(o, l2, X.actual && X.actual.id, true).then(function (r) {
        if (!r) return; ss('nxe.elegida.' + o.modulo, r.id); if (o.guardar) o.guardar(r.id); cerrar(true); location.reload();
      });
    };
    if (l) return seguir(l);
    o.sb.schema('api').rpc('creador_empresas', { p_modulo: o.modulo }).then(function (r) { if (!r.error) { ss('nxe.l.' + o.modulo, JSON.stringify(r.data || [])); seguir(r.data || []) } });
  }

  /* ===== Usuarios de inicio ===== */
  function usuarios(o) {
    var emp = X.actual; if (!emp || !PL[o.modulo]) return;
    var pl = PL[o.modulo].map(function (p) { return { k: p[0], n: p[1], rol: p[2], rn: p[3], c: p[4] } }), pre = prefijo(emp.nombre);
    var nombres = function () { var out = []; pl.forEach(function (p) { for (var i = 1; i <= p.c; i++) out.push({ u: pre + '.' + p.k + i, rol: p.rol, rn: p.rn }) }); return out };
    var el = abrir('<div class="grab"></div><div class="hd"><h2>Usuarios de inicio<small>' + esc(emp.nombre) + ' · ' + esc(o.app) + '</small></h2><button class="x" data-nxe="x" aria-label="Cerrar">✕</button></div><div class="bd">'
      + '<p class="tx">Cada usuario lleva delante el nombre corto de la empresa, porque un usuario no se repite en todo Nexa. Al entrar por primera vez, cada persona crea su contraseña.</p>'
      + '<div class="g">Nombre corto</div><label class="pf"><input class="mono" data-nxe="pre" value="' + esc(pre) + '" maxlength="14" autocapitalize="off" autocomplete="off" spellcheck="false" aria-label="Nombre corto"><span data-nxe="ej"></span></label>'
      + '<div class="g">Cuántos de cada uno</div><div class="l" data-nxe="pl"></div><div class="err" hidden></div></div><button class="b1" data-nxe="crear"></button>', true);
    var ePl = el.querySelector('[data-nxe=pl]'), ePre = el.querySelector('[data-nxe=pre]'), eEj = el.querySelector('[data-nxe=ej]'), bt = el.querySelector('[data-nxe=crear]'), err = el.querySelector('.err');
    var pinta = function () {
      ePl.innerHTML = pl.map(function (p, i) { var ej = []; for (var j = 1; j <= Math.min(p.c, 2); j++) ej.push(pre + '.' + p.k + j); return '<div class="i" style="cursor:default"><div class="t">' + esc(p.n) + '<small class="mono">' + esc(ej.join(', ') || 'ninguno') + (p.c > 2 ? '…' : '') + '</small></div><div class="st"><button data-nxe="m" data-i="' + i + '" aria-label="Menos">−</button><b>' + p.c + '</b><button data-nxe="p" data-i="' + i + '" aria-label="Más">+</button></div></div>' }).join('');
      var n = nombres().length, okp = /^[a-z0-9][a-z0-9_-]{1,13}$/.test(pre); eEj.textContent = okp ? pre + '.' + pl[0].k + '1' : 'solo letras y números';
      bt.textContent = n ? 'Crear ' + n + (n === 1 ? ' usuario' : ' usuarios') : 'Elige al menos uno'; bt.disabled = !n || !okp;
    };
    pinta();
    ePre.addEventListener('input', function () { pre = ePre.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''); if (pre !== ePre.value) ePre.value = pre; pinta() });
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-nxe]'); if (!b) return; var k = b.dataset.nxe;
      if (k === 'x') return cerrar();
      if (k === 'm' || k === 'p') { var p = pl[+b.dataset.i]; p.c = Math.max(0, Math.min(9, p.c + (k === 'p' ? 1 : -1))); return pinta() }
      if (k === 'crear') crearLote(o, emp, nombres().filter(function (x) { return USR.test(x.u) }), bt, err);
    });
  }
  function invocar(o, body) {
    return o.sb.functions.invoke('core-accesos', { body: body }).then(function (r) {
      if (r.error) { var c = r.error.context; return (c && c.json ? c.json().catch(function () { return null }) : Promise.resolve(null)).then(function (j) { throw new Error((j && j.error) || r.error.message || 'No se pudo completar.') }) }
      if (!r.data || !r.data.ok) throw new Error((r.data && r.data.error) || 'No se pudo completar.'); return r.data;
    });
  }
  function crearLote(o, emp, lista, bt, err) {
    if (!lista.length) return; bt.disabled = true; err.hidden = true; var res = [], i = 0;
    var paso = function () {
      if (i >= lista.length) return fin(o, emp, res);
      var x = lista[i++]; bt.textContent = 'Creando ' + i + ' de ' + lista.length + '…';
      invocar(o, { accion: 'crear', empresa: emp.id, usuario: x.u, nombre: x.u, roles: [{ modulo: o.modulo, codigo: x.rol }], nuevo: true })
        .then(function (r) { res.push({ u: r.usuario || x.u, rn: x.rn, clave: r.clave || '' }) }, function (e) { res.push({ u: x.u, rn: x.rn, error: msg(e) }) })
        .then(paso);
    };
    paso();
  }
  function fin(o, emp, res) {
    var hechos = res.filter(function (r) { return r.clave }), url = location.origin + '/';
    if (X.lista) { X.lista.forEach(function (e) { if (e.id === emp.id) e.usuarios = (e.usuarios || 0) + hechos.length }); ss('nxe.l.' + o.modulo, JSON.stringify(X.lista)) }
    var txt = 'NEXA · ' + emp.nombre + '\nEntra en ' + url + ' con tu usuario y la contraseña temporal; al entrar crearás la tuya.\n\n' + hechos.map(function (r) { return r.u + ' · ' + r.rn + ' · ' + r.clave }).join('\n');
    var el = abrir('<div class="grab"></div><div class="hd"><div class="lg" style="width:44px;height:44px;border-radius:12px;background:var(--okb);color:var(--ok);display:grid;place-items:center;font-size:22px;font-weight:700">✓</div><h2>' + hechos.length + (hechos.length === 1 ? ' usuario creado' : ' usuarios creados') + '<small>' + esc(emp.nombre) + ' · ' + esc(o.app) + '</small></h2><button class="x" data-nxe="x" aria-label="Cerrar">✕</button></div><div class="bd">'
      + '<p class="tx">Las contraseñas temporales solo se muestran ahora. Al entrar, cada persona crea la suya.</p><div class="l">'
      + res.map(function (r) { return '<div class="i" style="cursor:default"><div class="t mono">' + esc(r.u) + '<small style="white-space:normal">' + esc(r.rn) + (r.clave ? ' · temporal <b style="color:var(--t)">' + esc(r.clave) + '</b>' : ' · <span style="color:#d70015">' + esc(r.error) + '</span>') + '</small></div></div>' }).join('')
      + '</div></div>' + (hechos.length ? '<a class="b1 wa" style="display:grid;place-items:center;text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(txt) + '">Enviar por WhatsApp</a><button class="b2" data-nxe="cp">Copiar todo</button>' : '<button class="b2" data-nxe="x">Cerrar</button>'), true);
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-nxe]'); if (!b) return;
      if (b.dataset.nxe === 'x') return cerrar();
      if (b.dataset.nxe === 'cp') { var h = function () { b.textContent = 'Copiado' }; if (navigator.clipboard) navigator.clipboard.writeText(txt).then(h, function () { b.textContent = 'No se pudo copiar' }); }
    });
  }
  window.NXE = { iniciar: iniciar, montar: montar, cambiar: cambiar, usuarios: function () { if (X.o) usuarios(X.o) }, _prefijo: prefijo, _plantillas: PL };
})();
