/* Prueba de la pantalla «Seguridad de la cuenta» (verificación en dos pasos) de NEXA v518 en navegador real (Playwright), PC y celular, con un Supabase falso que imita la API de MFA.
   Uso: node pruebas/core/mfa_ui_test.cjs [--root nexa] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d };
const ROOT = path.resolve(arg('root', path.join(__dirname, '../../nexa'))), FAKE = fs.readFileSync(path.join(__dirname, '../egress/fake_supabase.js'), 'utf8');
const DATA = { maxPlans: 6, acts: 2, thumbs: 2, notifs: 10, arqueos: 5, descargas: 5, mensual: 5, caps: {} };
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
<<<<<<< HEAD
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; if (p === '/version.json') { r.writeHead(200); return r.end('{"v":"v536"}') } const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(fs.readFileSync(f)) });
=======
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; if (p === '/version.json') { r.writeHead(200); return r.end('{"v":"v538"}') } const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(fs.readFileSync(f)) });
>>>>>>> origin/main
const MFA_FAKE = () => {
  const orig = window.supabase.createClient;
  window.supabase.createClient = (...a) => {
    const c = orig(...a), st = window.__MFA = { factors: [], aal: 'aal1', code: '123456', n: 0 };
    c.schema = () => ({ rpc: async () => ({ data: { plataforma: true }, error: null }) });
    c.auth.mfa = {
      async listFactors() { return { data: { all: st.factors.map(f => ({ ...f })), totp: st.factors.filter(f => f.status === 'verified').map(f => ({ ...f })) }, error: null } },
      async getAuthenticatorAssuranceLevel() { return { data: { currentLevel: st.aal, nextLevel: st.factors.some(f => f.status === 'verified') ? 'aal2' : 'aal1' }, error: null } },
      async enroll({ factorType, friendlyName }) { if (factorType !== 'totp') return { data: null, error: { status: 400 } }; if (st.factors.some(f => f.friendly_name === friendlyName)) return { data: null, error: { status: 422, message: 'friendly name exists' } }; if (st.factors.some(f => f.status === 'unverified')) { st.huerfanas = (st.huerfanas || 0) + 1 } const f = { id: 'f' + (++st.n), factor_type: 'totp', status: 'unverified', friendly_name: friendlyName }; st.factors.push(f); return { data: { id: f.id, type: 'totp', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/NEXA:admin?secret=JBSWY3DPEHPK3PXP&issuer=NEXA' } }, error: null } },
      async challenge({ factorId }) { return st.factors.some(f => f.id === factorId) ? { data: { id: 'ch-' + factorId }, error: null } : { data: null, error: { status: 404 } } },
      async verify({ factorId, challengeId, code }) { if (code !== st.code) return { data: null, error: { status: 422, message: 'Invalid TOTP code entered' } }; const f = st.factors.find(x => x.id === factorId); if (!f || challengeId !== 'ch-' + factorId) return { data: null, error: { status: 400 } }; f.status = 'verified'; st.aal = 'aal2'; return { data: {}, error: null } },
      async unenroll({ factorId }) { const f = st.factors.find(x => x.id === factorId); if (!f) return { data: null, error: { status: 404 } }; if (f.status === 'verified' && st.aal !== 'aal2') return { data: null, error: { status: 422, message: 'AAL2 required' } }; st.factors = st.factors.filter(x => x.id !== factorId); return { data: { id: factorId }, error: null } },
    }; return c;
  };
};
async function abrir(browser, port, { user = 'admin', movil = false, mfaUi = 'admin' } = {}) {
  const ctx = await browser.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block' } : { viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' }), page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.__errs = errs;
  await page.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};" }));
  await page.route('**/functions/v1/**', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', exists: true }) }));
  await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/, r => r.abort());
  await page.addInitScript(({ P }) => { window.__EG = P }, { P: { ...DATA, user } }); await page.addInitScript(FAKE); await page.addInitScript(MFA_FAKE);
  await page.addInitScript(({ M }) => { let v; Object.defineProperty(window, 'PA_CONFIG', { configurable: true, get: () => v, set: x => { v = Object.assign({}, x, { mfaUi: M, cacheRoles: undefined, cache: false, odDirect: false }) } }) }, { M: mfaUi });
  await page.clock.install({ time: new Date('2026-11-27T14:00:00Z') });
  await page.goto(`http://127.0.0.1:${port}/index.html`); await page.waitForFunction(() => typeof me !== 'undefined' && me && db, null, { timeout: 60000 }); await page.clock.runFor(2500); return page;
}
const btn = 'button[title^="Seguridad de la cuenta"]';
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, browser = await chromium.launch();
  for (const movil of [false, true]) {
    const D = movil ? 'celular 390 px' : 'PC 1280 px', page = await abrir(browser, port, { movil }), tx = s => page.locator(s).innerText();
    ok(await page.locator(btn).count() === 1 && await page.locator('button.hout').count() === 1, `${D}: el administrador ve el botón 🔐 y el botón Salir sigue ahí`);
    await page.locator(btn).click(); await page.clock.runFor(500);
    ok((await tx('#mfab')).includes('no activada') && (await tx('#mfab')).includes('Activar verificación en dos pasos'), `${D}: estado inicial «no activada»`);
    await page.waitForSelector('#mfapl'); ok((await page.locator('#mfapl').getAttribute('href')) === 'core.html', `${D}: el administrador de plataforma ve el enlace «Abrir el panel maestro de NEXA CORE»`);
    await page.locator('#mfa1').click(); await page.clock.runFor(500);
    const link = await page.locator('#mfab a').getAttribute('href'), src = await page.locator('#mfab img').getAttribute('src');
    ok(/^otpauth:\/\/totp\//.test(link) && /^data:image\/svg/.test(src) && (await page.locator('#mfas').textContent()) === 'JBSWY3DPEHPK3PXP', `${D}: muestra el QR, el enlace «Abrir en mi app autenticadora» (otpauth://) y la clave manual`);
    await page.fill('#mfac', '12'); await page.locator('#mfa4').click(); await page.clock.runFor(300); ok((await tx('#mfae')).includes('6 dígitos'), `${D}: un código incompleto se pide de nuevo`);
    await page.fill('#mfac', '000000'); await page.locator('#mfa4').click(); await page.clock.runFor(500); ok((await tx('#mfae')).includes('incorrecto') && !(await page.evaluate(() => window.__MFA.factors.some(f => f.status === 'verified'))), `${D}: un código incorrecto no activa nada`);
    if (movil) ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'celular: la pantalla no se sale del ancho (sin desplazamiento horizontal)');
    await page.fill('#mfac', '123456'); await page.locator('#mfa4').click(); await page.clock.runFor(800);
    ok((await tx('#mfab')).includes('activada') && (await tx('#mfab')).includes('nivel 2'), `${D}: con el código correcto queda activada y la sesión en nivel 2`);
    await page.evaluate(() => { window.__MFA.aal = 'aal1' }); await page.locator('#mfax').click(); await page.locator(btn).click(); await page.clock.runFor(500);
    ok((await tx('#mfab')).includes('sin verificar'), `${D}: una sesión nueva se muestra «sin verificar (nivel 1)»`);
    await page.fill('#mfac', '000000'); await page.locator('#mfa2').click(); await page.clock.runFor(300); ok((await tx('#mfae')).includes('incorrecto'), `${D}: verificar con código incorrecto se rechaza`);
    await page.fill('#mfac', '123456'); await page.locator('#mfa2').click(); await page.clock.runFor(800); ok((await tx('#mfab')).includes('nivel 2'), `${D}: verificar la sesión con el código correcto la sube a nivel 2`);
    page.once('dialog', d => d.accept()); await page.evaluate(() => { window.__MFA.aal = 'aal1' }); await page.locator('#mfaov #mfax').click(); await page.locator(btn).click(); await page.clock.runFor(400);
    await page.fill('#mfac', '000000'); page.removeAllListeners('dialog'); page.once('dialog', d => d.accept()); await page.locator('#mfa3').click(); await page.clock.runFor(400); ok((await tx('#mfae')).includes('incorrecto') && await page.evaluate(() => window.__MFA.factors.length === 1), `${D}: desactivar con código incorrecto no quita el factor`);
    await page.fill('#mfac', '123456'); page.once('dialog', d => d.accept()); await page.locator('#mfa3').click(); await page.clock.runFor(800); ok((await tx('#mfab')).includes('no activada') && await page.evaluate(() => window.__MFA.factors.length === 0), `${D}: con código correcto y confirmación se desactiva (el factor se elimina)`);
    await page.locator('#mfa1').click(); await page.clock.runFor(400); await page.locator('#mfaov #mfax').click(); await page.locator(btn).click(); await page.clock.runFor(300); await page.locator('#mfa1').click(); await page.clock.runFor(500);
    ok(await page.locator('#mfas').count() === 1 && await page.evaluate(() => window.__MFA.factors.filter(f => f.status === 'unverified').length === 1), `${D}: una activación abandonada se limpia y se puede empezar de nuevo`);
    const log = await page.evaluate(() => localStorage.getItem('nx_log') || '');
    ok(!log.includes('123456') && !log.includes('JBSWY3DPEHPK3PXP') && !log.includes('otpauth'), `${D}: el registro técnico no contiene códigos ni claves`);
    await page.locator('#mfaov #mfax').click(); ok(await page.locator('#mfaov').count() === 0 && await page.locator('button.hout').count() === 1 && page.__errs.length === 0, `${D}: se cierra la pantalla, la app sigue normal y no hubo errores de JavaScript` + (page.__errs.length ? ' ' + page.__errs[0] : ''));
    await page.context().close();
  }
  // otros roles y configuración
  const us = await (async () => { const p = await abrir(browser, port); const u = await p.evaluate(() => __EG.api.db.__users); await p.context().close(); return u })();
  for (const rol of ['sucursal', 'supervisor', 'inventarios']) { const u = us.find(x => x.role === rol); if (!u) continue; const p = await abrir(browser, port, { user: u.id }); ok(await p.locator(btn).count() === 0 && await p.locator('button.hout').count() === 1, `rol ${rol}: no ve el botón (piloto solo administrador)`); await p.context().close() }
  { const u = us.find(x => x.role === 'sucursal'); const p = await abrir(browser, port, { user: u.id, mfaUi: 'all' }); ok(await p.locator(btn).count() === 1, 'con mfaUi:\'all\' el rol sucursal también lo ve (activación progresiva por configuración)'); await p.context().close() }
  { const p = await abrir(browser, port, { mfaUi: false }); ok(await p.locator(btn).count() === 0 && p.__errs.length === 0, 'con mfaUi:false (reversión) el administrador tampoco lo ve y la app funciona igual'); await p.context().close() }
  await browser.close(); srv.close(); console.log(fallos ? 'MFA UI FALLO ' + fallos : 'MFA UI OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('ERROR ' + e.stack); process.exit(1) });
