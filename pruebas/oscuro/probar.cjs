/* v580 · Modo oscuro: pruebas en navegador real (Playwright), sin red ni producción.
   Sistegua con el Supabase falso del banco, Hotel en modo demostración, CORE y Gastos en su pantalla inicial.
   Comprueba: Automático por omisión, la hoja oscura solo se descarga en oscuro, el selector de Mi cuenta cambia el tema,
   impresión en claro, sin errores de página. Uso: node pruebas/oscuro/probar.cjs [carpeta_capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../nexa'), FAKE = fs.readFileSync(path.join(__dirname, '../egress/fake_supabase.js'), 'utf8'), CAP = process.argv[2];
if (CAP) fs.mkdirSync(CAP, { recursive: true });
const DATA = { maxPlans: 30, acts: 4, thumbs: 8, notifs: 60, arqueos: 30, descargas: 30, mensual: 30, caps: {} };
const VER = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/const APP_VER='(v\d+)'/)[1];
const T = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', png: 'image/png', json: 'application/json', svg: 'image/svg+xml' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; if (p === '/version.json') { r.writeHead(200); return r.end(JSON.stringify({ v: VER })) } const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const U = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch();
  async function ctx(mob, esquema, tema) {
    const c = await b.newContext({ ...(mob ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 } }), colorScheme: esquema, serviceWorkers: 'block' });
    if (tema) await c.addInitScript(t => { try { localStorage.setItem('nexa_tema', t) } catch (_) {} }, tema);
    const p = await c.newPage(); p.__errs = []; p.__css = []; p.on('pageerror', e => p.__errs.push(String(e).slice(0, 160)));
    p.on('request', q => { if (/oscuro-.*\.css/.test(q.url())) p.__css.push(q.url()) });
    await p.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};" }));
    await p.route('**/functions/v1/**', r => r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }));
    await p.route(/fonts\.(googleapis|gstatic)|jsdelivr|unpkg/, r => r.abort());
    return p;
  }
  const shot = async (p, n) => { if (CAP) { await p.waitForTimeout(250); await p.screenshot({ path: `${CAP}/${n}.png` }) } };
  async function sistegua(mob, esquema, tema) {
    const p = await ctx(mob, esquema, tema);
    await p.addInitScript(({ P }) => { window.__EG = P }, { P: { ...DATA, user: 'admin' } }); await p.addInitScript(FAKE);
    await p.goto(U + 'index.html'); await p.waitForFunction(() => typeof me !== 'undefined' && me && typeof go === 'function', null, { timeout: 60000 }); await p.waitForTimeout(1500);
    return p;
  }
  // 1) Automático por omisión: sigue al sistema, y en claro no se descarga la hoja oscura
  for (const [esq, esp] of [['light', 'claro'], ['dark', 'oscuro']]) {
    const p = await sistegua(true, esq);
    ok(await p.evaluate(() => document.documentElement.dataset.tema) === esp, `Sistegua · Automático con sistema ${esq} → ${esp}`);
    ok(esp === 'oscuro' ? p.__css.length === 1 : p.__css.length === 0, `Sistegua · hoja oscura descargada solo en oscuro (${p.__css.length})`);
    ok(await p.evaluate(() => nexaTema.elegido()) === 'auto', 'Sistegua · elegido por omisión = auto');
    ok(!p.__errs.length, 'Sistegua · sin errores de página ' + p.__errs.join(' | ')); await p.context().close();
  }
  // 2) Pantallas en oscuro y claro (celular y PC) + selector de Mi cuenta
  for (const mob of [true, false]) for (const tema of ['oscuro', 'claro']) {
    const d = mob ? 'cel' : 'pc', p = await sistegua(mob, 'light', tema);
    for (const v of ['apps', 'dash', 'plans', 'review', 'users', 'data']) { await p.evaluate(v => { if (v === 'apps') { if (window.nxApps) nxApps(); else location.hash = '#apps' } else { const x = document.getElementById('nxap'); if (x) x.remove(); go(v) } }, v); await p.waitForTimeout(900); await p.evaluate(() => scrollTo(0, 0)); await shot(p, `${d}-${tema}-sistegua-${v}`) }
    ok(!p.__errs.length, `Sistegua ${d} ${tema} · sin errores ` + p.__errs.join(' | ')); await p.context().close();
  }
  { const p = await sistegua(true, 'light');
    const abrio = await p.evaluate(() => { const b = document.querySelector('[onclick*="nxPerfil"]'); if (b) { b.click(); return true } if (window.nxPerfil) { nxPerfil(); return true } return false });
    await p.waitForTimeout(400); ok(abrio && await p.locator('#nxpf [data-nx-tema="oscuro"]').count() === 1, 'Sistegua · Mi cuenta muestra Apariencia');
    ok(await p.evaluate(() => document.querySelector('#nxpf [data-nx-tema="auto"]').classList.contains('selected')), 'Sistegua · Auto aparece marcado por omisión');
    await shot(p, 'cel-claro-sistegua-micuenta');
    await p.click('#nxpf [data-nx-tema="oscuro"]'); await p.waitForTimeout(600);
    ok(await p.evaluate(() => document.documentElement.dataset.tema === 'oscuro' && localStorage.getItem('nexa_tema') === 'oscuro' && !!document.getElementById('nx-oscuro')), 'Sistegua · tocar Oscuro cambia el tema al instante y lo guarda');
    ok(await p.evaluate(() => document.querySelector('#nxpf [data-nx-tema="oscuro"]').classList.contains('selected')), 'Sistegua · Oscuro queda marcado');
    await shot(p, 'cel-oscuro-sistegua-micuenta');
    await p.emulateMedia({ media: 'print' }); ok(await p.evaluate(() => getComputedStyle(document.body).backgroundColor) !== 'rgb(0, 0, 0)', 'Sistegua · al imprimir no se usa el fondo oscuro'); await p.emulateMedia({ media: 'screen' });
    await p.click('#nxpf [data-nx-tema="claro"]').catch(async () => { await p.evaluate(() => nexaTema.poner('claro')) }); await p.waitForTimeout(400);
    ok(await p.evaluate(() => document.documentElement.dataset.tema) === 'claro', 'Sistegua · volver a Claro');
    ok(!p.__errs.length, 'Sistegua · selector sin errores ' + p.__errs.join(' | ')); await p.context().close(); }
  // 3) Hotel (demostración)
  for (const mob of [true, false]) for (const tema of ['oscuro', 'claro']) {
    const d = mob ? 'cel' : 'pc', p = await ctx(mob, 'light', tema);
    await p.goto(U + 'hotel.html?demo'); await p.waitForFunction(() => typeof ir === 'function' && S.demo && S.hotel, null, { timeout: 30000 }); await p.waitForTimeout(400);
    ok(await p.evaluate(() => document.documentElement.dataset.tema) === tema, `Hotel ${d} · tema ${tema}`);
    for (const [v, t] of [['inicio'], ['reservaciones', 'calendario'], ['habitaciones'], ['caja', 'turno'], ['cuenta']]) { await p.evaluate(([v, t]) => ir(v, t), [v, t]); await p.waitForTimeout(350); await p.evaluate(() => scrollTo(0, 0)); await shot(p, `${d}-${tema}-hotel-${v}`) }
    if (tema === 'claro' && mob) { await p.locator('[data-nx-tema="oscuro"]').scrollIntoViewIfNeeded(); await p.click('[data-nx-tema="oscuro"]'); await p.waitForTimeout(500); ok(await p.evaluate(() => document.documentElement.dataset.tema) === 'oscuro', 'Hotel · Mi cuenta → Apariencia → Oscuro'); await shot(p, 'cel-oscuro-hotel-apariencia') }
    ok(!p.__errs.length, `Hotel ${d} ${tema} · sin errores ` + p.__errs.join(' | ')); await p.context().close();
  }
  // 4) CORE y Gastos: la elección se comparte (mismo dominio)
  for (const pag of ['core', 'gastos']) for (const tema of ['oscuro', 'claro']) {
    const p = await ctx(true, 'light', tema); await p.goto(U + pag + '.html'); await p.waitForTimeout(1500);
    ok(await p.evaluate(() => document.documentElement.dataset.tema) === tema, `${pag} · respeta la elección ${tema}`);
    ok(tema === 'oscuro' ? p.__css.length === 1 : p.__css.length === 0, `${pag} · hoja oscura solo en oscuro`);
    await shot(p, `cel-${tema}-${pag}`); await p.context().close();
  }
  console.log(`\n${fallos ? 'CON FALLOS: ' + fallos : 'TODO OK'}`); await b.close(); srv.close(); process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
