/* Hotel v659 · No show de varias llegadas a la vez en Cierre del día (Seleccionar todas). Demo y real simulado. Uso: node noshow_varios.cjs [capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) for (const modo of ['demo', 'real']) {
    const real = modo !== 'demo', D = (movil ? 'celular' : 'PC') + ' ' + modo;
    const ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    if (real) { await p.addInitScript(() => { window.__MOCK = {} }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.goto(`http://127.0.0.1:${port}/hotel.html`) }
    else await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(400);
    if (real) { await p.evaluate(async () => { const db = window.__db, b = db.reservas[0]; db.habitaciones.slice(1, 4).forEach((h, i) => { db.reservas.push({ ...b, id: 900 + i, codigo: 'R-0090' + i, habitacion_id: h.id, estado: 'confirmada', primera_noche: sumar(HOY, -2 - i), ultima_noche: sumar(HOY, -1 - i) }) }); await recargar() }); await p.waitForTimeout(400) }
    // 3 llegadas atrasadas (confirmadas) sin presentarse
    const ids = await p.evaluate(real => { const rs = resH().filter(r => ['confirmada', 'tentativa'].includes(r.estado)); const usa = rs.slice(0, 3); usa.forEach((r, i) => { r.pn = sumar(HOY, -2 - i); r.estado = 'confirmada'; if (real) { const x = window.__db.reservas.find(y => y.id === r.id); if (x) { x.primera_noche = r.pn; x.estado = 'confirmada' } } }); S.cierreK = null; ir('cierre'); return usa.map(r => r.id) }, real);
    await p.waitForTimeout(250);
    const n = await p.evaluate(() => resH().filter(r => ['confirmada', 'tentativa'].includes(r.estado) && r.pn <= HOY).length);
    ok(ids.length >= 2 && n >= 2, `${D}: hay ${n} llegadas sin presentarse`);
    ok(await p.locator('.ns-sel').count() === n && await p.locator('#nsTodas').count() === 1, `${D}: casilla por llegada + «Seleccionar todas»`);
    ok(await p.locator('#nsBtn').isDisabled(), `${D}: botón apagado sin selección`);
    await p.check('#nsTodas'); await p.waitForTimeout(50);
    ok(await p.locator('.ns-sel:checked').count() === n && new RegExp(`No show a ${n} seleccionadas`).test(await p.innerText('#nsBtn')), `${D}: «Seleccionar todas» marca las ${n}`);
    await p.locator('.ns-sel').first().uncheck(); await p.waitForTimeout(50);
    ok(!(await p.isChecked('#nsTodas')) && new RegExp(`No show a ${n - 1} seleccionada`).test(await p.innerText('#nsBtn')), `${D}: quitar una desmarca «todas» y cuenta ${n - 1}`);
    await p.check('#nsTodas'); await p.click('#nsBtn'); await p.waitForSelector('#fNsVar');
    ok(new RegExp(`Marcar ${n} como No show`).test(await p.innerText('#dlg')), `${D}: la hoja confirma ${n}`);
    if (movil) await p.screenshot({ path: '/tmp/flu/ns-hoja-' + modo + '.png' });
    await p.click('#fNsVar [type=submit]'); await p.waitForTimeout(real ? 600 : 200);
    const st = await p.evaluate(ids => ids.map(id => (D().reservas.find(r => r.id === id) || { estado: 'fuera de la lista activa' }).estado), ids);
    ok(st.every(e => e === 'no_show' || (real && e === 'fuera de la lista activa')), `${D}: quedan No show (${st.join(',')})`);
    if (real) ok(await p.evaluate(ids => ids.every(id => window.__db.reservas.find(r => r.id === id).estado === 'no_show' && /no show/.test(window.__db.reservas.find(r => r.id === id).motivo)), ids), `${D}: guardado en hot.reservas con motivo`);
    ok(await p.locator('.ns-sel').count() === 0 && /Llegadas sin presentarse\s*No hay/.test(await p.innerText('#main')), `${D}: ya no hay llegadas pendientes`);
    ok(!errs.length, `${D}: sin errores ${errs.join(' | ')}`); await ctx.close()
  }
  await b.close(); srv.close(); console.log(fallos ? `FALLOS: ${fallos}` : 'NO SHOW VARIOS OK'); process.exit(fallos ? 1 : 0)
})();
