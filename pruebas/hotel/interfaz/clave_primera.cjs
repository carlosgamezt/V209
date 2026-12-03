/* Hotel (C19): con contraseña temporal pide crear una nueva antes de mostrar nada; valida, la guarda con core-accesos y recarga. «Salir» cierra la sesión. Servidor simulado (mock_sb.js), celular y PC. */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch(), CAP = process.env.CAPTURAS;
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAP ? 2 : 1 } : { viewport: { width: 1280, height: 900 } }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.addInitScript(m => { window.__MOCK = m }, { debeCambiar: true }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.goto(`http://127.0.0.1:${port}/hotel.html`); await p.waitForSelector('#pw1');
    ok(/Crea tu contraseña/.test(await p.innerText('.hot-gate')) && !(await p.locator('.shell').isVisible()), `${D}: con contraseña temporal pide crear una nueva y no muestra el hotel`);
    if (movil && CAP) await p.screenshot({ path: CAP + '/crear_contrasena.png' });
    await p.fill('#pw1', 'corta'); await p.fill('#pw2', 'corta'); await p.click('#pwok'); ok(/Mínimo 8/.test(await p.innerText('#pwe')) && !(await p.evaluate(() => window.__fn)), `${D}: menos de 8 caracteres no se envía`);
    await p.fill('#pw1', 'HotelRio2026'); await p.fill('#pw2', 'HotelRio2027'); await p.click('#pwok'); ok(/no coinciden/.test(await p.innerText('#pwe')), `${D}: si no coinciden lo avisa`);
    await p.fill('#pw1', 'rechazada1'); await p.fill('#pw2', 'rechazada1'); await p.click('#pwok'); await p.waitForFunction(() => /menos obvia/.test(document.querySelector('#pwe').textContent)); ok(true, `${D}: muestra el motivo si el servidor la rechaza`);
    await p.fill('#pw1', 'HotelRio2026'); await p.fill('#pw2', 'HotelRio2026'); const [nav] = await Promise.all([p.waitForNavigation({ timeout: 10000 }).catch(() => null), p.click('#pwok')]);
    ok(!!nav, `${D}: al guardar la contraseña recarga para entrar`);
    await p.waitForTimeout(300); ok(await p.evaluate(() => sessionStorage.getItem('__login')) === 'persona@ejemplo.test|HotelRio2026', `${D}: tras cambiarla vuelve a entrar con la nueva (Supabase cierra las sesiones al cambiar la contraseña)`); await p.context().close();
    const c2 = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }), q = await c2.newPage(); q.on('pageerror', e => errs.push(String(e)));
    await q.addInitScript(m => { window.__MOCK = m }, {}); await q.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await q.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await q.route(/fonts\.|jsdelivr/, r => r.abort());
    await q.goto(`http://127.0.0.1:${port}/hotel.html`); await q.waitForTimeout(800);
    ok(await q.locator('#pw1').count() === 0, `${D}: sin contraseña temporal entra normal al hotel`);
    const c3 = await b.newContext({ viewport: { width: 390, height: 844 } }), w = await c3.newPage(); w.on('pageerror', e => errs.push(String(e)));
    await w.addInitScript(m => { window.__MOCK = m }, { sesionMuerta: true }); await w.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await w.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await w.route(/fonts\.|jsdelivr/, r => r.abort());
    await w.goto(`http://127.0.0.1:${port}/hotel.html`); await w.waitForSelector('.hot-gate');
    ok(/Entra de nuevo/.test(await w.innerText('.hot-gate')) && await w.locator('.hot-gate a[href="./"]').count() === 1 && await w.evaluate(() => window.__refresco === 1 && window.__salio === true), `${D}: si la sesión ya no está viva, la renueva una vez y si no, pide entrar de nuevo (sin código técnico)`); await c3.close();
    if (movil) { await q.evaluate(() => mas()); await q.waitForTimeout(300); ok(await q.locator('[data-act=salir]:visible').count() >= 1, 'celular: «Más» tiene Salir') }
    if (!movil) { await q.click('#cuenta [data-act=salir]'); await q.waitForTimeout(400); ok(await q.evaluate(() => window.__salio === true) || /index|\/$/.test(q.url()), 'PC: «Salir» cierra la sesión') }
    ok(errs.length === 0, `${D}: sin errores de JavaScript` + (errs[0] ? ' ' + errs[0] : '')); await c2.close();
  }
  await b.close(); srv.close(); console.log(fallos ? 'CLAVE PRIMERA FALLO ' + fallos : 'CLAVE PRIMERA OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('ERROR ' + e.stack); process.exit(1) });
