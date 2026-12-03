/* Hotel v526: «Mi cuenta» funciona dentro de Hotel (las cuentas solo de CORE no tienen la NEXA de Planes de Acción): datos, verificación, sesiones y cambio de contraseña. Servidor simulado (mock_sb.js). */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.addInitScript(m => { window.__MOCK = m }, {}); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.goto(`http://127.0.0.1:${port}/hotel.html`); await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.me && S.me.empresas && S.hotel); await p.waitForTimeout(500);
    await p.evaluate(() => ir('gestion')); await p.waitForTimeout(400); ok(await p.locator('[data-act=nuevoHotel]').count() === 0, `${D}: el administrador del hotel no ve «＋ Hotel» (solo el creador)`); ok(await p.locator('[data-act=nuevoModulo]').count() === 1, `${D}: el administrador del hotel sí ve «＋ Módulo» en su hotel (H10)`);
    await p.evaluate(() => { S.me.plataforma = true; ir('gestion') }); await p.waitForTimeout(400); ok(await p.locator('[data-act=nuevoHotel]').count() === 1, `${D}: el creador sí ve «＋ Hotel»`); await p.evaluate(() => { S.me.plataforma = false });
    { const hay = await p.evaluate(() => { const g = D().huespedes.splice(0); window.__g = g; dlg.close(); nuevaRes(); return true }); await p.waitForTimeout(200); ok(hay && await p.locator('#dlg [name=hun]').isVisible(), `${D}: sin huéspedes registrados, «Nueva reservación» muestra el campo del nombre del huésped nuevo`); await p.evaluate(() => { dlg.close(); D().huespedes.push(...window.__g); nuevaRes() }); await p.waitForTimeout(200); ok(!(await p.locator('#dlg [name=hun]').isVisible()), `${D}: con huéspedes, el campo aparece solo al elegir «Huésped nuevo»`); await p.evaluate(() => dlg.close()) }
    await p.evaluate(() => ir('cuenta')); await p.waitForSelector('[data-act=micta]');
    ok(await p.locator('[data-act=micta]').count() === 4 && await p.locator('[data-act=nexa]').count() === 0, `${D}: Mi cuenta tiene sus 4 opciones y ninguna saca de Hotel`);
    await p.locator('[data-act=micta][data-k="0"]').click(); await p.waitForSelector('#dlg[open]');
    ok(/Usuario para entrar/.test(await p.innerText('#dlg')) && /persona@ejemplo\.test/.test(await p.innerText('#dlg')), `${D}: Datos personales muestra el usuario dentro de Hotel`); await p.click('#dlg [data-act=cerrar]');
    await p.locator('[data-act=micta][data-k="1"]').click(); await p.waitForSelector('#dlg[open]'); ok(/dos pasos/.test(await p.innerText('#dlg')), `${D}: Verificación en dos pasos explica el estado`); await p.click('#dlg [data-act=cerrar]');
    await p.locator('[data-act=micta][data-k="3"]').click(); await p.waitForSelector('#pw0');
    await p.fill('#pw0', 'Actual2026'); await p.fill('#pw1', 'corta'); await p.fill('#pw2', 'corta'); await p.click('#pwok'); ok(/Mínimo 8/.test(await p.innerText('#pwe')) && !(await p.evaluate(() => window.__fn)), `${D}: contraseña corta no se envía`);
    await p.fill('#pw1', 'NuevaClave26'); await p.fill('#pw2', 'NuevaClave26'); await p.click('#pwok'); await p.waitForFunction(() => !document.querySelector('#dlg').open, null, { timeout: 5000 }).catch(() => {});
    const fn = await p.evaluate(() => window.__fn), lg = await p.evaluate(() => sessionStorage.getItem('__login'));
    ok(fn && fn[0] === 'core-accesos' && fn[1].accion === 'clave' && fn[1].clave === 'NuevaClave26' && lg === 'persona@ejemplo.test|NuevaClave26', `${D}: verifica la actual, guarda la nueva y vuelve a entrar con ella sin salir de Hotel`);
    ok(/hotel\.html/.test(p.url()), `${D}: sigue en Hotel`);
    await p.locator('[data-act=micta][data-k="2"]').click(); await p.waitForSelector('#ctaTodas'); await p.click('#ctaTodas'); await p.waitForTimeout(500);
    ok(!/hotel\.html/.test(p.url()) && await p.evaluate(() => sessionStorage.getItem('__salio')) === 'global', `${D}: «Cerrar en todos mis dispositivos» cierra la sesión`);
    { const c4 = await b.newContext(), w = await c4.newPage(); await w.addInitScript(() => { window.__MOCK = {} }); await w.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK.replace('signOut:async(o)=>{', 'signOut:async(o)=>{await new Promise(()=>{});') })); await w.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await w.route(/fonts\.|jsdelivr/, r => r.abort());
      await w.goto(`http://127.0.0.1:${port}/hotel.html`); await w.waitForFunction(() => typeof salir === 'function' && typeof S !== 'undefined' && S.me); await w.evaluate(() => localStorage.setItem('sb-prueba-auth-token', '{}')); await w.locator('#cuenta [data-act=salir], [data-act=salir]').first().click({ force: true }); await w.waitForURL(u => !/hotel\.html/.test(String(u)), { timeout: 6000 }).catch(() => {});
      ok(!/hotel\.html/.test(w.url()) && await w.evaluate(() => localStorage.getItem('sb-prueba-auth-token')) === null, `${D}: «Salir» sale aunque el servidor no responda y borra la sesión guardada`); await c4.close() }
    ok(errs.length === 0, `${D}: sin errores de JavaScript` + (errs[0] ? ' ' + errs[0] : '')); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? 'MI CUENTA FALLO ' + fallos : 'MI CUENTA OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('ERROR ' + e.stack); process.exit(1) });
