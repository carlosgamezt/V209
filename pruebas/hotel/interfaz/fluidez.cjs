/* Hotel v648 · fluidez: mide con latencia simulada (M.lat ms por consulta) cuánto tarda en abrir y en confirmar una reservación,
   y cuántas consultas hace. Uso: node pruebas/hotel/interfaz/fluidez.cjs [latencia_ms] [carpeta nexa a medir] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const LAT = Number(process.argv[2] || 120), ROOT = path.resolve(process.argv[3] || path.resolve(__dirname, '../../../nexa')), MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', webmanifest: 'application/json', svg: 'image/svg+xml', png: 'image/png' };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'Content-Type': TIPOS[f.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route(/fonts\.|jsdelivr/, r => r.abort());
  await p.addInitScript(l => { window.__MOCK = { lat: l } }, LAT); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await p.goto(`http://127.0.0.1:${port}/hotel.html`); await p.waitForFunction(() => typeof S !== 'undefined' && S.hotel && S.real && S.real.ok && D().habs.length, null, { timeout: 30000 }); await p.waitForTimeout(300);
  // abrir: se mide solo la carga del hotel (cargarReal) para no contar el inicio de sesión
  const abrir = await p.evaluate(async () => { window.__log.length = 0; const t = performance.now(); await recargar(); return { ms: Math.round(performance.now() - t), n: window.__log.length } });
  const id = await p.evaluate(async () => { const r = D().reservas.find(x => x.estado === 'tentativa'); if (r) return r.id; const h = D().habs.find(x => !D().reservas.some(y => y.hab === x.id)); const hu = D().huespedes[0];
    const { data } = await S.sb.schema('hot').from('reservas').insert({ empresa_id: hAct().empresa, hotel_id: hAct().dbid, codigo: 'R-FLU', huesped_id: hu.id, habitacion_id: h.id, primera_noche: sumar(HOY, 5), ultima_noche: sumar(HOY, 6), adultos: 1, ninos: 0, estado: 'tentativa', total: 500 }).select('id').single(); await recargar(); return data && data.id });
  const conf = await p.evaluate(async id => { window.__log.length = 0; const t = performance.now(); await PASO.confirmar(id); return { ms: Math.round(performance.now() - t), n: window.__log.length, ok: D().reservas.find(x => x.id === id).estado === 'confirmada' } }, id);
  console.log(JSON.stringify({ raiz: ROOT, latencia: LAT, abrir, confirmar: conf, errores: errs }));
  await b.close(); srv.close();
})();
