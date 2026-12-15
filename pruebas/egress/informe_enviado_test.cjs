/* v650 · «Enviado por correo» (Inventarios) no debe volver a «Pendiente de envío».
   Reproduce lo que pasó en PA-2026-141/142: mientras llegaba una copia del plan desde la nube (Realtime sin cuerpo → consulta),
   se aprobó la última actividad y se marcó «Enviado por correo»; al llegar la copia vieja pisaba ambos cambios en pantalla.
   Uso: node informe_enviado_test.cjs --root <carpeta con index.html> */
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
  // plan de Inventarios con todas las actividades aprobadas menos la última (Enviada, con eficacia), en la nube y en pantalla
  const id = await ev(async () => { const r = __EG.api.db.pa_docs.find(d => d.col === 'plans' && d.data.acts.length >= 2); const p = r.data; p.type = 'Inventarios'; p.status = 'En proceso'; delete p.sent; delete p.sentAt;
    p.acts.forEach((a, i) => { a.st = i < p.acts.length - 1 ? 'Aprobada' : 'Enviada'; a.eff = 'Eficiente'; delete a.dr }); r.updated_at = new Date().toISOString(); await Supa.resync(); return r.id });
  await page.clock.runFor(6000);
  // la copia que viene de la nube tarda (Realtime sin cuerpo → la app la pide)
  await ev(() => { const sb = Supa.sb, orig = sb.from.bind(sb); sb.from = t => { const q = orig(t), th = q.then.bind(q); q.then = (res, rej) => { if (q.cols === 'data' && window.__lento) { const pr = q.run().then(x => JSON.parse(JSON.stringify(x))); return new Promise(r => { window.__suelta = () => r(pr) }).then(res, rej) } return th(res, rej) }; return q } });
  await ev(i => { window.__lento = 1; Supa.onChange({ eventType: 'UPDATE', new: { col: 'plans', id: i, updated_at: new Date().toISOString() } }) }, id);
  await page.clock.runFor(10); console.log('      consulta retenida:', await ev(() => typeof window.__suelta));
  // mientras tanto: aprobar la última actividad y marcar «Enviado por correo»
  await ev(i => { const p = db.plans.find(x => x.id === i); decide(i, p.acts.length - 1, true) }, id); await page.clock.runFor(300);
  await ev(i => markSent(i), id); await page.clock.runFor(3000);
  console.log('      aviso de envío guardado:', await ev(i => __EG.api.db.pa_docs.filter(d => d.col === 'notifs' && d.data.pid === i && /^Informe de Inventarios/.test(d.data.text)).length + ' en la nube, ' + db.notifs.filter(n => n.pid === i && /^Informe de Inventarios/.test(n.text)).length + ' en pantalla', id));
  await ev(() => { window.__lento = 0; window.__suelta && window.__suelta() }); await page.clock.runFor(6000);
  const r1 = await ev(i => { const p = db.plans.find(x => x.id === i), s = __EG.api.db.pa_docs.find(d => d.col === 'plans' && d.id === i).data; return { pantalla: [p.status, !!p.sent, p.acts[p.acts.length - 1].st], nube: [s.status, !!s.sent, s.acts[s.acts.length - 1].st], aviso: myPlans().filter(x => canMail(x) && !(typeof isSent === 'function' ? isSent(x) : x.sent)).map(x => x.id) } }, id);
  console.log('      ', JSON.stringify(r1));
  ok(r1.pantalla[0] === 'Completado' && r1.pantalla[1] && r1.pantalla[2] === 'Aprobada', 'en pantalla el plan sigue Completado y enviado aunque llegue una copia vieja de la nube');
  ok(r1.nube[0] === 'Completado' && r1.nube[1] && r1.nube[2] === 'Aprobada', 'en la nube quedan la aprobación y el envío');
  ok(!r1.aviso.includes(id), 'no reaparece «Pendiente de envío» para ' + id);
  // respaldo: si una copia vieja del plan llega sin la marca, el aviso «Informe de Inventarios disponible» ya guardado basta
  const r2 = await ev(async i => { const r = __EG.api.db.pa_docs.find(d => d.col === 'plans' && d.id === i); delete r.data.sent; delete r.data.sentAt; r.updated_at = new Date().toISOString(); await Supa.resync(); const p = db.plans.find(x => x.id === i); return { sentCampo: !!p.sent, estado: stl(p), aviso: myPlans().filter(x => canMail(x) && !(typeof isSent === 'function' ? isSent(x) : x.sent)).map(x => x.id) } }, id);
  console.log('      ', JSON.stringify(r2));
  ok(!r2.sentCampo && r2.estado === 'Informe enviado' && !r2.aviso.includes(id), 'sin la marca en el plan, el aviso guardado del envío lo mantiene como «Informe enviado»');
  // un plan de Inventarios completado que nunca se envió sigue pidiendo el correo
  const r3 = await ev(async i => { const r = __EG.api.db.pa_docs.find(d => d.col === 'plans' && d.data.acts.length >= 2 && d.id !== i); const p = r.data; p.type = 'Inventarios'; p.status = 'Completado'; delete p.sent; p.acts.forEach(a => { a.st = 'Aprobada'; a.eff = 'Eficiente' }); r.updated_at = new Date().toISOString(); await Supa.resync(); const q = db.plans.find(x => x.id === r.id); return { id: r.id, estado: stl(q), aviso: myPlans().filter(x => canMail(x) && !(typeof isSent === 'function' ? isSent(x) : x.sent)).map(x => x.id) } }, id);
  ok(r3.estado === 'Pendiente de envío' && r3.aviso.includes(r3.id), 'un plan completado sin enviar sigue en «Pendiente de envío» (' + r3.id + ')');
  ok(!errs.length, 'sin errores de JavaScript' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  console.log(fallo ? 'INFORME ENVIADO FALLO ' + fallo : 'INFORME ENVIADO OK'); await browser.close(); srv.close(); process.exit(fallo ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
