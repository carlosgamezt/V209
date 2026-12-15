/* v656 · El Dashboard del admin cuenta evidencias de todas las regiones; la pantalla «Evidencias por revisar» filtra la región elegida.
   Caso real 15-dic: 6 evidencias en Región 1, admin mirando Región 2 → Dashboard 6, lista 0. Ahora: «Revisar» abre todas las regiones
   y la pantalla avisa cuántas hay en otras regiones. Uso: node evidencias_region_test.cjs --root <carpeta con index.html> */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d };
const ROOT = path.resolve(arg('root', path.join(__dirname, '../../nexa')));
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; if (p === '/version.json') { const m = /APP_VER='(v\d+)'/.exec(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')); r.writeHead(200); return r.end(JSON.stringify({ v: m[1] })) } const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200); r.end(fs.readFileSync(f)) });
const FAKE = fs.readFileSync(path.join(__dirname, 'fake_supabase.js'), 'utf8');
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, browser = await chromium.launch(); let fallo = 0;
  const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALLO ') + m); if (!c) fallo++ };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' }), page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'k',cache:false};" }));
  await page.route('**/functions/v1/**', r => r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }));
  await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/, r => r.abort());
  await page.addInitScript(({ P }) => { window.__EG = P }, { P: { maxPlans: 12, acts: 4, thumbs: 2, notifs: 50, arqueos: 5, descargas: 5, mensual: 5, user: 'admin' } }); await page.addInitScript(FAKE);
  await page.clock.install({ time: new Date('2026-11-27T14:00:00Z') });
  await page.goto(`http://127.0.0.1:${port}/index.html`); await page.waitForFunction(() => typeof me !== 'undefined' && me && db, null, { timeout: 60000 }); await page.clock.runFor(2500);
  const ev = (fn, a) => page.evaluate(fn, a);
  // todas las evidencias Enviada quedan en una región distinta de la elegida
  const prep = await ev(async () => { const rs = regIds().map(String), foco = rs.includes('2') ? '2' : rs[0], otra = rs.find(r => r !== foco);
    localStorage.setItem('nx_focus_' + me.id, foco);
    __EG.api.db.pa_docs.filter(d => d.col === 'plans').forEach(d => d.data.acts.forEach(a => { if (a.st === 'Enviada') a.st = 'Pendiente' }));
    const r = __EG.api.db.pa_docs.find(d => d.col === 'plans' && d.data.acts.length >= 3); r.data.region = otra; r.data.status = 'En proceso'; r.data.acts.forEach(a => { a.st = 'Enviada'; delete a.dr; a.sentAt = Date.now() - 86400000 }); r.updated_at = new Date().toISOString();
    __EG.api.db.pa_docs.filter(d => d.col === 'plans').forEach(d => d.updated_at = new Date().toISOString()); await Supa.resync(); return { foco, otra, id: r.id, n: r.data.acts.length } });
  console.log('      ', JSON.stringify(prep));
  await ev(() => go('dash')); await page.clock.runFor(1500);
  const d = await ev(() => { const t = document.querySelector('main').innerText; return { revisar: /Revisar \d+ evidencias?/.exec(t)?.[0] || '', btn: [...document.querySelectorAll('.mjat .mjr')].find(r => /Revisar \d+/.test(r.innerText))?.querySelector('button')?.getAttribute('onclick') || '' } });
  console.log('      ', JSON.stringify(d));
  ok(d.revisar === 'Revisar ' + prep.n + ' evidencia' + (prep.n > 1 ? 's' : ''), 'el Dashboard cuenta las ' + prep.n + ' evidencias de la otra región');
  // entrar por la barra (Evidencias) muestra la región elegida y avisa las de otras regiones
  await ev(() => go('review')); await page.clock.runFor(800);
  const r1 = await ev(() => ({ tarjetas: document.querySelectorAll('.rvc').length, aviso: document.getElementById('rv-otras')?.innerText || '' }));
  console.log('      ', JSON.stringify(r1));
  ok(r1.tarjetas === 0 && new RegExp('^' + prep.n + ' evidencias por revisar en otras regiones').test(r1.aviso), 'por la barra: aviso «' + prep.n + ' evidencias por revisar en otras regiones»');
  await ev(() => document.querySelector('#rv-otras button').click()); await page.clock.runFor(800);
  const r2 = await ev(() => ({ tarjetas: document.querySelectorAll('.rvc').length, aviso: !!document.getElementById('rv-otras') }));
  ok(r2.tarjetas === prep.n && !r2.aviso, '«Ver todas las regiones» muestra las ' + prep.n + ' evidencias (' + r2.tarjetas + ')');
  // botón «Revisar» del Dashboard abre directo todas las regiones
  await ev(() => go('dash')); await page.clock.runFor(1500);
  await ev(() => [...document.querySelectorAll('.mjat .mjr')].find(r => /Revisar \d+/.test(r.innerText)).querySelector('button').click()); await page.clock.runFor(800);
  const r3 = await ev(() => ({ view, tarjetas: document.querySelectorAll('.rvc').length }));
  ok(r3.view === 'review' && r3.tarjetas === prep.n, '«Revisar» del Dashboard abre las ' + prep.n + ' evidencias (' + r3.tarjetas + ')');
  // con evidencias en la región elegida no aparece el aviso
  await ev(async p => { const r = __EG.api.db.pa_docs.find(d => d.id === p.id); r.data.region = p.foco; r.updated_at = new Date().toISOString(); await Supa.resync(); go('review') }, prep); await page.clock.runFor(800);
  const r4 = await ev(() => ({ tarjetas: document.querySelectorAll('.rvc').length, aviso: !!document.getElementById('rv-otras') }));
  ok(r4.tarjetas === prep.n && !r4.aviso, 'evidencias en la región elegida: se listan y no hay aviso');
  ok(!errs.length, 'sin errores de JavaScript' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  console.log(fallo ? 'EVIDENCIAS REGION FALLO ' + fallo : 'EVIDENCIAS REGION OK'); await browser.close(); srv.close(); process.exit(fallo ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
