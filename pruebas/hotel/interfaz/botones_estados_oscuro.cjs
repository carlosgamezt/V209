/* v580 · Igual que botones_estados.cjs pero con el modo oscuro activo (nexa_tema=oscuro). */
/* Hotel: revisión de contraste de botones en todos sus estados (normal, hover, tocado/active, foco, foco con teclado, deshabilitado),
   en todas las vistas y pestañas, celular y PC. Modo demostración (sin servidor).
   Uso: node pruebas/hotel/interfaz/botones_estados.cjs [--detalle] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), DET = process.argv.includes('--detalle');
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const VISTAS = [['inicio'], ['reservaciones', 'calendario'], ['reservaciones', 'lista'], ['estadias', 'encasa'], ['estadias', 'movimientos'], ['estadias', 'huespedes'], ['habitaciones'], ['caja', 'turno'], ['caja', 'movimientos'], ['caja', 'cierres'], ['caja', 'fel'], ['gestion', 'hoteles'], ['gestion', 'habitaciones'], ['gestion', 'tarifas'], ['gestion', 'usuarios'], ['gestion', 'permisos'], ['gestion', 'config'], ['reportes'], ['tareas'], ['cuenta']];
const DIALOGOS = ['fichaHab(D().habitaciones[0].id)', 'nuevaRes()', 'fichaRes(resH()[0].id)', 'correoRes(resH()[0].id)', 'cancelarRes(resH().find(r=>r.estado==="confirmada").id)', 'fichaHues(D().huespedes[0].id)',
  'checkin(resH().find(r=>["confirmada","tentativa"].includes(r.estado)).id)', 'fichaEst(resH().find(r=>r.estado==="en_casa").id)', 'consumo(resH().find(r=>r.estado==="en_casa").id)', 'ampliar(resH().find(r=>r.estado==="en_casa").id)',
  'traslado(resH().find(r=>r.estado==="en_casa").id)', 'checkout(resH().find(r=>r.estado==="en_casa").id)', 'cobrar(resH().find(r=>r.estado==="en_casa").id)', 'hoteles()', 'mas()', 'notifs()', 'buscarMovil()', 'abrirCaja()', 'cerrarCaja()', 'altaMasiva()', 'nuevoHotel()', 'nuevoModulo()', 'nuevoTipo()', 'nuevaTemp()', 'miCta("datos")'];
const ESTADOS = [[], ['hover'], ['active'], ['focus'], ['focus', 'focus-visible'], ['active', 'focus', 'hover'], 'disabled'];
const MIN = 3; // contraste mínimo aceptado para texto de botón (WCAG AA texto grande / componentes)
const medir = () => {
  const lum = c => { const m = c.match(/[\d.]+/g).map(Number); const [r, g, b] = m.slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return [.2126 * r + .7152 * g + .0722 * b, m[3] ?? 1, m.slice(0, 3)] };
  const mezcla = (top, a, bot) => top.map((v, i) => v * a + bot[i] * (1 - a));
  const fondo = el => { let capas = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); const c = s.backgroundColor.match(/[\d.]+/g).map(Number); const a = c[3] ?? 1; if (a > 0) capas.push([c.slice(0, 3), a]); if (a >= 1) break } let col = [255, 255, 255]; for (const [c, a] of capas.reverse()) col = mezcla(c, a, col); return col };
  const L = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b };
  const el = window.__b, s = getComputedStyle(el); const bg = fondo(el); const tc = s.color.match(/[\d.]+/g).map(Number); const ta = (tc[3] ?? 1) * Number(s.opacity);
  const fill = s.webkitTextFillColor && !/currentcolor/i.test(s.webkitTextFillColor) ? s.webkitTextFillColor.match(/[\d.]+/g).map(Number) : tc;
  const txt = mezcla(fill.slice(0, 3), (fill[3] ?? 1) * Number(s.opacity), bg); const l1 = L(txt), l2 = L(bg);
  return { c: +((Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05)).toFixed(2), color: s.color, bg: 'rgb(' + bg.map(Math.round) + ')', outline: s.outlineStyle !== 'none' ? s.outlineWidth + ' ' + s.outlineColor : '', op: s.opacity };
};
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch(); const malos = new Map(); let total = 0;
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }); await ctx.addInitScript(()=>localStorage.setItem('nexa_tema','oscuro')); const p = await ctx.newPage();
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`); await p.waitForFunction(() => typeof ir === 'function' && S.demo && S.hotel); await p.waitForTimeout(300);
    const cdp = await ctx.newCDPSession(p); await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    for (const [v, t] of [...VISTAS, ...DIALOGOS.map(d => ['diálogo', d])]) {
      if (v === 'diálogo') { const abierto = await p.evaluate(d => { try { const x = document.querySelector('dialog[open]'); if (x) x.close(); ir('inicio'); eval(d); return !!document.querySelector('dialog[open]') } catch (e) { return String(e) } }, t); await p.waitForTimeout(150); if (abierto !== true) { console.log(`AVISO ${D}: no se abrió ${t}: ${abierto}`); continue } }
      else { await p.evaluate(() => { const x = document.querySelector('dialog[open]'); if (x) x.close() }); await p.evaluate(([v, t]) => ir(v, t), [v, t]) } await p.waitForTimeout(120);
      const n = await p.evaluate(() => { const raiz = document.querySelector('dialog[open]') || document; window.__bs = [...raiz.querySelectorAll('button,.seg-op span,.cob-modo span,[role=button],a.btn')].filter(e => e.offsetParent || getComputedStyle(e).position === 'fixed').filter(e => e.getBoundingClientRect().width > 0 && (e.innerText || '').trim()); return window.__bs.length });
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 }); const base = {};
      for (let i = 0; i < n; i++) {
        const info = await p.evaluate(i => { const e = window.__bs[i]; window.__b = e; e.setAttribute('data-aud', i); return { t: (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40), cls: e.className, dis: e.disabled } }, i);
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-aud="${i}"]` }); if (!nodeId) continue;
        for (const st of ESTADOS) {
          if (st === 'disabled') { if (!('disabled' in await p.evaluate(() => ({ ...(window.__b.tagName === 'BUTTON' ? { disabled: 1 } : {}) })))) continue; await p.evaluate(() => { window.__b.__d = window.__b.disabled; window.__b.disabled = true }) }
          else await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: st });
          const m = await p.evaluate(medir); total++;
          if (st === 'disabled') await p.evaluate(() => { window.__b.disabled = window.__b.__d }); else await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
          const nom = st === 'disabled' ? 'deshabilitado' : st.length ? st.join('+') : 'normal';
          const umbral = st === 'disabled' || info.dis ? 2 : MIN; // deshabilitado puede ser tenue, pero legible
          if (DET) console.log(`${D} ${v}/${t || ''} «${info.t}» .${info.cls} ${nom}: ${m.c} ${m.color} sobre ${m.bg} ${m.outline}`);
          if (/\bprimary\b/.test(info.cls) && st !== 'disabled' && m.color !== 'rgb(255, 255, 255)') { const k = `${v}/${t || '-'} «${info.t}» [${nom}] acción principal sin texto blanco`; if (!malos.has(k)) malos.set(k, `${D}: ${m.color} sobre ${m.bg}`) }
          if (/\bprimary\b/.test(info.cls) && st === 'disabled' && m.bg === base[i]) { const k = `${v}/${t || '-'} «${info.t}» deshabilitado igual que normal`; if (!malos.has(k)) malos.set(k, `${D}: ${m.bg}`) }
          if (!st.length) base[i] = m.bg;
          if (m.c < umbral) { const k = `${v}/${t || '-'} «${info.t}» [${nom}]`; if (!malos.has(k)) malos.set(k, `${D}: ${m.c}:1 texto ${m.color} sobre ${m.bg} (op ${m.op}) .${info.cls}`) }
        }
        await p.evaluate(i => window.__bs[i].removeAttribute('data-aud'), i);
      }
    }
    await ctx.close();
  }
  console.log(`Mediciones: ${total}. Con contraste insuficiente: ${malos.size}`);
  for (const [k, v] of malos) console.log('FALLO ' + k + ' → ' + v);
  await b.close(); srv.close(); process.exit(malos.size ? 1 : 0);
})();
