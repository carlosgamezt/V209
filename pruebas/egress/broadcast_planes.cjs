/* C4b · Planes de Acción (nexa/index.html) con avisos en vivo por Broadcast, contra Supabase SIMULADO (fake_supabase.js).
   Comprueba: con el interruptor apagado sigue Postgres Changes; encendido, se une a los canales privados de su alcance,
   el aviso sin datos hace que la app pida el plan con su sesión, el borrado lo quita, y un aviso de algo que no ve no lo muestra.
   Uso: node broadcast_planes.cjs   (sale con código 1 si algo falla) */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../nexa');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.json': 'application/json', '.css': 'text/css', '.webmanifest': 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; if (p === '/version.json') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"v":"v0"}') } const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f)) });
const FAKE = fs.readFileSync(path.join(__dirname, 'fake_supabase.js'), 'utf8');
/* Broadcast simulado: canales privados con tema; el aviso lo dispara la prueba (como lo haría el disparador de la base). */
const BCAST = `(() => { const modo = window.__MODO; const orig = window.supabase.createClient; window.supabase.createClient = (...a) => { const c = orig(...a);
  if (modo === 'broadcast') { const cfg = window.__EG.api.db.pa_docs.find(d => d.col === 'meta' && d.id === 'cfg'); if (cfg) cfg.data.tiempoReal = 'broadcast'; else window.__EG.api.db.pa_docs.push({ col: 'meta', id: 'cfg', data: { tiempoReal: 'broadcast' }, updated_at: new Date().toISOString() }) }
  window.__bc = []; window.__temas = []; const ch0 = c.channel; c.realtime = { setAuth: async t => { window.__auth = t } };
  c.channel = (name, opts) => { const ch = ch0(name); const on = ch.on; ch.on = function (kind, f, cb) { if (kind === 'broadcast') { window.__bc.push({ topic: name, cb, priv: !!(opts && opts.config && opts.config.private) }); return this } return on.call(this, kind, f, cb) };
    const sub = ch.subscribe; ch.subscribe = function (st) { window.__temas.push(name); return sub.call(this, st) }; return ch };
  return c } })();`;
