/* Hotel v541: logo del hotel (Hotel Del Río) arriba e isotipo de Nexa abajo; los demás hoteles quedan igual. Modo demostración.
   Uso: node pruebas/hotel/interfaz/marca_hotel.cjs */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`); await p.waitForFunction(() => typeof ir === 'function' && S.demo && S.hotel); await p.waitForTimeout(200);
    ok(!(await p.evaluate(() => document.body.classList.contains('con-marca'))), `${D}: un hotel sin logo se ve como siempre`);
    await p.evaluate(async () => { D().hoteles.find(x => x.id === S.hotel).nombre = 'Hotel Del Río PR'; await elegirHotel(S.hotel) }); await p.waitForTimeout(300);
    const logo = movil ? '#cabLogo' : '#brandHotel';
    ok(await p.locator(logo).isVisible() && await p.evaluate(q => { const i = document.querySelector(q); return i.complete && i.naturalWidth > 0 }, logo), `${D}: Hotel Del Río PR muestra su logo arriba (${movil ? 'encabezado' : 'menú'})`);
    ok(await p.locator(movil ? '#pieIso' : '#nxFirma').isVisible() && !(await p.locator(movil ? '#cabNexa' : '#brandNexa').isVisible()), `${D}: el isotipo de Nexa pasa abajo`);
    await p.evaluate(async () => { const o = D().hoteles.find(x => x.id !== S.hotel); if (o) await elegirHotel(o.id) });
    ok(await p.evaluate(() => !document.body.classList.contains('con-marca') && document.querySelector('#cabLogo').hidden), `${D}: al cambiar a otro hotel vuelve el aspecto normal`);
    ok(await p.evaluate(async () => { const h = D().hoteles.find(x => x.id === S.hotel); h.nombre = 'HOTEL 2'; h.empNombre = 'Hotel Del Río PR'; await elegirHotel(S.hotel); return document.body.classList.contains('con-marca') }), `${D}: un hotel con otro nombre dentro de la empresa Hotel Del Río PR también muestra el logo`);
    ok(!errs.length, `${D}: sin errores de página ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'TODO OK'); process.exit(fallos ? 1 : 0);
})();
