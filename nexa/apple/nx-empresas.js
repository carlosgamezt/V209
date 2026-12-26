/* NEXA v613 · El CREADOR elige empresa al entrar a cada app (Restaurantes, Hotel, Pisos) + «Usuarios de inicio».
   - Solo actúa si mi_contexto dice plataforma = true; el servidor vuelve a comprobarlo (api.creador_empresas / api.creador_entrar exigen administrador MAESTRO, C23).
     Para cualquier otra persona este archivo no hace nada: entra directo a su empresa como antes.
   - Consumo: UNA consulta (api.creador_empresas) al abrir la app; el listado queda en la sesión para el cambio rápido. Sin sondeos.
   - Entrar «como creador» a una empresa sin rol llama api.creador_entrar (membresía + rol de administración del módulo, auditado). La RLS de cada módulo no cambia.
   - Usuarios de inicio: usa la función core-accesos (accion crear, nuevo = true: si el usuario ya existe NO se le da acceso). Las contraseñas temporales solo se muestran aquí.
   - v624: usuarios de inicio sin punto (casamesero1) y con Gerente (Carlos, 11-dic).
   - v618 (C24): «＋ Nuevo» crea la empresa con la app ya activa (api.creador_empresa_nueva) y «Unir» agrupa empresas del mismo dueño (api.creador_grupo_guardar).
     El listado sale por grupos. El dueño recibe acceso a cada empresa con core-accesos (core.propietario + administración de la app) y, si tiene 2 o más,
     cambia entre ellas con el mismo botón de arriba (sale de mi_contexto: 0 consultas).
   - Interruptor de apagado: localStorage nxe_off = 1 → la app se comporta como antes de v613. */