async function abrir(browser, port, user, modo) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' }); const page = await ctx.newPage();
  await page.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'fake-publishable',cache:false};" }));
  await page.route('**/functions/v1/**', r => r.fulfill({ contentType: 'application/json', body: '{"ok":true,"url":"data:image/gif;base64,R0lGODlhAQABAAAAACw=","exists":true}' }));
  await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/, r => r.abort());
  await page.addInitScript(({ P, M }) => { window.__EG = P; window.__MODO = M }, { P: { maxPlans: 40, acts: 3, thumbs: 2, notifs: 60, arqueos: 10, descargas: 10, mensual: 10, user }, M: modo });
  await page.addInitScript(FAKE); await page.addInitScript(BCAST);
  page.on('pageerror', e => (page.__errs = page.__errs || []).push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/index.html`);
  await page.waitForFunction(() => typeof me !== 'undefined' && me && typeof db !== 'undefined' && db && window.__net && window.__net.rtStatus === 'SUBSCRIBED', null, { timeout: 120000 });
  await page.waitForTimeout(300); return page;
}
const fallos = []; const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALLO ') + m); if (!c) fallos.push(m) };
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port; const browser = await chromium.launch();
  // 1) interruptor apagado: como hoy (Postgres Changes sobre pa_docs), sin canales de Broadcast
  let page = await abrir(browser, port, 'admin', 'cambios');
  let st = await page.evaluate(() => ({ pc: __EG.api.listeners.filter(l => l.table === 'pa_docs').length, bc: window.__bc.length }));
  ok(st.pc === 1 && st.bc === 0, `apagado: sigue con Postgres Changes (${st.pc} suscripción a pa_docs, ${st.bc} canales Broadcast)`); await page.context().close();
  // 2) encendido, administrador: canales general, sus avisos y todas las regiones; sin Postgres Changes
  page = await abrir(browser, port, 'admin', 'broadcast');
  st = await page.evaluate(() => ({ pc: __EG.api.listeners.filter(l => l.table === 'pa_docs').length, temas: window.__temas.slice().sort(), priv: window.__bc.every(l => l.priv), auth: !!window.__auth }));
  ok(st.pc === 0 && JSON.stringify(st.temas) === JSON.stringify(['pa:general', 'pa:plans:todas', 'pa:u:admin']) && st.priv && st.auth, 'encendido (admin): canales privados ' + st.temas.join(', ') + ', con la sesión y sin Postgres Changes');
  // otra persona cambia un plan: el aviso llega SIN datos y la app pide el plan
  const r1 = await page.evaluate(async () => { const d = __EG.api.db.pa_docs.find(x => x.col === 'plans'); const nuevo = 'Cambio por Broadcast ' + Date.now(); d.data.acts[0].text = nuevo; d.updated_at = new Date(Date.now() + 1000).toISOString();
    __EG.api.reset(); window.__bc.filter(l => l.topic === 'pa:plans:todas').forEach(l => l.cb({ event: 'cambio', payload: { e: 'UPDATE', r: { col: 'plans', id: d.id, updated_at: d.updated_at } } }));
    for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 50)); const p = db.plans.find(x => String(x.id) === String(d.id)); if (p && p.acts[0].text === nuevo) return { ok: true, id: d.id, rest: __EG.api.net.log.filter(e => e.kind === 'rest').length } } return { ok: false } });
  ok(r1.ok && r1.rest === 1, `aviso de cambio sin datos: la app pide ese plan (${r1.rest} consulta) y lo muestra actualizado`);
  const r2 = await page.evaluate(async id => { window.__bc.filter(l => l.topic === 'pa:plans:todas').forEach(l => l.cb({ event: 'cambio', payload: { e: 'DELETE', r: { col: 'plans', id } } }));
    await new Promise(r => setTimeout(r, 100)); return !db.plans.some(x => String(x.id) === String(id)) }, r1.id);
  ok(r2, 'aviso de borrado: el plan sale de la lista');
  ok(!(page.__errs || []).length, 'sin errores en la página (admin)' + ((page.__errs || []).length ? ': ' + page.__errs.join(' | ') : '')); await page.context().close();
  // 3) encendido, sucursal: solo su región; un aviso de un plan que no puede ver no aparece
  const tmp = await abrir(browser, port, 'admin', 'cambios'); const suc = await tmp.evaluate(() => { const u = __EG.api.db.__users.find(x => x.role === 'sucursal'); return { id: u.id, region: u.region, branch: u.branch } }); await tmp.context().close();
  page = await abrir(browser, port, suc.id, 'broadcast');
  st = await page.evaluate(() => window.__temas.slice().sort());
  ok(JSON.stringify(st) === JSON.stringify(['pa:general', 'pa:plans:' + suc.region, 'pa:u:' + suc.id].sort()), 'encendido (sucursal): solo general, sus avisos y su región (' + st.join(', ') + ')');
  const r3 = await page.evaluate(async b => { const d = __EG.api.db.pa_docs.find(x => x.col === 'plans' && x.data.branch !== b); if (!d) return { skip: true }; const antes = db.plans.length;
    window.__bc.forEach(l => l.cb({ event: 'cambio', payload: { e: 'UPDATE', r: { col: 'plans', id: d.id, updated_at: new Date(Date.now() + 5000).toISOString() } } }));
    await new Promise(r => setTimeout(r, 300)); return { ok: !db.plans.some(x => String(x.id) === String(d.id)) && db.plans.length === antes } }, suc.branch);
  ok(r3.ok, 'un aviso de un plan de otra sucursal no lo muestra (la regla de pa_docs no lo entrega)');
  ok(!(page.__errs || []).length, 'sin errores en la página (sucursal)' + ((page.__errs || []).length ? ': ' + page.__errs.join(' | ') : '')); await page.context().close();
  await browser.close(); srv.close();
  console.log(fallos.length ? 'BROADCAST PLANES FALLO (' + fallos.length + ')' : 'BROADCAST PLANES OK'); process.exit(fallos.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
