/* Hotel v725 · «Nueva reservación» solo sugiere huéspedes de la empresa del hotel abierto (Carlos 29-dic-2026: salió un huésped de otra
   empresa y al guardar falló reservas_empresa_id_huesped_id_fkey). Dos empresas simuladas (mock_sb). Uso: node huesped_empresa.cjs */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [false, true]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 900 } }), p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort()); await p.addInitScript(() => { window.__MOCK = {} });
    await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await p.goto(`http://127.0.0.1:${port}/hotel.html`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(300);
    /* mismo nombre y teléfono parecido en dos empresas; el hotel abierto es de E1 */
    await p.evaluate(() => { window.__db.huespedes.push({ id: 9001, empresa_id: 'E1', nombre: 'Zoila Propia', doc_num: '7770001', telefono: '55511111' }, { id: 9002, empresa_id: 'E2', nombre: 'Zoila Ajena', doc_num: '7770002', telefono: '55512222' }) });
    const busca = async (campo, txt, caja) => { await p.evaluate(() => { cerrarPanel(); ir('reservaciones') }).catch(() => { }); await p.evaluate(() => { if (dlg.open) dlg.close(); ACT.nuevaRes ? ACT.nuevaRes() : 0 }).catch(() => { });
      if (!await p.locator('#fRes').count()) await p.locator('[data-act=nuevaRes]:visible').first().click(); await p.waitForSelector('#fRes [name=hun]');
      await p.fill('#fRes [name=hun]', ''); if (campo === 'hut') await p.fill('#fRes [name=hun]', 'Qx'); await p.waitForTimeout(400);
      await p.locator(`#fRes [name=${campo}]`).fill(txt); await p.waitForTimeout(700); return p.evaluate(c => [...document.querySelectorAll(c + ' [data-huop]')].map(x => x.dataset.huop), caja) };
    for (const [campo, txt, caja, n] of [['hun', 'Zoila', '#huSug', 'nombre'], ['hun', '777000', '#huSug', 'DPI'], ['hut', '5551', '#telSug', 'teléfono']]) {
      const l = await busca(campo, txt, caja); ok(l.includes('9001') && !l.includes('9002'), `${D}: por ${n} sale el huésped de la empresa y no el de otra (${l})`) }
    /* al pasar al hotel de la otra empresa salen los de esa */
    await p.evaluate(async () => { const o = D().hoteles.find(h => h.id !== S.hotel); o.empresa = 'E2' }); 
    const l2 = await p.evaluate(async () => { const f = document.querySelector('#fRes'), a = S.hotel; S.hotel = D().hoteles.find(h => h.empresa === 'E2').id; f.hun.value = 'Zoila'; huSugerir(f); await new Promise(r => setTimeout(r, 600)); const l = [...document.querySelectorAll('#huSug [data-huop]')].map(x => x.dataset.huop); S.hotel = a; return l });
    ok(l2.includes('9002') && !l2.includes('9001'), `${D}: con el hotel de la otra empresa salen los suyos (${l2})`);
    /* elegir el sugerido y guardar */
    await busca('hun', 'Zoila', '#huSug'); await p.evaluate(() => { document.querySelector('#huSug [data-huop="9001"]').click(); const f = document.querySelector('#fRes'), h = habsH().find(x => libre(x.id, f.pn.value, f.un.value)); if (![...(f.hab.options || [])].some(o => +o.value === h.id) && f.hab.options) f.hab.add(new Option(h.codigo, h.id)); f.hab.value = h.id }); await p.evaluate(() => document.querySelector('#fRes [type=submit]').click()); await p.waitForTimeout(900);
    ok(await p.evaluate(() => window.__db.reservas.some(r => r.huesped_id === 9001 && r.empresa_id === 'E1')), `${D}: la reservación se guarda con ese huésped`);
    ok(!errs.length, `${D}: sin errores (${errs})`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'TODO OK'); process.exit(fallos ? 1 : 0);
})();
