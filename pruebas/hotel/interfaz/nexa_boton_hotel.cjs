/* NEXA v520–v521: botón «🏨 Hotel» en la cabecera de NEXA (Planes de Acción), visible SOLO si CORE (api.mi_contexto) indica que alguna empresa de la persona tiene el módulo «hotel».
   Navegador real (Playwright) con el Supabase falso del banco de NEXA; PC y celular. Uso: node pruebas/hotel/interfaz/nexa_boton_hotel.cjs */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), FAKE = fs.readFileSync(path.join(__dirname, '../../egress/fake_supabase.js'), 'utf8');
const DATA = { maxPlans: 6, acts: 2, thumbs: 2, notifs: 10, arqueos: 5, descargas: 5, mensual: 5, caps: {} };
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; if (p === '/version.json') { r.writeHead(200); return r.end('{"v":"v566"}') } const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const CTX = () => { const orig = window.supabase.createClient; window.supabase.createClient = (...a) => { const c = orig(...a); window.__RPC = 0; c.schema = () => ({ rpc: async (fn, args) => { window.__LLAM = (window.__LLAM || []).concat(fn); if (fn === 'mis_invitaciones') return window.__INVMODO === 'una' && !window.__ACEPTADA ? { data: [{ id: 'I1', empresa: 'Hotel de prueba', roles: ['Administrador de NEXA Hotel'], expira_en: '2026-12-09' }], error: null } : window.__INVMODO === 'error' ? { data: null, error: { code: 'PGRST202', message: 'no existe' } } : { data: [], error: null }; if (fn === 'invitacion_por_enlace') { window.__TOKVISTO = args && args.p_token; const e = window.__ENLMODO; return e === 'error' ? { data: null, error: { message: 'x' } } : { data: e === 'pendiente' ? { estado: 'pendiente', empresa: 'Hotel Del Río', roles: ['Propietario'], ya_es_miembro: false, expira_en: '2026-12-09' } : { estado: e }, error: null } } if (fn === 'invitacion_aceptar_enlace') { window.__ENLACEPT = args && args.p_token; return { data: 'E9', error: null } } if (fn === 'invitacion_aceptar') { window.__ACEPTADA = args && args.p_id; return { data: 'E9', error: null } } window.__RPC++; const m = window.__CTXMODO; if (m === 'error') return { data: null, error: { code: 'PGRST202', message: 'no existe' } }; if (m === 'excepcion') throw new Error('red caída'); return { data: { plataforma: m === 'plat', empresas: [{ id: 'E1', nombre: 'Empresa NEXA', roles: m === 'hotel' ? ['operaciones.admin', 'hotel.administrador'] : ['operaciones.admin'], modulos: (m === 'hotel' || m === 'sinrol') ? [{ modulo: 'operaciones' }, { modulo: 'hotel' }] : [{ modulo: 'operaciones' }] }] }, error: null } } }); return c } };
async function abrir(browser, port, modo, movil, inv, enl) {
  const ctx = await browser.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' } : { viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' }), page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.__errs = errs;
  await page.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};" }));
  await page.route('**/functions/v1/**', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', exists: true }) }));
  await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/, r => r.abort());
  await page.addInitScript(({ P, M, I, E }) => { window.__EG = P; window.__CTXMODO = M; window.__INVMODO = I; window.__ENLMODO = E }, { P: { ...DATA, user: 'admin' }, M: modo, I: inv || '', E: enl || '' }); await page.addInitScript(FAKE); await page.addInitScript(CTX);
  await page.clock.install({ time: new Date('2026-12-02T14:00:00Z') });
  await page.goto(`http://127.0.0.1:${port}/index.html` + (enl ? '?invitacion=' + TOK : '')); await page.waitForFunction(() => typeof me !== 'undefined' && me && db, null, { timeout: 60000 }); await page.clock.runFor(2500); return page;
}
const B = '#nxap .nxapp[data-k=ht]' /* v575: Hotel es un mosaico de la pantalla Apps */, TOK = 'ab'.repeat(32);
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, browser = await chromium.launch();
  for (const movil of [false, true]) {
    const D = movil ? 'celular 390 px' : 'PC 1280 px';
    let p = await abrir(browser, port, 'hotel', movil);
    ok(await p.locator(B).count() === 1 && await p.locator('header .nxav').count() === 1, `${D}: con Hotel activo en su empresa aparece «🏨 Hotel» y Salir sigue ahí`);
    if (movil) ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'celular: la cabecera no se sale del ancho');
    await p.evaluate(() => navTo('plans')); await p.clock.runFor(300); ok(await p.locator('header .nxapb').count() === 1, `${D}: el botón se mantiene al cambiar de sección`);
    ok(await p.evaluate(() => window.__RPC) === 1, `${D}: una sola consulta a CORE por carga`);
    const [nav] = await Promise.all([p.waitForRequest(r => r.url().includes('/hotel.html')), p.locator(B).click()]); ok(!!nav, `${D}: el botón abre hotel.html`);
    ok(p.__errs.length === 0, `${D}: sin errores de JavaScript` + (p.__errs[0] ? ' ' + p.__errs[0] : '')); await p.context().close();
    p = await abrir(browser, port, 'sin', movil, 'una'); const INV = '.nxinv';
    ok(await p.locator(INV).count() === 1 && /Hotel de prueba/.test(await p.locator(INV).textContent()) && /Administrador de NEXA Hotel/.test(await p.locator(INV).textContent()), `${D}: con una invitación pendiente aparece «Te invitaron a Hotel de prueba» con su rol`);
    await p.locator(INV + ' [data-s]').click(); await p.clock.runFor(500);
    ok(await p.evaluate(() => window.__ACEPTADA) === 'I1' && await p.locator(INV).count() === 0, `${D}: «Aceptar» acepta esa invitación y el aviso desaparece`);
    ok(await p.evaluate(() => window.__RPC) === 2, `${D}: tras aceptar se vuelve a consultar el contexto (para mostrar Hotel si corresponde)`);
    ok(p.__errs.length === 0, `${D}: invitación sin errores de JavaScript` + (p.__errs[0] ? ' ' + p.__errs[0] : '')); await p.context().close();
    p = await abrir(browser, port, 'sin', movil, 'una'); await p.locator('.nxinv [data-n]').click(); await p.clock.runFor(300);
    ok(await p.locator('.nxinv').count() === 0 && !(await p.evaluate(() => window.__ACEPTADA)), `${D}: «Ahora no» oculta el aviso sin aceptar`); await p.context().close();
    p = await abrir(browser, port, 'sin', movil, '', 'pendiente');
    ok(!(await p.evaluate(() => location.search)).includes('invitacion') && await p.evaluate(() => window.__TOKVISTO) === TOK, `${D}: el enlace ?invitacion= se quita de la dirección y se revisa con CORE`);
    ok(await p.locator('.nxinv').count() === 1 && /Hotel Del Río/.test(await p.locator('.nxinv').textContent()) && /Propietario/.test(await p.locator('.nxinv').textContent()), `${D}: con el enlace aparece «Te invitaron a Hotel Del Río» con su rol`);
    await p.locator('.nxinv [data-s]').click(); await p.clock.runFor(500);
    ok(await p.evaluate(() => window.__ENLACEPT) === TOK && await p.locator('.nxinv').count() === 0 && await p.evaluate(() => sessionStorage.getItem('nx_inv_tok')) === null, `${D}: «Aceptar» usa el enlace una vez y lo olvida`);
    ok(p.__errs.length === 0, `${D}: enlace sin errores de JavaScript` + (p.__errs[0] ? ' ' + p.__errs[0] : '')); await p.context().close();
    for (const e of ['usada', 'vencida', 'no_valida']) { p = await abrir(browser, port, 'sin', movil, '', e); ok(await p.locator('.nxinv').count() === 0 && !(await p.evaluate(() => window.__ENLACEPT)) && await p.evaluate(() => sessionStorage.getItem('nx_inv_tok')) === null && p.__errs.length === 0, `${D}: enlace ${e}: no aparece aviso, no acepta nada y NEXA sigue igual`); await p.context().close() }
    for (const inv of ['', 'error']) { p = await abrir(browser, port, 'hotel', movil, inv); ok(await p.locator('.nxinv').count() === 0 && await p.locator(B).count() === 1 && p.__errs.length === 0, `${D}: ${inv ? 'si la consulta de invitaciones falla' : 'sin invitaciones'} no aparece aviso y NEXA sigue igual`); await p.context().close() }
    p = await abrir(browser, port, 'plat', movil); const AC = '#nxap .nxapp[data-k=ac]';
    ok(await p.locator(AC).count() === 1 && await p.locator(B).count() === 0 && await p.locator('header .nxav').count() === 1, `${D}: el creador ve «＋ Acceso» (sin Hotel si no tiene rol de Hotel)`);
    if (movil) ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'celular: con «＋ Acceso» la cabecera no se sale del ancho');
    p = await abrir(browser, port, 'plat', movil); await p.evaluate(() => localStorage.setItem('sb-prueba-auth-token', '{}')); await p.keyboard.press('Escape'); await p.locator('header .nxav').click(); await p.locator('#nxpf [data-a=salir]').click(); await p.waitForTimeout(1900);
    ok(await p.evaluate(() => localStorage.getItem('sb-prueba-auth-token')) === null, `${D}: «Salir» borra la sesión guardada aunque el servidor diga que ya no existe`); await p.context().close();
    p = await abrir(browser, port, 'plat', movil); const [na] = await Promise.all([p.waitForRequest(r => r.url().includes('/core.html')), p.locator(AC).click()]); ok(!!na, `${D}: «＋ Acceso» abre la pantalla Dar acceso`); await p.context().close();
    { const ctx = await browser.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' } : { viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' }), q = await ctx.newPage();
      await q.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};" })); await q.route(/fonts\.(googleapis|gstatic)|jsdelivr/, r => r.abort()); await q.route('**/hotel.html', r => r.fulfill({ contentType: 'text/html', body: '<p>hotel</p>' }));
      await q.addInitScript(({ P }) => { window.__EG = P; window.__CTXMODO = 'hotel'; window.__INVMODO = '' }, { P: { ...DATA, user: 'solocore' } }); await q.addInitScript(FAKE); await q.addInitScript(CTX);
      const [nv] = await Promise.all([q.waitForRequest(r => r.url().includes('/hotel.html'), { timeout: 30000 }).catch(() => null), q.goto(`http://127.0.0.1:${port}/index.html`)]);
      ok(!!nv, `${D}: una cuenta solo de CORE (sin perfil de Planes de Acción) con rol de Hotel entra directo a Hotel`); await ctx.close() }
    for (const modo of ['sin', 'sinrol', 'error', 'excepcion']) { p = await abrir(browser, port, modo, movil); ok(await p.locator(B).count() === 0 && await p.locator('header .nxav').count() === 1 && p.__errs.length === 0, `${D}: ${{ sin: 'sin el módulo Hotel', sinrol: 'con Hotel activo pero sin rol de Hotel', error: 'si CORE responde con error', excepcion: 'si la red falla' }[modo]} no aparece el botón y NEXA funciona igual`); ok(await p.locator(AC).count() === 0, `${D}: ${modo}: sin plataforma no aparece «＋ Acceso»`); await p.context().close() }
  }
  await browser.close(); srv.close(); console.log(fallos ? 'BOTON HOTEL FALLO ' + fallos : 'BOTON HOTEL OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('ERROR ' + e.stack); process.exit(1) });