(function () {
  'use strict';
  var PL = {
    restaurante: [['mesero', 'Meseros', 'mesero', 'Mesero', 2], ['cocina', 'Cocina', 'cocina', 'Cocina', 1], ['barra', 'Barra', 'bartender', 'Bartender', 1], ['caja', 'Caja', 'cajero', 'Cajero', 1], ['encargado', 'Encargado', 'encargado', 'Encargado de turno', 1], ['gerente', 'Gerente', 'administrador', 'Gerente', 1]],
    hotel: [['recepcion', 'Recepción', 'recepcion', 'Recepción', 2], ['caja', 'Caja', 'cajero', 'Cajero', 1], ['limpieza', 'Limpieza', 'limpieza', 'Limpieza', 2], ['gerente', 'Gerente', 'gerente', 'Gerente', 1]],
    pisos: [['vendedor', 'Vendedores', 'vendedor', 'Vendedor', 2], ['bodega', 'Bodega', 'bodega', 'Bodega', 1], ['gerente', 'Gerente', 'gerente', 'Gerente', 1]],
    /* v700 · NEXA POS: cajas, bodega, cobros, encargado de tienda y administrador (Carlos 21-dic: «no me aparece agregar o crear usuarios») */
    pos: [['caja', 'Caja', 'cajero', 'Cajero', 2], ['bodega', 'Bodega', 'bodega', 'Bodega', 1], ['cobros', 'Cobros', 'cobros', 'Cobros', 1], ['encargado', 'Encargado', 'encargado', 'Encargado de tienda', 1], ['admin', 'Administrador', 'administrador', 'Administrador', 1]]
  };
  var TINT = [['#fbd9d6', '#c4302b', '#4a1e1b', '#ff8179'], ['#ffe3b8', '#9a5b00', '#4a3410', '#ffb340'], ['#cdeed6', '#1a7f37', '#163d22', '#30d158'], ['#dcdbf7', '#4b48c8', '#2e2d5a', '#a3a1ff'], ['#cfe3fb', '#0058b0', '#1f3a5c', '#5daeff'], ['#c8edf2', '#0b7285', '#123d45', '#40c8e0']];
  var ICO = {
    restaurante: '<svg viewBox="0 0 48 48" width="32" height="32"><circle cx="24" cy="26" r="16" fill="#fbd9d6"/><circle cx="24" cy="26" r="9" fill="#e0453a"/><rect x="5" y="8" width="3.5" height="32" rx="1.75" fill="#e0453a"/><rect x="39.5" y="8" width="3.5" height="32" rx="1.75" fill="#e0453a"/></svg>',
    hotel: '<svg viewBox="0 0 48 48" width="32" height="32"><rect x="5" y="22" width="38" height="13" rx="4" fill="#dcdbf7"/><rect x="5" y="10" width="5" height="30" rx="2.5" fill="#5856d6"/><circle cx="17" cy="18" r="5" fill="#5856d6"/><path d="M24 22v-5a4 4 0 0 1 4-4h9a6 6 0 0 1 6 6v3z" fill="#5856d6"/><rect x="38" y="33" width="5" height="7" rx="2.5" fill="#5856d6"/></svg>',
    pisos: '<svg viewBox="0 0 48 48" width="32" height="32"><rect x="6" y="6" width="17" height="17" rx="3" fill="#0fa3b8"/><rect x="25" y="6" width="17" height="17" rx="3" fill="#c8edf2"/><rect x="6" y="25" width="17" height="17" rx="3" fill="#c8edf2"/><rect x="25" y="25" width="17" height="17" rx="3" fill="#0fa3b8"/></svg>'
  };
  var ADM = { restaurante: 'administrador', hotel: 'administrador', pisos: 'gerente' };
  var NOM = { restaurante: ['restaurante', 'restaurantes', 'Nuevo restaurante'], hotel: ['empresa', 'empresas', 'Nueva empresa'], pisos: ['empresa', 'empresas', 'Nueva empresa'], pos: ['empresa', 'empresas', 'Nueva empresa'] };
  function nom(m, i) { return (NOM[m] || NOM.pisos)[i] }
  var USR = /^[a-z0-9][a-z0-9._-]{2,39}$/;
  var X = { o: null, lista: null, actual: null, abierta: null, cb: null };
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch (_) { return null } }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v) } catch (_) { return null } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  function ini(n) { var w = String(n || '').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(function (x) { return x && !/^(el|la|los|las|de|del|y|hotel|restaurante)$/i.test(x) }); var a = (w[0] || n || '?').charAt(0), b = w[1] ? w[1].charAt(0) : (w[0] || '').charAt(1); return (a + (b || '')).toUpperCase() }
  function oscuro() { var d = document.documentElement; return d.getAttribute('data-tema') === 'oscuro' || d.getAttribute('data-theme') === 'dark' }
  function tinte(id) { var h = 0, s = String(id); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; var t = TINT[h % TINT.length]; /* v630: variables CSS (no background/color en línea) para que tema.js no las traduzca otra vez y las iniciales se lean en oscuro */ return oscuro() ? '--nxa:' + t[2] + ';--nxb:' + t[3] : '--nxa:' + t[0] + ';--nxb:' + t[1] }
  function msg(e) { var m = String((e && e.message) || e || ''); if (/PLATAFORMA_REQUERIDA/.test(m)) return 'Solo el creador puede hacer esto.'; if (/EMPRESA_INACTIVA/.test(m)) return 'La empresa está suspendida.'; if (/MODULO_NO_VIGENTE/.test(m)) return 'La app no está activa en esa empresa.'; if (/MFA/.test(m)) return 'Falta la verificación de seguridad.'; if (/fetch|network|Failed/i.test(m)) return 'Sin conexión. Intenta de nuevo.'; var t = m.replace(/^CORE_[A-Z_]+:?\s*/, ''); return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'No se pudo completar.' }
  function palabras(n) {
    return String(n || '').normalize('NFD').replace(/[\u0300-\u036f'\u2019]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(function (x) { return x && !/^(el|la|los|las|de|del|y|sa|hotel|hoteles|hostal|restaurante|restaurantes|pizzeria|cafe|cafeteria|comedor|pisos|ceramica|ceramicas|tienda|ferreteria|herreria|distribuidora|comercial|inversiones|grupo|corporacion)$/.test(x) });
  }
  /* C29 · otras opciones si el nombre corto lo usa otra empresa: segunda palabra, las dos juntas, iniciales + palabra, con número */
  function opciones(n, pre) {
    var w = palabras(n), c = [pre], add = function (x) { x = String(x || '').slice(0, 14); if (/^[a-z0-9][a-z0-9_-]{1,13}$/.test(x) && c.indexOf(x) < 0) c.push(x) }; add(prefijo(n));
    if (w[1]) { add(w[1]); add(w[0] + w[1]); add(w[0].charAt(0) + w[1]); add(w[1] + w[0]) } else if (w[0]) { add(w[0] + 'gt'); add(w[0].slice(0, 6) + 'nx') }
    for (var i = 2; c.length < 6 && i < 9; i++) add(pre.slice(0, 13) + i);
    return c.slice(0, 6);
  }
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
    + '.nxe .lg[style*="--nxa"],.nxe-chip .lg[style*="--nxa"]{background:var(--nxa);color:var(--nxb)}'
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
    + 'html[data-tema=oscuro] .nxe-chip,html[data-theme=dark] .nxe-chip{--nxe-s:#38383a;--nxe-c:#1c1c1e}'
    + '.nxe .ac{display:flex;gap:10px;margin:0 18px 14px;flex:none}.nxe .ac button{flex:1;white-space:nowrap;height:46px;border-radius:13px;border:0;background:var(--c);color:var(--a);font:inherit;font-size:15.5px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:7px}.nxe .ac button:first-child{flex:2}.nxe .ac b{flex:none;width:22px;height:22px;border-radius:11px;background:var(--ab);color:#fff;display:grid;place-items:center;font-size:15px}'
    + '.nxe .g{display:flex;align-items:center;gap:8px}.nxe .ge{margin-left:auto;border:0;background:none;color:var(--a);font:inherit;font-size:13px;font-weight:600;text-transform:none;letter-spacing:0;cursor:pointer;padding:0}'
    + '.nxe .sg{margin:0 18px 14px;display:flex;flex-wrap:wrap;gap:7px}.nxe .sg button{height:36px;border-radius:18px;border:1px solid var(--s);background:var(--c);color:var(--t);font:inherit;font-size:14.5px;padding:0 14px;cursor:pointer}.nxe .sg button.on{background:var(--ab);border-color:var(--ab);color:#fff}'
    + '.nxe .sw{appearance:none;-webkit-appearance:none;width:51px;height:31px;border-radius:16px;background:var(--s);position:relative;flex:none;cursor:pointer;margin:0;transition:background .2s}.nxe .sw:before{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 2px 4px rgba(0,0,0,.2);transition:transform .2s}.nxe .sw:checked{background:#34c759}.nxe .sw:checked:before{transform:translateX(20px)}'
    + '.nxe .cb{appearance:none;-webkit-appearance:none;width:24px;height:24px;flex:none;margin:0;border-radius:50%;border:2px solid var(--s);background:var(--c);display:grid;place-items:center;cursor:pointer}.nxe .cb:checked{background:var(--ab);border-color:var(--ab)}.nxe .cb:checked:after{content:"";width:6px;height:11px;border:solid #fff;border-width:0 2.5px 2.5px 0;transform:translate(0,-1px) rotate(45deg)}.nxe label.i{cursor:pointer}.nxe .b2.rj{color:#d70015}.nxe.dk .b2.rj{color:#ff6961}.nxe .pf input::placeholder{color:var(--m)}';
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
    var sub = (e.usuarios ? e.usuarios + (e.usuarios === 1 ? ' usuario' : ' usuarios') : 'Aún sin usuarios') + (e.nit ? ' · NIT ' + e.nit : '');
    return '<button class="i" data-nxe-id="' + esc(e.id) + '"' + (e.vigente ? '' : ' disabled') + '><div class="lg" style="' + tinte(e.id) + '">' + esc(ini(e.nombre)) + '</div><div class="t">' + esc(e.nombre) + '<small>' + esc(sub) + '</small></div>' + est + (e.vigente ? '<span class="ch">›</span>' : '') + '</button>';
  }
  function listaHtml(o, l, actual, filtro) {
    var f = String(filtro || '').trim().toLowerCase(), v = l.filter(function (e) { return !f || (String(e.nombre) + ' ' + (e.grupo || '') + ' ' + (e.nit || '')).toLowerCase().indexOf(f) >= 0 });
    var r = rec(o.modulo), recientes = f ? [] : r.map(function (id) { return v.filter(function (e) { return e.id === id && e.vigente })[0] }).filter(Boolean);
    var h = '';
    if (recientes.length && l.length > 3) h += '<div class="g">Recientes</div><div class="l">' + recientes.map(function (e) { return fila(e, actual) }).join('') + '</div>';
    var gs = {}, orden = []; v.forEach(function (e) { if (e.grupo_id) { if (!gs[e.grupo_id]) { gs[e.grupo_id] = []; orden.push(e.grupo_id) } gs[e.grupo_id].push(e) } });
    if (!f && orden.length) {
      orden.sort(function (a, b) { return String(gs[a][0].grupo || '').localeCompare(String(gs[b][0].grupo || ''), 'es') });
      orden.forEach(function (g) { h += '<div class="g">' + esc(gs[g][0].grupo || 'Grupo') + ' · ' + gs[g].length + (o.sb ? '<button class="ge" data-nxe="gr" data-g="' + esc(g) + '">Editar</button>' : '') + '</div><div class="l">' + gs[g].map(function (e) { return fila(e, actual) }).join('') + '</div>' });
      var sg = v.filter(function (e) { return !e.grupo_id }); if (sg.length) h += '<div class="g">Sin grupo · ' + sg.length + '</div><div class="l">' + sg.map(function (e) { return fila(e, actual) }).join('') + '</div>';
      return h;
    }
    h += '<div class="g">' + (f ? 'Resultados · ' + v.length : 'Todas · ' + l.length) + '</div><div class="l">' + (v.length ? v.map(function (e) { return fila(e, actual) }).join('') : '<div class="i" style="cursor:default"><div class="t"><small>Ninguna coincide con «' + esc(filtro) + '».</small></div></div>') + '</div>';
    return h;
  }
  function selector(o, l, actual, cerrable) {
    return new Promise(function (listo) {
      var ocup = false;
      var vista = function () {
        var n = l.length; ocup = false;
        var el = hoja('<div class="grab"></div><div class="hd"><div class="lg" style="width:44px;height:44px;border-radius:12px;background:var(--c);display:grid;place-items:center">' + (ICO[o.modulo] || '') + '</div><h2>' + esc(o.titulo) + '<small>' + esc(o.app) + ' · ' + n + (n === 1 ? ' empresa' : ' empresas') + '</small></h2><button class="x" data-nxe="x" aria-label="' + (cerrable ? 'Cerrar' : 'Volver a Apps') + '">✕</button></div>'
          + '<div class="ac"><button data-nxe="nuevo"><b>＋</b>' + esc(nom(o.modulo, 2)) + '</button><button data-nxe="unir" style="color:var(--t)"><b style="background:var(--e);color:var(--a)">⧉</b>Unir…</button></div>'
          + (n > 4 ? '<label class="q">' + Q_SVG + '<input type="search" placeholder="' + esc(o.buscar || 'Buscar empresa') + '" aria-label="Buscar" autocomplete="off"></label>' : '')
          + '<div class="err" hidden></div><div class="bd"><div data-nxe="l">' + listaHtml(o, l, actual) + '</div>'
          + (actual && PL[o.modulo] ? '<button class="b2" data-nxe="usr" style="margin-bottom:12px">Usuarios: crear y ver</button>' : '')
          + '<p class="ft">Solo tú ves este listado. Entrar a una empresa donde no tienes usuario te da acceso de administración de la app y queda anotado en la bitácora de esa empresa. Unir solo agrupa: cada una conserva su NIT, sus datos, su caja y su facturación.</p></div>', cerrable);
        var inp = el.querySelector('input'), box = el.querySelector('[data-nxe=l]'), err = el.querySelector('.err');
        el.oninput = function () { if (inp) box.innerHTML = listaHtml(o, l, actual, inp.value) };
        el.onkeydown = function (e) { if (inp && e.key === 'Enter') { var b = box.querySelector('button.i:not([disabled])'); if (b) b.click() } };
        el.onchange = null;
        el.onclick = function (e) {
          var b = e.target.closest('[data-nxe],[data-nxe-id]'); if (!b || ocup) return;
          if (b.dataset.nxe === 'x') { if (cerrable) { cerrar(); listo(null) } else location.href = './#apps'; return }
          if (b.dataset.nxe === 'usr') { cerrar(true); usuarios(o); return }
          if (b.dataset.nxe === 'nuevo') return nueva(o, l, vista, listo);
          if (b.dataset.nxe === 'unir' || b.dataset.nxe === 'gr') return unir(o, l, b.dataset.g || null, vista);
          var emp = l.filter(function (x) { return x.id === b.dataset.nxeId })[0]; if (!emp || !emp.vigente) return;
          if (emp.id === actual) { cerrar(); listo(null); return }
          ocup = true; err.hidden = true; var pill = b.querySelector('.p'); if (pill) { pill.className = 'p cr'; pill.textContent = 'Entrando…' }
          (emp.mio ? Promise.resolve({ ya: true }) : o.sb.schema('api').rpc('creador_entrar', { p_empresa: emp.id, p_modulo: o.modulo }).then(function (r) { if (r.error) throw r.error; return r.data || {} }))
            .then(function (r) { emp.mio = true; ss('nxe.l.' + o.modulo, JSON.stringify(l)); recPon(o.modulo, emp.id); listo({ id: emp.id, nombre: emp.nombre, entro: !r.ya, usuarios: emp.usuarios || 0 }) })
            .catch(function (e2) { ocup = false; err.textContent = msg(e2); err.hidden = false; if (pill) { pill.className = 'p of'; pill.textContent = 'No se pudo' } });
        };
        if (inp && matchMedia('(min-width:761px)').matches) setTimeout(function () { inp.focus() }, 50);
      };
      vista();
    });
  }
  /* Cambia el contenido de la hoja abierta (misma ventana, misma entrada del botón ATRÁS) o abre una nueva. */
  function hoja(html, cerrable) {
    var a = X.abierta; if (!a) return abrir(html, cerrable);
    var el = a.ov.firstChild; el.innerHTML = html; el.scrollTop = 0; return el;
  }
  function grupos(l) { var g = {}, r = []; l.forEach(function (e) { if (e.grupo_id && !g[e.grupo_id]) { g[e.grupo_id] = 1; r.push({ id: e.grupo_id, nombre: e.grupo || 'Grupo' }) } }); return r.sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es') }) }
  function refrescar(o, l) {
    return o.sb.schema('api').rpc('creador_empresas', { p_modulo: o.modulo }).then(function (r) { if (r.error) throw r.error; l.splice.apply(l, [0, l.length].concat(r.data || [])); X.lista = l; ss('nxe.l.' + o.modulo, JSON.stringify(l)) });
  }
  /* Da al dueño acceso a cada empresa (core-accesos: crea la cuenta si no existe; si existe, suma el acceso). Devuelve filas para la hoja de resultado. */
  function darDueno(o, du, empresas) {
    var out = [], i = 0;
    return new Promise(function (fin) {
      var paso = function () {
        if (i >= empresas.length) return fin(out);
        var e = empresas[i++];
        invocar(o, { accion: 'crear', empresa: e.id, usuario: du, nombre: du, roles: [{ modulo: 'core', codigo: 'propietario' }, { modulo: o.modulo, codigo: ADM[o.modulo] || 'administrador' }] })
          .then(function (r) { out.push({ e: e, u: r.usuario || du, clave: r.clave || '', existente: !!r.existente }) }, function (err) { out.push({ e: e, u: du, error: msg(err) }) }).then(paso);
      };
      paso();
    });
  }
  function hojaDueno(o, titulo, filas, boton, alPulsar) {
    var clave = filas.filter(function (f) { return f.clave })[0], u = filas.length ? filas[0].u : '', url = location.origin + '/';
    var txt = 'NEXA · ' + o.app + '\nEntra en ' + url + ' con tu usuario ' + u + (clave ? ' y la contraseña temporal ' + clave.clave + '; al entrar crearás la tuya.' : '.') + '\nTus ' + nom(o.modulo, 1) + ': ' + filas.filter(function (f) { return !f.error }).map(function (f) { return f.e.nombre }).join(', ');
    var el = hoja('<div class="grab"></div><div class="hd"><div class="lg" style="width:44px;height:44px;border-radius:12px;background:var(--okb);color:var(--ok);display:grid;place-items:center;font-size:22px;font-weight:700">✓</div><h2>' + esc(titulo) + '<small>Dueño: ' + esc(u) + '</small></h2></div><div class="bd">'
      + '<p class="tx">' + (clave ? 'Se creó el usuario del dueño. La contraseña temporal solo se muestra ahora: <b class="mono" style="color:var(--t)">' + esc(clave.clave) + '</b>' : 'El dueño ya tenía usuario: con el mismo entra a todas.') + '</p><div class="l">'
      + filas.map(function (f) { return '<div class="i" style="cursor:default"><div class="lg" style="' + tinte(f.e.id) + '">' + esc(ini(f.e.nombre)) + '</div><div class="t">' + esc(f.e.nombre) + '<small style="white-space:normal">' + (f.error ? '<span style="color:#d70015">' + esc(f.error) + '</span>' : 'Propietario + ' + esc(ADM[o.modulo] || 'administrador')) + '</small></div></div>' }).join('')
      + '</div></div>' + (clave ? '<a class="b1 wa" style="display:grid;place-items:center;text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(txt) + '">Enviar por WhatsApp</a>' : '') + '<button class="' + (clave ? 'b2' : 'b1') + '" data-nxe="ok">' + esc(boton) + '</button>');
    el.oninput = el.onkeydown = el.onchange = null;
    el.onclick = function (e) { var b = e.target.closest('[data-nxe]'); if (b && b.dataset.nxe === 'ok') alPulsar() };
  }

  /* ===== ＋ Nueva empresa (v616) ===== */
  function nueva(o, l, volver, listo) {
    var gs = grupos(l), gsel = '', ocup = false;
    var el = hoja('<div class="grab"></div><div class="hd"><div class="lg" style="width:44px;height:44px;border-radius:12px;background:var(--c);display:grid;place-items:center">' + (ICO[o.modulo] || '') + '</div><h2>' + esc(nom(o.modulo, 2)) + '<small>' + esc(o.app) + '</small></h2><button class="x" data-nxe="volver" aria-label="Volver al listado">✕</button></div><div class="bd">'
      + '<div class="g">Nombre del ' + esc(nom(o.modulo, 0)) + '</div><label class="pf"><input data-nxe="n" maxlength="120" autocomplete="off" placeholder="Ej. Trattoria Fratelli" aria-label="Nombre"></label>'
      + '<div class="g">NIT (opcional)</div><label class="pf"><input data-nxe="nit" class="mono" maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="CF" aria-label="NIT"></label>'
      + '<div class="g">¿Es del mismo dueño que otro?</div><div class="sg" data-nxe="sg"><button data-gs="" class="on">No</button>' + gs.map(function (g) { return '<button data-gs="' + esc(g.id) + '">' + esc(g.nombre) + '</button>' }).join('') + '<button data-gs="+">＋ Grupo</button></div>'
      + '<label class="pf" data-nxe="gnw" hidden><input data-nxe="gn" maxlength="80" autocomplete="off" placeholder="Nombre del grupo, ej. Grupo Fratelli" aria-label="Nombre del grupo"></label>'
      + '<div class="g">Dueño (opcional)</div><label class="pf"><input data-nxe="du" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="usuario o correo" aria-label="Dueño"></label>'
      + '<p class="ft" style="margin-top:-6px;margin-bottom:12px">Con un solo usuario entra a todos sus ' + esc(nom(o.modulo, 1)) + '. Si no existe, se crea con contraseña temporal.</p>'
      + (PL[o.modulo] ? '<div class="l"><label class="i"><div class="t">Crear usuarios de inicio al terminar<small>' + esc(PL[o.modulo].map(function (p) { return p[1].toLowerCase() }).join(', ')) + '</small></div><input type="checkbox" class="sw" data-nxe="ui" checked aria-label="Crear usuarios de inicio"></label></div>' : '')
      + '<div class="err" hidden></div></div><button class="b1" data-nxe="crear" disabled>Crear y entrar</button>'
      + '<p class="ft" style="margin-top:10px">Se crea la empresa, se activa ' + esc(o.app) + ' y entras como administrador. Queda anotado en la bitácora.</p>');
    var q = function (k) { return el.querySelector('[data-nxe=' + k + ']') }, bt = q('crear'), err = el.querySelector('.err');
    var valida = function () { bt.disabled = ocup || q('n').value.trim().length < 2 || (gsel === '+' && q('gn').value.trim().length < 2) };
    el.oninput = valida; el.onkeydown = null; el.onchange = null;
    if (matchMedia('(min-width:761px)').matches) setTimeout(function () { q('n').focus() }, 50);
    el.onclick = function (e) {
      var b = e.target.closest('[data-nxe],[data-gs]'); if (!b || ocup) return;
      if (b.dataset.gs !== undefined) { gsel = b.dataset.gs; [].forEach.call(q('sg').children, function (c) { c.classList.toggle('on', c === b) }); q('gnw').hidden = gsel !== '+'; if (gsel === '+') q('gn').focus(); return valida() }
      if (b.dataset.nxe === 'volver') return volver();
      if (b.dataset.nxe !== 'crear') return;
      var n = q('n').value.trim(), nit = q('nit').value.trim(), du = q('du').value.trim().toLowerCase(), ui = q('ui') ? q('ui').checked : false;
      ocup = true; valida(); err.hidden = true; bt.textContent = 'Creando…';
      o.sb.schema('api').rpc('creador_empresa_nueva', { p_modulo: o.modulo, p_nombre: n, p_nit: nit || null, p_razon: null, p_grupo: gsel && gsel !== '+' ? gsel : null, p_grupo_nombre: gsel === '+' ? q('gn').value.trim() : null })
        .then(function (r) {
          if (r.error) throw r.error; var d = r.data || {}; if (!d.vigente) throw new Error('Se creó «' + n + '», pero ' + o.app + ' no quedó activa. Revísala en Panel CORE.');
          var gn = gsel === '+' ? q('gn').value.trim() : (gs.filter(function (g) { return g.id === gsel })[0] || {}).nombre || null;
          var emp = { id: d.id, nombre: d.nombre, estado: 'activa', modulo_estado: 'activo', vigente: true, usuarios: 0, mio: true, nit: d.nit, grupo_id: d.grupo_id, grupo: d.grupo_id ? gn : null };
          l.push(emp); X.lista = l; ss('nxe.l.' + o.modulo, JSON.stringify(l)); recPon(o.modulo, emp.id); if (ui) ss('nxe.usr.' + o.modulo, emp.id);
          var res = { id: emp.id, nombre: emp.nombre, entro: true, usuarios: ui ? 0 : -1 };
          if (!du) return listo(res);
          bt.textContent = 'Dando acceso al dueño…';
          return darDueno(o, du, [emp]).then(function (f) { hojaDueno(o, '«' + emp.nombre + '» creado', f, 'Entrar a ' + emp.nombre, function () { listo(res) }) });
        })
        .catch(function (e2) {
          ocup = false; bt.textContent = 'Crear y entrar'; valida();
          var m = msg(e2); if (/NIT_DUPLICADO/.test(String(e2 && e2.message))) m += '. Si es otra sucursal del mismo negocio, créala sin NIT y únela a su grupo.';
          err.textContent = m; err.hidden = false; err.scrollIntoView && err.scrollIntoView({ block: 'nearest' });
        });
    };
  }

  /* ===== Unir (grupo del mismo dueño) / editar grupo (v616) ===== */
  function unir(o, l, gid, volver) {
    var g = gid ? (grupos(l).filter(function (x) { return x.id === gid })[0] || null) : null, ocup = false;
    var marcado = function (e) { return g ? e.grupo_id === g.id : false };
    var el = hoja('<div class="grab"></div><div class="hd"><h2>' + (g ? esc(g.nombre) + '<small>Editar grupo</small>' : 'Unir ' + esc(nom(o.modulo, 1)) + '<small>Elige los del mismo dueño</small>') + '</h2><button class="x" data-nxe="volver" aria-label="Volver al listado">✕</button></div><div class="bd">'
      + '<div class="g">Nombre del grupo</div><label class="pf"><input data-nxe="gn" maxlength="80" autocomplete="off" placeholder="Ej. Grupo Fratelli" value="' + esc(g ? g.nombre : '') + '" aria-label="Nombre del grupo"></label>'
      + '<div class="g">Dueño (opcional)</div><label class="pf"><input data-nxe="du" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="usuario o correo" aria-label="Dueño"></label>'
      + '<p class="ft" style="margin-top:-6px;margin-bottom:12px">Verá todos los del grupo con un solo usuario. Déjalo vacío si ya tiene acceso.</p>'
      + '<div class="g">' + esc(nom(o.modulo, 1).charAt(0).toUpperCase() + nom(o.modulo, 1).slice(1)) + '</div><div class="l">'
      + l.map(function (e) { var otro = e.grupo_id && !marcado(e) ? ' · en ' + (e.grupo || 'otro grupo') : ''; return '<label class="i"><input type="checkbox" class="cb" value="' + esc(e.id) + '"' + (marcado(e) ? ' checked' : '') + '><div class="lg" style="' + tinte(e.id) + '">' + esc(ini(e.nombre)) + '</div><div class="t">' + esc(e.nombre) + '<small>' + esc((e.nit ? 'NIT ' + e.nit : 'Sin NIT') + otro) + '</small></div></label>' }).join('')
      + '</div><p class="ft">Cada uno conserva su NIT, su carta, su caja y su facturación. Unir no mezcla datos ni facturas.</p><div class="err" hidden></div></div>'
      + '<button class="b1" data-nxe="ok" disabled></button>' + (g ? '<button class="b2 rj" data-nxe="des">Deshacer grupo</button>' : ''));
    var q = function (k) { return el.querySelector('[data-nxe=' + k + ']') }, bt = q('ok'), err = el.querySelector('.err');
    var ids = function () { return [].map.call(el.querySelectorAll('.cb:checked'), function (c) { return c.value }) };
    var pinta = function () { var n = ids().length; bt.textContent = g ? 'Guardar grupo · ' + n : (n < 2 ? 'Elige al menos 2' : 'Unir ' + n + ' ' + nom(o.modulo, 1)); bt.disabled = ocup || q('gn').value.trim().length < 2 || (!g && n < 2) };
    pinta(); el.oninput = pinta; el.onchange = pinta; el.onkeydown = null;
    var guardar = function (lista) {
      var du = q('du').value.trim().toLowerCase(), nombre = q('gn').value.trim();
      ocup = true; pinta(); err.hidden = true; bt.textContent = 'Guardando…';
      o.sb.schema('api').rpc('creador_grupo_guardar', { p_grupo: g ? g.id : null, p_nombre: nombre, p_empresas: lista })
        .then(function (r) { if (r.error) throw r.error; return refrescar(o, l) })
        .then(function () {
          if (!du || !lista.length) return volver();
          bt.textContent = 'Dando acceso al dueño…';
          var emps = l.filter(function (e) { return lista.indexOf(e.id) >= 0 });
          return darDueno(o, du, emps).then(function (f) { hojaDueno(o, nombre, f, 'Listo', volver) });
        })
        .catch(function (e2) { ocup = false; pinta(); err.textContent = msg(e2); err.hidden = false });
    };
    el.onclick = function (e) {
      var b = e.target.closest('[data-nxe]'); if (!b || ocup) return;
      if (b.dataset.nxe === 'volver') return volver();
      if (b.dataset.nxe === 'ok' && !bt.disabled) return guardar(ids());
      if (b.dataset.nxe === 'des') return guardar([]);
    };
  }

  /* ===== Dueño con varias empresas (no creador): cambia entre las suyas con lo que ya trajo mi_contexto (0 consultas) ===== */
  function propias(o, lista, actual) {
    var el = abrir('<div class="grab"></div><div class="hd"><div class="lg" style="width:44px;height:44px;border-radius:12px;background:var(--c);display:grid;place-items:center">' + (ICO[o.modulo] || '') + '</div><h2>Tus ' + esc(nom(o.modulo, 1)) + '<small>' + esc(o.app) + ' · ' + lista.length + '</small></h2><button class="x" data-nxe="x" aria-label="Cerrar">✕</button></div><div class="bd"><div class="l">'
      + lista.map(function (e) { return '<button class="i" data-nxe-id="' + esc(e.id) + '"><div class="lg" style="' + tinte(e.id) + '">' + esc(ini(e.nombre)) + '</div><div class="t">' + esc(e.nombre) + '</div>' + (e.id === actual ? '<span class="p ok">Estás aquí</span>' : '<span class="ch">›</span>') + '</button>' }).join('')
      + '</div></div>', true);
    el.onclick = function (e) {
      var b = e.target.closest('[data-nxe],[data-nxe-id]'); if (!b) return;
      if (b.dataset.nxe === 'x' || b.dataset.nxeId === actual) return cerrar();
      if (o.guardar) o.guardar(b.dataset.nxeId); cerrar(true); location.reload();
    };
  }

  /* Al arrancar la app. Devuelve {id, nombre, entro} o null (seguir como antes). */
  function iniciar(o) {
    X.o = o; var vuelta = ss('nxe.elegida.' + o.modulo);
    if (ls('nxe_off') === '1' || !o.sb || !o.me || !o.me.plataforma) return Promise.resolve(null);
    if (vuelta) { ss('nxe.elegida.' + o.modulo, null); ss('nxe.ya.' + o.modulo, vuelta); ls('nxe.ult.' + o.modulo, vuelta); try { X.lista = JSON.parse(ss('nxe.l.' + o.modulo) || 'null') } catch (_) { } return Promise.resolve({ id: vuelta, entro: false, vuelta: true }) }
    /* Se pregunta al llegar desde Apps (o la primera vez en esta pestaña). Al recargar la app o volver a ella sin pasar por Apps, sigue en la misma empresa sin consultar. */
    /* v649 · al abrir Nexa directo en la última app se sigue en la última empresa elegida, sin preguntar */
    var re = ss('nx_reanuda') === o.modulo, ult = ls('nxe.ult.' + o.modulo); if (re) ss('nx_reanuda', null);
    if (re && ult && !ss('nxe.ya.' + o.modulo)) ss('nxe.ya.' + o.modulo, ult);
    /* v653 · se pregunta SOLO al tocar el mosaico en Apps (marca nxe_pregunta) o al llegar navegando desde Apps; al recargar
       (Carlos: «lo actualizo y me sigue preguntando») el referrer sigue siendo Apps, por eso se mira el tipo de navegación. Sin empresa recordada, se pregunta. */
    var ya = ss('nxe.ya.' + o.modulo) || ult, desdeApps = ss('nxe_pregunta') === o.modulo; ss('nxe_pregunta', null);
    if (!desdeApps && !re) { try { var rf = new URL(document.referrer), nv = (performance.getEntriesByType('navigation')[0] || {}).type; desdeApps = nv === 'navigate' && !ss('nxe_ref_' + o.modulo) && rf.origin === location.origin && /\/(index\.html)?$/.test(rf.pathname) } catch (_) { } }
    ss('nxe_ref_' + o.modulo, '1');
    if (ya) ss('nxe.ya.' + o.modulo, ya);
    if (ya && !desdeApps) return Promise.resolve({ id: ya, entro: false, vuelta: true });
    return o.sb.schema('api').rpc('creador_empresas', { p_modulo: o.modulo }).then(function (r) {
      if (r.error) throw r.error; var l = Array.isArray(r.data) ? r.data : []; X.lista = l; ss('nxe.l.' + o.modulo, JSON.stringify(l));
      var ok = l.filter(function (e) { return e.vigente });
      if (ok.length === 1 && ok[0].mio) return null;   /* con 0 empresas igual se muestra: desde ahí se crea la primera (v616) */
      return selector(o, l, null, false).then(function (x) { cerrar(true); if (x) { ss('nxe.ya.' + o.modulo, x.id); ls('nxe.ult.' + o.modulo, x.id) } return x });
    }).catch(function () { cerrar(true); return null });
  }
  /* Cuando la app ya cargó la empresa: muestra el botón con el nombre arriba del contenido (solo el creador) y ofrece usuarios de inicio si está vacía. */
  function montar(o2) {
    var o = X.o; if (!o || !o.me || ls('nxe_off') === '1') return;
    var crea = !!o.me.plataforma, suyas = !crea && Array.isArray(o2.lista) && o2.lista.length > 1 && o.guardar;
    if (!crea && !suyas) return;
    X.actual = { id: o2.id, nombre: o2.nombre }; estilo();
    if (window.__NXB && !window.__NXB.__nxe) { var c0 = window.__NXB.cerrar; window.__NXB.cerrar = function () { return (X.abierta && X.abierta.cerrable && cerrar()) || c0() }; window.__NXB.__nxe = 1 }
    var host = document.querySelector(o.host || '#main'); if (!host) return;
    var poner = function () {
      if (host.querySelector(':scope > .nxe-chip')) return;
      var ref = host.firstElementChild; if (ref && o.tras && ref.matches(o.tras)) ref = ref.nextSibling;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'nxe-chip'; b.setAttribute('aria-label', 'Cambiar de empresa');
      b.innerHTML = '<span class="lg" style="' + tinte(o2.id) + '">' + esc(ini(o2.nombre)) + '</span><span>' + esc(o2.nombre) + '</span><i>▾</i>';
      b.addEventListener('click', crea ? cambiar : function () { propias(o, o2.lista, o2.id) }); host.insertBefore(b, ref || null);
    };
    poner(); new MutationObserver(poner).observe(host, { childList: true });
    if (!crea) return;
    var pide = ss('nxe.usr.' + o.modulo); if (pide) ss('nxe.usr.' + o.modulo, null);
    if (PL[o.modulo] && (pide === o2.id || (o2.entro && o2.usuarios === 0))) setTimeout(function () { usuarios(o) }, 400);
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
  function usuarios(o, empG) {
    var emp = empG || X.actual; if (!emp || !PL[o.modulo]) return;
    /* C26 · modo gerente (o.gerente): sin la fila Gerente (eso solo lo da el creador) y el servidor limita a su restaurante */
    var pl = PL[o.modulo].filter(function (p) { return !o.gerente || p[2] !== 'administrador' }).map(function (p) { return { k: p[0], n: p[1], rol: p[2], rn: p[3], c: p[4] } }), pre = prefijo(emp.nombre);
    /* v630: correlativo. Empieza después del número más alto que ya tiene la empresa (lista «Ya creados») y, si un nombre ya existe en Nexa, crearLote pasa solo al siguiente. */
    var desde = {};
    /* C29 · el nombre corto es único en todo Nexa: se pregunta al servidor (una llamada con el nombre y hasta 5 opciones). libre: null = revisando */
    var libre = null, sug = [], tPre = 0, prePropio = false, vPre = 0;
    var revisar = function () {
      var v = ++vPre, cand = opciones(emp.nombre, pre); libre = /^[a-z0-9][a-z0-9_-]{1,13}$/.test(pre) ? null : false; sug = []; pinta(); if (libre === false) return;
      o.sb.schema('api').rpc('prefijos_libres', { p_empresa: emp.id, p_prefijos: cand }).then(function (r) {
        if (v !== vPre) return;
        if (r.error) { libre = true; return pinta() }   /* si no se pudo revisar, el servidor vuelve a comprobarlo al crear */
        var l = r.data; if (!Array.isArray(l)) { libre = true; return pinta() } libre = l.indexOf(pre) >= 0; sug = l.filter(function (x) { return x !== pre }).slice(0, 3); pinta();
      }, function () { if (v === vPre) { libre = true; pinta() } });
    };
    var nombres = function () { var out = []; pl.forEach(function (p) { var d = desde[pre + p.k] || 0; for (var i = 1; i <= p.c; i++) out.push({ u: pre + p.k + (d + i), base: pre + p.k, rol: p.rol, rn: p.rn }) }); return out };
    var el = abrir('<div class="grab"></div><div class="hd"><h2>Usuarios de inicio<small>' + esc(emp.nombre) + ' · ' + esc(o.app) + '</small></h2><button class="x" data-nxe="x" aria-label="Cerrar">✕</button></div><div class="bd">'
      + '<p class="tx">Cada usuario lleva delante el nombre corto de la empresa, porque un usuario no se repite en todo Nexa. Cada uno recibe una contraseña de 6 números al azar que ves al crearlos; cada persona puede cambiarla dentro de la app (toca su nombre arriba).</p>'
      + '<div class="g">Nombre corto</div><label class="pf"><input class="mono" data-nxe="pre" value="' + esc(pre) + '" maxlength="14" autocapitalize="off" autocomplete="off" spellcheck="false" aria-label="Nombre corto"><span data-nxe="ej"></span></label><div data-nxe="lib" style="margin:-8px 18px 12px;font-size:13px"></div>'
      + '<div class="g">Cuántos de cada uno</div><div class="l" data-nxe="pl"></div><div class="err" hidden></div>'
      + '<div class="g">Ya creados</div><div data-nxe="selbar" hidden style="display:flex;gap:8px;align-items:center;margin:0 0 8px"><button class="b2" data-nxe="todos" style="width:auto;margin:0;padding:6px 10px;font-size:13px">Seleccionar todos</button><button class="b2" data-nxe="ncv" disabled style="flex:1;margin:0;padding:6px 10px;font-size:13px">Nueva contraseña a 0</button></div><div class="l" data-nxe="ya"><div class="i" style="cursor:default"><div class="t"><small>Cargando…</small></div></div></div></div><button class="b1" data-nxe="crear"></button>', true);
    var ePl = el.querySelector('[data-nxe=pl]'), ePre = el.querySelector('[data-nxe=pre]'), eEj = el.querySelector('[data-nxe=ej]'), eLib = el.querySelector('[data-nxe=lib]'), bt = el.querySelector('[data-nxe=crear]'), err = el.querySelector('.err');
    var pinta = function () {
      ePl.innerHTML = pl.map(function (p, i) { var ej = [], d0 = desde[pre + p.k] || 0; for (var j = 1; j <= Math.min(p.c, 2); j++) ej.push(pre + p.k + (d0 + j)); return '<div class="i" style="cursor:default"><div class="t">' + esc(p.n) + '<small class="mono">' + esc(ej.join(', ') || 'ninguno') + (p.c > 2 ? '…' : '') + '</small></div><div class="st"><button data-nxe="m" data-i="' + i + '" aria-label="Menos">−</button><b>' + p.c + '</b><button data-nxe="p" data-i="' + i + '" aria-label="Más">+</button></div></div>' }).join('');
      var n = nombres().length, okp = /^[a-z0-9][a-z0-9_-]{1,13}$/.test(pre); eEj.textContent = okp ? pre + pl[0].k + ((desde[pre + pl[0].k] || 0) + 1) : 'solo letras y números';
      eLib.innerHTML = !okp ? '' : libre === null ? '<span style="color:var(--m)">Revisando si está libre…</span>' : libre ? '<span style="color:var(--ok)">✓ Libre en Nexa' + (prePropio ? ' (es el de esta empresa)' : '') + '</span>'
        : '<span style="color:#d70015">«' + esc(pre) + '» lo usa otra empresa en Nexa. Elige otro.</span>' + (sug.length ? '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">' + sug.map(function (x) { return '<button class="b2 mono" data-nxe="sug" data-v="' + esc(x) + '" style="width:auto;margin:0;padding:5px 10px;font-size:13px">' + esc(x) + '</button>' }).join('') + '</div>' : '');
      bt.textContent = n ? (okp && libre === false ? 'Elige otro nombre corto' : 'Crear ' + n + (n === 1 ? ' usuario' : ' usuarios')) : 'Elige al menos uno'; bt.disabled = !n || !okp || libre !== true;
    };
    pinta(); revisar();
    /* v629 · «Ya creados»: lista las personas de la empresa con su usuario y rol, y «Nueva contraseña» (core-accesos restablecer). Una sola consulta al abrir. */
    var eYa = el.querySelector('[data-nxe=ya]'), rn = {}, ya = [], tocado = false;
    pl.forEach(function (p) { rn[o.modulo + '.' + p.rol] = p.rn }); rn['core.propietario'] = 'Propietario';
    var usrDe = function (e) { return String(e || '').toLowerCase().replace(/@planes\.sistegua\.com$/, '') };
    var rolesDe = function (m) { var v = []; (m.roles || []).forEach(function (x) { var c = String(x).split('.').pop(), t = rn[x] || (c.charAt(0).toUpperCase() + c.slice(1)); if (v.indexOf(t) < 0) v.push(t) }); return v.join(' · ') };
    /* v630: «Ya creados» en el orden de la plantilla (meseros 1, 2…, cocina, barra, caja, encargado, gerente) y al final los demás por nombre */
    var orden = function (m) { var u = usrDe(m.email), r = 999, n = 0; pl.forEach(function (p, i) { var mm = u.match(new RegExp('^[a-z0-9_-]*?' + p.k + '(\\d+)$')); if (r === 999 && mm) { r = i; n = +mm[1] } }); return [r, n, u] };
    /* v635 · «Nueva contraseña» a varios: casillas solo en quien se puede restablecer (el servidor vuelve a comprobarlo, C26 + C28).
       Encargado (sin ser gerente ni dueño): solo meseros, cocina, barra y caja. Nunca dueños ni gerentes desde esta hoja. */
    var OPER = o.encargado ? ['mesero', 'cocina', 'bartender', 'cajero'] : ['mesero', 'cocina', 'bartender', 'cajero', 'encargado', 'lector'];
    var reiniciable = function (m) { var r = (m.roles || []).map(String); if (m.estado === 'baja' || (o.yo && m.user_id === o.yo)) return false; if (!o.gerente) return r.length > 0 && r.every(function (x) { return x.indexOf('core.') !== 0 }); return r.length > 0 && r.every(function (x) { return x.indexOf(o.modulo + '.') === 0 && OPER.indexOf(x.slice(o.modulo.length + 1)) >= 0 }) };
    /* v704 · Eliminar: solo el creador de Nexa (lista de plataforma), nunca a sí mismo; el servidor vuelve a comprobar (api.pla_miembro_estado: plataforma maestro, no deja sin propietario) */
    var yoId = o.yo || null; if (!o.gerente && !yoId) o.sb.auth.getSession().then(function (r) { yoId = r && r.data && r.data.session && r.data.session.user ? r.data.session.user.id : null; eYa.querySelectorAll('[data-nxe=del]').forEach(function (b) { var m = ya[+b.dataset.i]; if (m && m.user_id === yoId) b.remove() }) }).catch(function () {});
    var eliminable = function (m) { return !o.gerente && m.estado === 'activa' && !(yoId && m.user_id === yoId) };
    var eBar = el.querySelector('[data-nxe=selbar]'), eNcv = el.querySelector('[data-nxe=ncv]');
    var cuenta = function () { var n = el.querySelectorAll('[data-nxe=sel]:checked').length; eNcv.disabled = !n; eNcv.dataset.ok = ''; eNcv.textContent = 'Nueva contraseña a ' + n; return n };
    el.addEventListener('change', function (e) { if (e.target.closest('[data-nxe=sel]')) cuenta() });
    var nada = function (t, c) { eYa.innerHTML = '<div class="i" style="cursor:default"><div class="t"><small' + (c ? ' style="color:#d70015"' : '') + '>' + esc(t) + '</small></div></div>' };
    (o.gerente ? o.sb.schema('api').rpc('gerente_miembros', { p_empresa: emp.id }) : o.sb.schema('api').rpc('pla_miembros_listar', { p_empresa: emp.id, p_limite: 200 })).then(function (r) {
      if (r.error) return nada(msg(r.error), 1);
      /* v704 · «Eliminar» deja a la persona suspendida en la empresa (no entra, su historial queda); ya no sale en la lista. Los números siguen contando a todos para no repetir usuarios. */
      var todos = r.data || []; ya = todos.filter(function (m) { return m.estado === 'activa' });
      ya.sort(function (x, y) { var a = orden(x), b = orden(y); return a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0) });
      todos.forEach(function (m) { var mm = usrDe(m.email).match(/^([a-z0-9_-]*?[a-z_-])(\d+)$/); if (mm) desde[mm[1]] = Math.max(desde[mm[1]] || 0, +mm[2]) });
      /* C29 · si la empresa ya tiene usuarios de inicio, su nombre corto es el que ya usa (p. ej. Restaurante Mayor sigue con «casa») */
      if (!tPre) { var cu = {}, mejor = ''; ya.forEach(function (m) { var u = usrDe(m.email), k = pl.map(function (p) { return p.k }).join('|'), mm = u.match(new RegExp('^([a-z0-9][a-z0-9_-]{1,13}?)(' + k + ')\\d+$')); if (mm) { cu[mm[1]] = (cu[mm[1]] || 0) + 1; if (!mejor || cu[mm[1]] > cu[mejor]) mejor = mm[1] } });
        if (mejor) { prePropio = true; if (mejor !== pre) { pre = mejor; ePre.value = pre; revisar() } } }
      /* si la empresa ya tiene usuarios de inicio, los contadores empiezan en 0: solo se crean los que se pidan (no se duplica la plantilla) */
      if (ya.some(function (m) { return orden(m)[0] < 999 }) && !tocado) pl.forEach(function (p) { p.c = 0 });
      pinta();
      if (!ya.length) return nada('Todavía no hay usuarios en esta empresa.');
      var nSel = ya.filter(reiniciable).length; eBar.hidden = !nSel;
      eYa.innerHTML = ya.map(function (m, i) { return '<div class="i" style="cursor:default">' + (reiniciable(m) ? '<input type="checkbox" data-nxe="sel" data-i="' + i + '" aria-label="Seleccionar" style="width:22px;height:22px;margin:0 10px 0 0;flex:none">' : '<span style="width:32px;flex:none"></span>') + '<div class="t mono">' + esc(usrDe(m.email)) + '<small style="white-space:normal">' + esc(rolesDe(m) || 'Sin rol') + (m.estado === 'activa' ? '' : ' · ' + esc(m.estado)) + '</small></div><div style="display:flex;flex-direction:column;align-items:flex-end;gap:2px;flex:none"><button class="b2" style="width:auto;margin:0;padding:6px 10px;font-size:13px" data-nxe="nc" data-i="' + i + '">Nueva contraseña</button>' + (eliminable(m) ? '<button class="b2" style="width:auto;margin:0;padding:4px 10px;font-size:13px;color:#d70015" data-nxe="del" data-i="' + i + '">Eliminar</button>' : '') + '</div></div>' }).join('');
    }, function (e) { nada(msg(e), 1) });
    ePre.addEventListener('input', function () { pre = ePre.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''); if (pre !== ePre.value) ePre.value = pre; tPre = 1; prePropio = false; libre = null; pinta(); clearTimeout(revisar.t); revisar.t = setTimeout(revisar, 350) });
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-nxe]'); if (!b) return; var k = b.dataset.nxe;
      if (k === 'x') return cerrar();
      if (k === 'sug') { pre = b.dataset.v; ePre.value = pre; tPre = 1; prePropio = false; return revisar() }
      if (k === 'm' || k === 'p') { tocado = true; var p = pl[+b.dataset.i]; p.c = Math.max(0, p.c + (k === 'p' ? 1 : -1))  /* v634: sin tope (Carlos: «si quiero crear 15 de un solo, que se cree») */; return pinta() }
      if (k === 'todos') { var cs = el.querySelectorAll('[data-nxe=sel]'), todas = Array.prototype.every.call(cs, function (c) { return c.checked }); cs.forEach(function (c) { c.checked = !todas }); b.textContent = todas ? 'Seleccionar todos' : 'Quitar selección'; return cuenta() }
      if (k === 'ncv') { var sel = Array.prototype.map.call(el.querySelectorAll('[data-nxe=sel]:checked'), function (c) { return ya[+c.dataset.i] }).filter(Boolean); if (!sel.length) return;
        if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = '¿Seguro? Toca otra vez (' + sel.length + ')'; return }
        b.disabled = true; err.hidden = true; var res = [], j = 0;
        var sig = function () { if (j >= sel.length) return fin(o, emp, res, true); var m = sel[j++]; b.textContent = 'Generando ' + j + ' de ' + sel.length + '…';
          return invocar(o, { accion: 'restablecer', empresa: emp.id, user: m.user_id, inicio: orden(m)[0] < 999 }).then(function (r) { res.push({ u: usrDe(m.email), rn: rolesDe(m), clave: r.clave }) }, function (e) { res.push({ u: usrDe(m.email), rn: rolesDe(m), error: msg(e) }) }).then(sig) };
        return sig();
      }
      if (k === 'nc') { var m = ya[+b.dataset.i]; if (!m) return; if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = '¿Seguro? Toca otra vez'; return }
        b.disabled = true; b.textContent = 'Generando…'; err.hidden = true;
        return invocar(o, { accion: 'restablecer', empresa: emp.id, user: m.user_id, inicio: orden(m)[0] < 999 }).then(function (r) { fin(o, emp, [{ u: usrDe(m.email), rn: rolesDe(m), clave: r.clave }], true) }, function (e) { b.disabled = false; b.dataset.ok = ''; b.textContent = 'Nueva contraseña'; err.textContent = msg(e); err.hidden = false });
      }
      if (k === 'del') { var md = ya[+b.dataset.i]; if (!md) return; if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = '¿Eliminar ' + usrDe(md.email) + '? Toca otra vez'; return }
        b.disabled = true; b.textContent = 'Eliminando…'; err.hidden = true;
        return o.sb.schema('api').rpc('pla_miembro_estado', { p_empresa: emp.id, p_user: md.user_id, p_estado: 'suspendida' }).then(function (r) {
          if (r.error) { b.disabled = false; b.dataset.ok = ''; b.textContent = 'Eliminar'; err.textContent = /ULTIMO_PROPIETARIO/.test(r.error.message || '') ? 'No se puede: es el único propietario de la empresa.' : msg(r.error); err.hidden = false; return }
          md.estado = 'suspendida'; var fila = b.closest('.i'); if (fila) { var cb = fila.querySelector('[data-nxe=sel]'); if (cb) cb.checked = false; fila.remove() } cuenta();
          if (!eYa.querySelector('.i')) nada('Todavía no hay usuarios en esta empresa.') }, function (e) { b.disabled = false; b.dataset.ok = ''; b.textContent = 'Eliminar'; err.textContent = msg(e); err.hidden = false });
      }
      if (k === 'crear') crearLote(o, emp, nombres().filter(function (x) { return USR.test(x.u) }), bt, err);
    });
  }
  function invocar(o, body) {
    if (o.gerente) body.gerente = true;
    return o.sb.functions.invoke('core-accesos', { body: body }).then(function (r) {
      if (r.error) { var c = r.error.context; return (c && c.json ? c.json().catch(function () { return null }) : Promise.resolve(null)).then(function (j) { throw new Error((j && j.error) || r.error.message || 'No se pudo completar.') }) }
      if (!r.data || !r.data.ok) throw new Error((r.data && r.data.error) || 'No se pudo completar.'); return r.data;
    });
  }
  function crearLote(o, emp, lista, bt, err) {
    if (!lista.length) return; bt.disabled = true; err.hidden = true; var res = [], i = 0;
    var tope = {}; lista.forEach(function (x) { var n = +(x.u.slice((x.base || '').length)) || 0; if (x.base) tope[x.base] = Math.max(tope[x.base] || 0, n) });
    var intento = function (x, u, k) {
      return invocar(o, { accion: 'crear', empresa: emp.id, usuario: u, nombre: u, roles: [{ modulo: o.modulo, codigo: x.rol }], nuevo: true })
        .then(function (r) { res.push({ u: r.usuario || u, rn: x.rn, clave: r.clave || '' }) }, function (e) {
          /* ya existe en Nexa (otra empresa o creado antes): sigue con el siguiente número libre, hasta 30 intentos */
          if (x.base && k < 30 && /ya existe|ya está en uso/i.test(String(e && e.message))) { tope[x.base] = (tope[x.base] || 0) + 1; return intento(x, x.base + tope[x.base], k + 1) }
          res.push({ u: u, rn: x.rn, error: msg(e) });
        });
    };
    var paso = function () {
      if (i >= lista.length) return fin(o, emp, res);
      var x = lista[i++]; bt.textContent = 'Creando ' + i + ' de ' + lista.length + '…';
      intento(x, x.u, 0).then(paso);
    };
    paso();
  }
  function fin(o, emp, res, nueva) {
    var hechos = res.filter(function (r) { return r.clave }), url = location.origin + '/';
    if (X.lista && !nueva) { X.lista.forEach(function (e) { if (e.id === emp.id) e.usuarios = (e.usuarios || 0) + hechos.length }); ss('nxe.l.' + o.modulo, JSON.stringify(X.lista)) }
    var txt = 'NEXA · ' + emp.nombre + '\nEntra en ' + url + ' con tu usuario y tu contraseña. Puedes cambiarla dentro de la app: toca tu nombre arriba.\n\n' + hechos.map(function (r) { return r.rn + '\nUsuario: ' + r.u + '\nContraseña: ' + r.clave }).join('\n\n');   /* v631: cada usuario en su bloque, separado por una línea (Carlos) */
    var el = abrir('<div class="grab"></div><div class="hd"><div class="lg" style="width:44px;height:44px;border-radius:12px;background:var(--okb);color:var(--ok);display:grid;place-items:center;font-size:22px;font-weight:700">✓</div><h2>' + (nueva ? (res.length > 1 ? 'Nuevas contraseñas (' + hechos.length + ')' : 'Nueva contraseña') : hechos.length + (hechos.length === 1 ? ' usuario creado' : ' usuarios creados')) + '<small>' + esc(emp.nombre) + ' · ' + esc(o.app) + '</small></h2><button class="x" data-nxe="x" aria-label="Cerrar">✕</button></div><div class="bd">'
      + '<p class="tx">' + (nueva ? 'La contraseña anterior ya no sirve. ' : '') + 'Cada persona puede cambiar su contraseña dentro de la app (toca su nombre arriba).</p><div class="l">'
      + res.map(function (r) { return '<div class="i" style="cursor:default"><div class="t mono">' + esc(r.u) + '<small style="white-space:normal">' + esc(r.rn) + (r.clave ? ' · contraseña <b style="color:var(--t)">' + esc(r.clave) + '</b>' : ' · <span style="color:#d70015">' + esc(r.error) + '</span>') + '</small></div></div>' }).join('')
      + '</div></div>' + (hechos.length ? '<a class="b1 wa" style="display:grid;place-items:center;text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(txt) + '">Enviar por WhatsApp</a><button class="b2" data-nxe="cp">Copiar todo</button>' : '<button class="b2" data-nxe="x">Cerrar</button>'), true);
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-nxe]'); if (!b) return;
      if (b.dataset.nxe === 'x') return cerrar();
      if (b.dataset.nxe === 'cp') { var h = function () { b.textContent = 'Copiado' }; if (navigator.clipboard) navigator.clipboard.writeText(txt).then(h, function () { b.textContent = 'No se pudo copiar' }); }
    });
  }
  window.NXE = { iniciar: iniciar, montar: montar, cambiar: cambiar, usuarios: function () { if (X.o) usuarios(X.o) },
    /* C26 · el gerente o dueño crea y ve los usuarios de SU restaurante (o = {sb, modulo, app}; emp = {id, nombre}) */
    usuariosGerente: function (o, emp) { estilo(); usuarios(Object.assign({}, o, { gerente: true }), emp) }, _prefijo: prefijo, _plantillas: PL };
})();
