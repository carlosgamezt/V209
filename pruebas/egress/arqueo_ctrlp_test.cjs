/* v716 · Ctrl+P con un arqueo abierto imprime la misma hoja que el botón «Imprimir / PDF definitivo» (SIMULADO).
   Uso: node arqueo_ctrlp_test.cjs [--root carpeta] */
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
  await ev(() => { window.__pr = []; window.print = () => __pr.push({ hoja: document.querySelector('#arqPdf')?.innerHTML || '', clase: document.body.classList.contains('arq-printing') }) });
  const fin = () => ev(() => dispatchEvent(new Event('afterprint')));
  const abrir = async est => { await ev(() => go('arqueos')); await page.clock.runFor(1500); const r = await ev(async e => { const r = ARQ.list.find(x => x.estado === e); if (!r) return null; await arqOpen(r.folio, r.version); return { f: r.folio, paso: ARQ.step } }, est); await page.waitForTimeout(150); await page.clock.runFor(1500); return r };
  await abrir('completo');
  await ev(() => arqPrint()); await page.clock.runFor(200); const boton = await ev(() => __pr.pop()); await fin();
  ok(boton && boton.clase && /ARQUEO DE CAJA/.test(boton.hoja), 'el botón imprime la hoja del arqueo');
  for (const k of ['Control+p', 'Meta+p', 'Control+P']) { await page.keyboard.press(k); await page.clock.runFor(200); const x = await ev(() => ({ n: __pr.length, u: __pr.pop() })); ok(x.n === 1 && x.u.clase && x.u.hoja === boton.hoja, k + ' imprime una vez la misma hoja que el botón'); await fin() }
  ok(await ev(() => !document.querySelector('#arqPdf') && !document.body.classList.contains('arq-printing')), 'al terminar la pantalla queda normal');
  await page.evaluate(() => document.querySelector('main input')?.focus()); await page.keyboard.press('Control+p'); await page.clock.runFor(200); ok(await ev(() => __pr.length === 1), 'también con el cursor dentro de un campo'); await ev(() => { __pr = [] }); await fin();
  const pdf = await page.pdf({ preferCSSPageSize: true }); const pags = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  if (process.env.PDF) fs.writeFileSync(process.env.PDF, pdf);
  ok(pags === 1, 'Imprimir desde el menú del navegador: 1 hoja carta (' + pags + ')');
  await fin(); ok(await ev(() => !document.querySelector('#arqPdf')), 'y no deja restos en la pantalla');
  // sin observaciones ni depósito la hoja conserva su tamaño normal; con observaciones largas sigue siendo una hoja
  await ev(() => { ARQ.d.data.obs = ''; ARQ.det = { firmas: [], audit: [], dep: [], vers: [] }; arqHoja(ARQ.d, ARQ.det) }); const zn = await ev(() => document.querySelector('#arqPdf .aqsheet').style.zoom); const p1 = await page.pdf({ preferCSSPageSize: true }); ok(Number(zn) === .9 && (p1.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1, 'arqueo normal: 1 hoja al 90 %'); await fin();
  await ev(() => { ARQ.d.data.obs = 'Observación larga del supervisor. '.repeat(25) }); const p2 = await page.pdf({ preferCSSPageSize: true }); ok((p2.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1, 'con observaciones largas: 1 hoja'); await fin();
  const ord = await ev(() => { const p = document.querySelector('.aqprev .aqsheet'), y = s => p.querySelector(s).getBoundingClientRect(), n = y('.aqnm'), o = y('.aqobs'), f = y('.aqsg'); return { ok: o.top >= n.bottom && f.top >= o.bottom - 1, sello: p.querySelector('.aqsl').offsetHeight } });
  ok(ord.ok && ord.sello >= 80, 'observaciones debajo de los nombres y espacio de firma y sello abajo');
  const b = await abrir('pend_supervisor'); await page.keyboard.press('Control+p'); await page.clock.runFor(200);
  ok(b && await ev(() => __pr.length === 0 && [...document.querySelectorAll('.toast')].some(t => /firmas completas/.test(t.textContent))), 'arqueo sin firmas: mismo aviso que el botón');
  await ev(() => { ARQ.d = null; go('plans') }); await page.clock.runFor(500); const libre = await ev(() => { const e = new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return !e.defaultPrevented }); ok(libre, 'en otras pantallas Ctrl+P sigue como siempre');
  // caso real 22-dic: usuario de sucursal, modo oscuro, firma en papel
  await page.evaluate(() => { document.documentElement.setAttribute('data-tema', 'oscuro') });
  await abrir('completo'); await ev(() => { const u = db.users.find(x => x.role === 'sucursal'); me = u; ARQ.d.modo_firma = 'papel'; ARQ.d.data.obs = 'El sobrante será depositado a la cuenta de SISTEGUA y se adjuntará el comprobante de confirmación a este arqueo'; ARQ.det = { firmas: [], audit: [], dep: [], vers: [] }; render() });
  await ev(() => { if (!ARQ.d) throw new Error('sin arqueo') }).catch(() => {}); const abierto = await ev(() => !!ARQ.d);
  if (abierto) { await page.keyboard.press('Control+p'); await page.clock.runFor(200); const p3 = await page.pdf({ preferCSSPageSize: true }); if (process.env.PDF) fs.writeFileSync(process.env.PDF.replace('.pdf', '-oscuro.pdf'), p3); ok(p3.length > 8000 && (p3.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1, 'sucursal en modo oscuro con firma en papel: Ctrl+P imprime 1 hoja'); await fin() } else ok(false, 'el arqueo debía seguir abierto');
  ok(!errs.length, 'sin errores de JavaScript' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  console.log(fallo ? 'ARQUEO CTRL+P FALLO ' + fallo : 'ARQUEO CTRL+P OK'); await browser.close(); srv.close(); process.exit(fallo ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
