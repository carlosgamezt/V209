/* Modo oscuro · auditoría de contraste de TODO el texto visible (no solo botones), en celular y PC.
   Sistegua (Supabase falso del banco: admin y sucursal), Hotel (demostración, vistas y diálogos), Gastos (cliente falso con movimientos), CORE (pantalla inicial).
   Regla WCAG AA: 4.5:1 texto normal, 3:1 texto grande (≥24 px o ≥18.7 px en negrita). Uso: node pruebas/oscuro/contraste.cjs [claro|oscuro] [--detalle] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../nexa'), FAKE = fs.readFileSync(path.join(__dirname, '../egress/fake_supabase.js'), 'utf8');
const TEMA = process.argv[2] === 'claro' ? 'claro' : 'oscuro', DET = process.argv.includes('--detalle');
const DATA = { maxPlans: 30, acts: 4, thumbs: 8, notifs: 60, arqueos: 30, descargas: 30, mensual: 30, caps: {} };
const VER = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/const APP_VER='(v\d+)'/)[1];
const T = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', png: 'image/png', json: 'application/json', svg: 'image/svg+xml' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; if (p === '/version.json') { r.writeHead(200); return r.end(JSON.stringify({ v: VER })) } const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const GFALSO = fs.readFileSync(path.join(__dirname, '../gastos/interfaz_gastos.cjs'), 'utf8').match(/const FALSO = `([\s\S]*?)`;/)[1];
const SEMILLA = { n: 4, t: 0, filas: [
  { id: 1, borrado: false, fecha: '2026-12-07', concepto: 'Pago', monto: 2000, division: 'pago', categoria: 'abono', actualizado_en: '2026-12-07T10:00:00Z' },
  { id: 2, borrado: false, fecha: '2026-12-05', concepto: 'Maxi', monto: 2656.7, division: 'mitad', categoria: 'super', actualizado_en: '2026-12-05T10:00:00Z' },
  { id: 3, borrado: false, fecha: '2026-11-29', concepto: 'Guatemala bus', monto: 1020, division: 'mitad', categoria: 'otro', actualizado_en: '2026-11-29T10:00:00Z' },
  { id: 4, borrado: false, fecha: '2026-11-20', concepto: 'Cena', monto: 300, division: 'ella', categoria: 'otro', actualizado_en: '2026-11-20T10:00:00Z' }] };
function medir() {
  const P = s => { const m = String(s).match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0] };
  const L = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b };
  const mez = (t, a, b) => t.map((v, i) => v * a + b[i] * (1 - a));
  const out = [], vistos = new Set(), raiz = document.querySelector('dialog[open]') || document.body;
  const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const txt = n.nodeValue.trim(); if (txt.length < 2 || !/[\p{L}\d]/u.test(txt)) continue;
    const el = n.parentElement; if (!el || vistos.has(el) || el.closest('svg,script,style,noscript,option,[aria-hidden=true],.nx-claro')) continue; vistos.add(el);
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight * 3) continue;
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none') continue;
    if (el.closest('[disabled],:disabled,.rp-chica')) continue;  // inactivos a propósito (WCAG los exime): deshabilitados, habitación donde no caben
    let op = 1, capas = [], img = false;
    for (let e = el; e; e = e.parentElement) { const z = getComputedStyle(e); op *= Number(z.opacity); if (z.backgroundImage !== 'none' && !/^url\(/.test(z.backgroundImage) && e !== document.body && e !== document.documentElement) { img = true; break } const c = P(z.backgroundColor), a = c.length > 3 ? c[3] : 1; if (a > 0) capas.push([c.slice(0, 3), a]); if (a >= 1) break }
    if (img || op < .05) continue;
    let fondo = document.documentElement.dataset.tema === 'oscuro' ? [0, 0, 0] : [255, 255, 255]; for (const [c, a] of capas.reverse()) fondo = mez(c, a, fondo);
    const fill = s.webkitTextFillColor && !/currentcolor/i.test(s.webkitTextFillColor) ? s.webkitTextFillColor : s.color;
    const tc = P(fill), ta = (tc.length > 3 ? tc[3] : 1) * op; const texto = mez(tc.slice(0, 3), ta, fondo);
    const l1 = L(texto), l2 = L(fondo), c = (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
    const fs = parseFloat(s.fontSize), grande = fs >= 24 || (fs >= 18.66 && Number(s.fontWeight) >= 700), min = grande ? 3 : 4.5;
    if (c < min) { const cls = (typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(Boolean).slice(0, 2).join('.'); const ruta = []; for (let e = el; e && e !== document.body && ruta.length < 5; e = e.parentElement) ruta.push(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).join('.') : '')); out.push({ ruta: ruta.join(' < '), k: el.tagName.toLowerCase() + (cls ? '.' + cls : ''), t: txt.slice(0, 40), c: +c.toFixed(2), color: 'rgb(' + texto.map(Math.round) + ')', fondo: 'rgb(' + fondo.map(Math.round) + ')', fs }) }
  }
  return out;
}
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const U = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch();
  const malos = new Map(); let pantallas = 0;
  async function ctx(mob) {
    const c = await b.newContext({ ...(mob ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }), serviceWorkers: 'block' });
    await c.addInitScript(t => { try { localStorage.setItem('nexa_tema', t) } catch (_) {} }, TEMA);
    const p = await c.newPage(); p.__errs = []; p.on('pageerror', e => p.__errs.push(String(e).slice(0, 160)));
    await p.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};" }));
    await p.route('**/functions/v1/**', r => r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }));
    await p.route(/fonts\.(googleapis|gstatic)|jsdelivr|unpkg/, r => r.abort()); return p;
  }
  async function revisar(p, app, d, nombre) {
    await p.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' }).catch(() => {}); await p.waitForTimeout(350); pantallas++;  // mide el estado final, no colores a medio cambio
    for (const m of await p.evaluate(medir)) { const k = `${app} · ${m.k} «${m.t}»`; if (!malos.has(k)) malos.set(k, `${d} ${nombre}: ${m.c}:1 (${m.color} sobre ${m.fondo}, ${m.fs}px)` + (DET ? `\n      ${m.ruta}` : '')) }
  }
  for (const mob of [true, false]) {
    const d = mob ? 'celular' : 'PC';
    // Sistegua
    for (const rol of ['admin', 'sucursal']) {
      const p = await ctx(mob); let uid = 'admin';
      if (rol !== 'admin') { await p.addInitScript(({ P }) => { window.__EG = P }, { P: { ...DATA, user: 'admin' } }); }
      await p.addInitScript(({ P }) => { window.__EG = window.__EG || P }, { P: { ...DATA, user: 'admin' } }); await p.addInitScript(FAKE);
      await p.goto(U + 'index.html'); await p.waitForFunction(() => typeof me !== 'undefined' && me && typeof go === 'function', null, { timeout: 60000 }); await p.waitForTimeout(1200);
      if (rol !== 'admin') { const id = await p.evaluate(() => (__EG.api.db.__users.find(u => u.role === 'sucursal') || {}).id); await p.context().close(); const q = await ctx(mob); await q.addInitScript(({ P }) => { window.__EG = P }, { P: { ...DATA, user: id } }); await q.addInitScript(FAKE); await q.goto(U + 'index.html'); await q.waitForFunction(() => typeof me !== 'undefined' && me && typeof go === 'function', null, { timeout: 60000 }); await q.waitForTimeout(1200); for (const v of ['dash', 'plans']) { await q.evaluate(v => go(v), v); await revisar(q, 'Sistegua', d, 'sucursal/' + v) } await q.evaluate(() => go('plans')); await q.waitForTimeout(800); if (await q.locator('.pc').count()) { await q.locator('.pc').first().click(); await revisar(q, 'Sistegua', d, 'sucursal/detalle') } await q.context().close(); continue }
      await p.evaluate(() => { const x = document.getElementById('nxap'); if (x) x.remove() });
      for (const v of ['dash', 'plans', 'nuevo', 'review', 'hist', 'suc', 'users', 'data', 'roles', 'arqueos', 'sup']) { const okv = await p.evaluate(v => { try { go(v); return true } catch (e) { return false } }, v); if (okv) await revisar(p, 'Sistegua', d, v) }
      await p.evaluate(() => go('plans')); await p.waitForTimeout(800); if (await p.locator('.pc').count()) { await p.locator('.pc').first().click(); await revisar(p, 'Sistegua', d, 'detalle') }
      if (await p.evaluate(() => typeof nxPerfil === 'function')) { await p.evaluate(() => nxPerfil()); await revisar(p, 'Sistegua', d, 'Mi cuenta'); await p.evaluate(() => { const x = document.getElementById('nxpf'); if (x) x.remove() }) }
      if (await p.evaluate(() => typeof nxApps === 'function')) { await p.evaluate(() => nxApps()); await revisar(p, 'Sistegua', d, 'Apps') }
      if (p.__errs.length) console.log('AVISO errores Sistegua', p.__errs.slice(0, 3)); await p.context().close();
    }
    // Hotel
    { const p = await ctx(mob); await p.goto(U + 'hotel.html?demo'); await p.waitForFunction(() => typeof ir === 'function' && S.demo && S.hotel, null, { timeout: 30000 }); await p.waitForTimeout(400);
      for (const [v, t] of [['inicio'], ['reservaciones', 'calendario'], ['reservaciones', 'lista'], ['estadias', 'encasa'], ['estadias', 'movimientos'], ['estadias', 'huespedes'], ['habitaciones'], ['caja', 'turno'], ['caja', 'movimientos'], ['caja', 'cierres'], ['caja', 'fel'], ['gestion', 'hoteles'], ['gestion', 'habitaciones'], ['gestion', 'tarifas'], ['gestion', 'usuarios'], ['gestion', 'permisos'], ['gestion', 'config'], ['reportes'], ['cuenta']]) { await p.evaluate(() => { const x = document.querySelector('dialog[open]'); if (x) x.close() }); await p.evaluate(([v, t]) => ir(v, t), [v, t]); await revisar(p, 'Hotel', d, v + (t ? '/' + t : '')) }
      for (const dl of ['nuevaRes()', 'fichaRes(resH()[0].id)', 'checkin(resH().find(r=>["confirmada","tentativa"].includes(r.estado)).id)', 'checkout(resH().find(r=>r.estado==="en_casa").id)', 'cobrar(resH().find(r=>r.estado==="en_casa").id)', 'consumo(resH().find(r=>r.estado==="en_casa").id)', 'hoteles()', 'mas()', 'abrirCaja()']) { const ab = await p.evaluate(x => { try { const o = document.querySelector('dialog[open]'); if (o) o.close(); ir('inicio'); eval(x); return !!document.querySelector('dialog[open]') } catch (e) { return false } }, dl); if (ab) await revisar(p, 'Hotel', d, 'diálogo ' + dl.split('(')[0]) }
      if (p.__errs.length) console.log('AVISO errores Hotel', p.__errs.slice(0, 3)); await p.context().close(); }
    // Gastos
    { const p = await ctx(mob); await p.route(/supabase\.js/, r => r.fulfill({ contentType: 'text/javascript', body: GFALSO })); await p.addInitScript(s => { if (!localStorage.getItem('__srv')) localStorage.setItem('__srv', s) }, JSON.stringify(SEMILLA));
      await p.goto(U + 'gastos.html'); await p.waitForTimeout(900); await revisar(p, 'Gastos', d, 'inicio');
      for (const nom of ['Movimientos', 'Resumen']) { const bt = p.locator('nav button, nav a, .tab, button').filter({ hasText: nom }).first(); if (await bt.count()) { await bt.click().catch(() => {}); await revisar(p, 'Gastos', d, nom) } }
      const mas = p.locator('button').filter({ hasText: /Gasto|＋|\+/ }).first(); if (await mas.count()) { await mas.click().catch(() => {}); await revisar(p, 'Gastos', d, 'nuevo gasto') }
      if (p.__errs.length) console.log('AVISO errores Gastos', p.__errs.slice(0, 3)); await p.context().close(); }
    // CORE
    { const p = await ctx(mob); await p.goto(U + 'core.html'); await p.waitForTimeout(1200); await revisar(p, 'CORE', d, 'inicio'); await p.context().close(); }
  }
  console.log(`Tema ${TEMA}: ${pantallas} pantallas revisadas. Textos con contraste insuficiente: ${malos.size}`);
  for (const [k, v] of malos) console.log('FALLO ' + k + ' → ' + v);
  await b.close(); srv.close(); process.exit(malos.size ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2) });
