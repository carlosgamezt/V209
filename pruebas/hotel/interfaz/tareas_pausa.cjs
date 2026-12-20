/* v657: con «Limpieza» encendida la sección vuelve como «Limpieza» (Empezar → Lista); apagada sigue en pausa como en v574.
   Hotel v574: «Mis tareas» en pausa. No aparece en el menú de PC, la barra del celular ni «Más», para ningún rol; Limpieza entra a Habitaciones → Limpieza y puede marcar habitaciones listas. TAREAS_ON=true la devuelve. Servidor simulado (mock_sb.js). */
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
    const textos = () => p.evaluate(() => { const r = { nav: document.querySelector('#nav').innerText, barra: document.querySelector('#mobile').innerText }; ACT.mas(); r.mas = document.querySelector('#dlg').innerText; dlg.close(); return r });
    for (const rol of ['administrador', 'gerente', 'recepcion', 'cajero', 'auditor', 'limpieza', 'lector']) {
      await p.evaluate(r => { S.rol = r; ir('inicio') }, rol); await p.waitForTimeout(150); const t = await textos();
      ok(!/Mis tareas/.test(t.nav + t.barra + t.mas), `${D}: rol ${rol} no ve «Mis tareas» (menú, barra y Más)`);
    }
    // v657 · Limpieza encendida: la sección «Limpieza» aparece para quien limpia y funciona Empezar → Lista
    await p.evaluate(() => { D().config.limpieza = true; S.rol = 'limpieza'; S.tab = {}; ir('tareas') }); await p.waitForTimeout(200);
    ok(await p.evaluate(() => S.vista === 'tareas' && /Limpieza/.test(document.querySelector('#main h1').innerText)), `${D}: con limpieza encendida, la sección «Limpieza» abre la lista de tareas`);
    { const hid = await p.evaluate(() => { const h = habsH()[0]; h.estado = 'limpieza'; h.enProceso = false; ir('tareas'); return h.id }); await p.waitForTimeout(150);
      await p.click(`#main [data-empezar="${hid}"]`); await p.waitForTimeout(150); await p.click(`#main [data-lista="${hid}"]`); await p.waitForTimeout(400);
      ok(await p.evaluate(id => habDe(id).estado === 'disponible', hid), `${D}: Empezar → Lista deja la habitación disponible`) }
    await p.evaluate(() => { S.rol = 'lector'; ir('inicio') }); await p.waitForTimeout(150); { const t = await textos(); ok(!/Limpieza/.test(t.nav + t.barra + t.mas), `${D}: el lector no ve la sección Limpieza`) }
    // con limpieza apagada sigue la pausa de v574
    await p.evaluate(() => { D().config.limpieza = false; S.rol = 'limpieza'; S.tab = {}; ir('tareas') }); await p.waitForTimeout(200);
    ok(await p.evaluate(() => S.vista === 'habitaciones' && S.tab.habitaciones === 'limpieza'), `${D}: Limpieza que entraba a «Mis tareas» llega a Habitaciones → Limpieza`);
    ok(/Habitaciones/.test(await p.innerText('#mobile, #nav')), `${D}: Limpieza conserva Habitaciones`);
    const hayLista = await p.evaluate(() => { D().config.limpieza = true; const h = habsH()[0]; h.estado = 'limpieza'; ir('habitaciones', 'limpieza'); return h.id }); await p.waitForTimeout(200);
    await p.click(`#main [data-lista="${hayLista}"]`); await p.waitForTimeout(400);
    ok(await p.evaluate(id => habDe(id).estado === 'disponible', hayLista), `${D}: Limpieza marca una habitación lista desde Habitaciones (sin «Mis tareas»)`);
    await p.evaluate(() => { D().config.limpieza = false; S.rol = 'administrador'; ir('tareas') }); await p.waitForTimeout(150); ok(await p.evaluate(() => S.vista === 'inicio'), `${D}: otros roles que abran «tareas» van a Inicio`);
    ok(await p.evaluate(() => typeof vTareas === 'function' && SECC.some(s => s[0] === 'tareas')), `${D}: la vista sigue en el código (reactivable)`);
    ok(errs.length === 0, `${D}: sin errores de JavaScript ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'TODO OK'); process.exit(fallos ? 1 : 0);
})();
