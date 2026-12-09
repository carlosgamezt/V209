/* Enlace de DEMOSTRACIÓN de Hotel en MODO OSCURO automático (el teléfono en oscuro → Nexa en oscuro).
   Revisa contraste AA de todo lo propio de la demo (bienvenida, paseo, botones de venta, recibo con WhatsApp) y de cada pantalla.
   Uso: node pruebas/hotel/interfaz/demo_oscuro.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'), { chromium } = require('playwright');
const R = path.resolve(__dirname, '../../..'), CAP = process.argv[2], OUT = fs.mkdtempSync('/tmp/demo-oscuro-');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const T = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml' };
const srv = http.createServer((q, r) => { if (q.url.startsWith('/functions/')) { r.writeHead(200); return r.end('{}') }
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(OUT, p);
  if (!f.startsWith(OUT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const CONTRASTE = (sel) => { const malos = [];
  const rgb = s => { const m = s.match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0] };
  const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b) };
  const mezcla = (a, b) => { const al = a[3] === undefined ? 1 : a[3]; return [0, 1, 2].map(i => a[i] * al + b[i] * (1 - al)) };
  const fondo = e => { const capas = []; for (let x = e; x; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if ((c[3] === undefined ? 1 : c[3]) > 0) { capas.push(c); if ((c[3] === undefined ? 1 : c[3]) >= 1) break } } let b = [255, 255, 255]; if (document.documentElement.dataset.tema === 'oscuro' && !capas.some(c => (c[3] ?? 1) >= 1)) b = [0, 0, 0]; for (let i = capas.length - 1; i >= 0; i--) b = mezcla(capas[i], b); return b };
  for (const raiz of document.querySelectorAll(sel)) { const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const t = n.textContent.trim(); if (!t) continue; const e = n.parentElement, cs = getComputedStyle(e); const r = e.getBoundingClientRect(); if (!r.width || cs.visibility === 'hidden' || +cs.opacity === 0 || e.closest('[disabled]')) continue;
      let op = 1; for (let x = e; x; x = x.parentElement) op *= +getComputedStyle(x).opacity;
      const bg = fondo(e), fg = mezcla([...rgb(cs.color).slice(0, 3), (rgb(cs.color)[3] ?? 1) * op], bg); const L1 = lum(fg), L2 = lum(bg), c = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05);
      const px = parseFloat(cs.fontSize), grande = px >= 24 || (px >= 18.66 && +cs.fontWeight >= 700); if (c < (grande ? 3 : 4.5)) malos.push(`${t.slice(0, 40)} (${c.toFixed(2)})`) } }
  return [...new Set(malos)] };
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  execFileSync('bash', [path.join(R, 'hotel/vista-previa/construir.sh'), OUT], { env: { ...process.env, REG_URL: `http://127.0.0.1:${port}/functions/v1/hotel-demo` } });
  const b = await chromium.launch();
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC';
    const ctx = await b.newContext({ colorScheme: 'dark', ...(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 } }), deviceScaleFactor: CAP ? 2 : 1 });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); await ctx.route(/wa\.me/, r => r.fulfill({ body: 'wa' }));
    await p.goto(`http://127.0.0.1:${port}/?c=oscuro`); await p.waitForSelector('.demo-card'); await p.waitForTimeout(500);
    ok(await p.evaluate(() => document.documentElement.dataset.tema === 'oscuro'), `${D}: con el teléfono en oscuro, la demo entra sola en oscuro`);
    let m = await p.evaluate(CONTRASTE, '.demo-card'); ok(!m.length, `${D}: bienvenida legible en oscuro` + (m.length ? ' → ' + m.join(' | ') : ''));
    if (CAP) await p.screenshot({ path: path.join(CAP, `oscuro-bienvenida-${D}.png`) });
    await p.click('.demo-completo'); await p.waitForSelector('.px-card'); const malosPaseo = new Set(); let k = 0;
    for (; k < 60; k++) { await p.waitForTimeout(300); (await p.evaluate(CONTRASTE, '.px-card')).forEach(x => malosPaseo.add(x));
      if (CAP && [12, 34].includes(k)) await p.screenshot({ path: path.join(CAP, `oscuro-paseo-${D}-${k + 1}.png`) });
      if ((await p.innerText('.px-sig')) === 'Terminar') break; await p.click('.px-sig') }
    ok(!malosPaseo.size, `${D}: las ${k + 1} tarjetas del paseo legibles en oscuro` + (malosPaseo.size ? ' → ' + [...malosPaseo].join(' | ') : ''));
    if (CAP) await p.screenshot({ path: path.join(CAP, `oscuro-paseo-${D}-final.png`) });
    await p.click('.px-sig');
    m = await p.evaluate(CONTRASTE, '#aviso'); ok(!m.length, `${D}: franja con «Quiero mi mes gratis» legible` + (m.length ? ' → ' + m.join(' | ') : ''));
    const malosPant = {};
    for (const v of ['inicio', 'reservaciones', 'estadias', 'habitaciones', 'caja', 'gestion', 'cierre', 'reportes', 'cuenta']) { await p.evaluate(v => ir(v), v); await p.waitForTimeout(200); const x = await p.evaluate(CONTRASTE, '#main'); if (x.length) malosPant[v] = x.slice(0, 4) }
    ok(!Object.keys(malosPant).length, `${D}: las 9 pantallas legibles en oscuro` + (Object.keys(malosPant).length ? ' → ' + JSON.stringify(malosPant) : ''));
    await p.evaluate(() => ir('caja')); await p.click('[data-tab="caja:movimientos"]'); await p.waitForTimeout(150); await p.click('[data-mov] >> nth=0'); await p.waitForSelector('#recibo');
    m = await p.evaluate(CONTRASTE, '#dlg'); ok(!m.length, `${D}: recibo con botón WhatsApp legible` + (m.length ? ' → ' + m.join(' | ') : ''));
    if (CAP) await p.screenshot({ path: path.join(CAP, `oscuro-recibo-${D}.png`) });
    await p.evaluate(() => dlg.close()); await p.evaluate(() => ir('inicio')); await p.click('[data-paso="in"] >> nth=0'); await p.waitForSelector('#fIn'); await p.waitForTimeout(200);
    m = await p.evaluate(CONTRASTE, '#dlg'); ok(!m.length, `${D}: check-in legible` + (m.length ? ' → ' + m.slice(0, 5).join(' | ') : ''));
    ok(!errs.length, `${D}: sin errores de JavaScript` + (errs.length ? ' → ' + errs[0] : ''));
    await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `OSCURO: ${fallos} fallos` : 'OSCURO OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
