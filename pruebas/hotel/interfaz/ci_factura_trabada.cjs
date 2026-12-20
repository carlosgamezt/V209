/* Hotel v660 · la hoja «Check-in listo» no se queda en «Certificando…» (un solo ícono de carga; cierra el paso si Digifact tarda o falla) y la factura del check-in nombra la habitación elegida. Uso: node ci_factura_trabada.cjs */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch(), p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.route(/fonts\.|jsdelivr/, r => r.abort()); await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`);
  await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(400);
  const abre = () => p.evaluate(() => { S.demo = false; const r = resH().find(r => r.estado === 'en_casa'); ciListo(r, habDe(r.hab), { lineas: [{ metodo: 'Efectivo', monto: 100 }], factura: { ahora: true, concepto: 'Hospedaje', monto: 100, receptor: { tipoId: 'CF', id: 'CF', nombre: 'CF' } } }, [], true); S.demo = true; return r.id });
  // 1) Digifact tarda: «desconocida» → se consulta y sale certificada
  await p.evaluate(() => { window.felApi = async () => ({ operacion: { id: 'op1', estado: 'desconocida' } }); window.felConciliarAuto = async () => ({ resultado: 'certificada', operacion: { estado: 'certificada' } }) });
  let id = await abre(); await p.waitForTimeout(300);
  ok(await p.evaluate(() => $('#ciFac').querySelectorAll('[data-nxc],.nxc').length === 0), 'un solo ícono de carga en «Certificando…»');
  await p.evaluate(id => hotFacturar(id, {}), id); await p.waitForTimeout(300);
  ok(await p.evaluate(() => $('#ciFac').className === 'ok' && /Factura certificada/.test($('#ciFac').innerText) && !!$('#ciFacAcc [data-act=felAbrir]')), 'tras consultar a Digifact, el paso queda «Factura certificada» con «Ver factura»');
  // 2) la función falla
  await p.evaluate(() => { dlg.close(); window.felApi = async () => { throw new Error('sin red') } });
  id = await abre(); await p.evaluate(id => facturar(D().reservas.find(r => r.id === id), {}), id); await p.waitForTimeout(300);
  ok(await p.evaluate(() => $('#ciFac').className === 'pend' && /no se pudo preparar/.test($('#ciFac').innerText)), 'si falla, el paso dice que no se pudo preparar (no se queda girando)');
  // 3) concepto con la habitación elegida en el check-in
  const o = await p.evaluate(() => { dlg.close(); const r = resH().find(r => r.estado === 'confirmada' && saldo(r) > 1); r.pn = HOY; habsH().forEach(h => { if (h.estado === 'limpieza') h.estado = 'disponible' }); checkin(r.id); const f = $('#fIn'), op = [...f.hab.options].find(o => o.value && Number(o.value) !== r.hab); if (!op) return null; f.hab.value = op.value; const q = f.querySelector('#cobLineas [name=lq]'); if (q) q.value = '10'; if (f.fid) f.fid.value = 'CF'; [...f.querySelectorAll('input')].filter(i => /nom/.test(i.name) && !i.value).forEach(i => i.value = 'Prueba'); const c = leerCobro(f); return { sel: habDe(Number(op.value)).codigo, conc: c.factura && c.factura.concepto } });
  ok(o && o.conc && o.conc.includes('Hab. ' + o.sel + ' '), `la factura nombra la habitación elegida (${o && o.conc})`);
  ok(!errs.length, 'sin errores ' + errs.join(' | ')); await b.close(); srv.close(); console.log(fallos ? `FALLOS: ${fallos}` : 'CHECK-IN FACTURA OK'); process.exit(fallos ? 1 : 0)
})();
