/* NEXA v613 · selector del creador en NEXA Hotel (teléfono y PC, claro) con el servidor simulado de Hotel (mock_sb.js, opción creador2). La autorización real se prueba en test_creador_empresas.sh. */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MOCK = fs.readFileSync(path.join(__dirname, '../../hotel/interfaz/mock_sb.js'), 'utf8'), CAP = process.argv[2];
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.css') ? 'text/css' : p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch(), U = `http://127.0.0.1:${port}`;
  for (const movil of [true, false]) {
    const D = movil ? 'teléfono' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAP ? 2 : 1 } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: CAP ? 2 : 1 }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.addInitScript(m => { window.__MOCK = m; localStorage.setItem('nexa_tema', 'claro') }, { creador2: true }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.goto(U + '/hotel.html', { referer: U + '/' }); await p.waitForSelector('.nxe .i', { timeout: 15000 });
    const t = await p.locator('.nxe').innerText();
    ok(/God's Blessing/.test(t) && /Empresa Real/.test(t) && /Como creador/.test(t) && /Tu acceso/.test(t), `${D}: Hotel muestra las 2 empresas con hotel`);
    if (CAP) await p.screenshot({ path: CAP + `/h-${movil ? 'cel' : 'pc'}-elegir-hotel.png` });
    await p.locator('.nxe button.i', { hasText: "God's Blessing" }).click();
    await p.waitForFunction(() => typeof S !== 'undefined' && S.hotel, null, { timeout: 15000 }); await p.waitForTimeout(600);
    ok(await p.evaluate(() => S.real.emps.length === 1 && S.real.emps[0].id === 'E2' && __log.includes('rpc creador_entrar E2')), `${D}: entra como creador y Hotel queda solo con los hoteles de esa empresa`);
    ok(await p.locator('.nxe h2:has-text("Usuarios de inicio")').count() === 1 && /blessing\.recepcion1|gods\.recepcion1/.test(await p.locator('.nxe').innerText()), `${D}: ofrece usuarios de inicio de Hotel (recepción ×2, caja, limpieza ×2)`);
    await p.click('.nxe [data-nxe=x]'); await p.waitForTimeout(300);
    ok(await p.locator('.nxe-chip', { hasText: "God's Blessing" }).count() === 1, `${D}: arriba el botón con la empresa para cambiar`);
    if (CAP) await p.screenshot({ path: CAP + `/h-${movil ? 'cel' : 'pc'}-dentro.png` });
    ok(errs.length === 0, `${D}: sin errores de JavaScript ${errs.join(' | ')}`);
    await ctx.close();
  }
  // persona normal: sin creador2 → entra directo, sin selector
  const p = await b.newPage(); await p.addInitScript(m => { window.__MOCK = m }, {}); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await p.goto(U + '/hotel.html', { referer: U + '/' }); await p.waitForFunction(() => typeof S !== 'undefined' && S.hotel, null, { timeout: 15000 }); await p.waitForTimeout(400);
  ok(await p.locator('.nxe, .nxe-chip').count() === 0 && !(await p.evaluate(() => __log.some(x => /creador_/.test(x)))), 'administradora normal de hotel: entra directo, sin selector ni consultas nuevas');
  await b.close(); srv.close(); console.log(fallos ? 'CON FALLOS' : 'TODO OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('FALLO ' + e.message); process.exit(1) });
