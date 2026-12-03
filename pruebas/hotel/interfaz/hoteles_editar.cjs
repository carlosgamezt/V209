/* Hotel v546: propietario/administrador crean y renombran hoteles; quitar exige PIN de un solo uso del creador; tipo de habitación editable. Servidor simulado (mock_sb.js). */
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
    // tipo de habitación editable
    await p.evaluate(() => { __db.tipos_habitacion.push({ id: 900, empresa_id: 'E1', hotel_id: __db.hoteles[0].id, codigo: 'individual', nombre: 'Individual', capacidad: 1, precio_base: 125, activo: true }); return recargar() }); await p.waitForTimeout(400);
    await p.evaluate(() => fichaHab(D().habs.find(h => h.codigo === '102').id)); await p.waitForTimeout(200);
    ok(await p.locator('#dlg [data-tipohab]').isVisible(), `${D}: la ficha de la habitación deja cambiar el tipo (administrador)`);
    await p.selectOption('#dlg [data-tipohab]', 't900'); await p.waitForTimeout(500);
    ok(await p.evaluate(() => { const h = __db.habitaciones.find(x => x.codigo === '102'); return h.tipo_id === 900 && h.tipo === 'individual' && h.capacidad === 1 }), `${D}: 102 pasa a Individual (tipo, código y capacidad en el servidor)`);
    // hoteles: alta, renombrar, quitar con PIN
    await p.evaluate(() => { dlg.open && dlg.close(); ir('gestion') }); await p.waitForTimeout(300);
    ok(await p.locator('[data-act=nuevoHotel]').count() === 1 && await p.locator('[data-act=editarHotel]').count() === 2, `${D}: el administrador ve «＋ Hotel» y «Editar» en cada hotel`);
    await p.locator('[data-act=editarHotel]').first().click(); await p.fill('#dlg [name=n]', 'Hotel Renombrado'); await p.click('#dlg [type=submit]'); await p.waitForTimeout(500);
    ok(await p.evaluate(() => __db.hoteles.some(h => h.nombre === 'Hotel Renombrado')), `${D}: el nombre del hotel se cambia cuando se quiera`);
    const dos = await p.evaluate(() => D().hoteles.find(h => h.nombre === 'Hotel Real Dos').id);
    await p.evaluate(id => { ACT.editarHotel({ dataset: { hid: id } }) }, dos); await p.waitForTimeout(150); await p.click('#dlg [data-act=quitarHotel]'); await p.waitForTimeout(150);
    ok(await p.locator('#dlg [name=pin]').isVisible() && await p.locator('#dlg [data-act=pinHotel]').count() === 0, `${D}: quitar pide PIN y el administrador no puede generarlo`);
    await p.fill('#dlg [name=pin]', '111111'); await p.click('#dlg [type=submit]'); await p.waitForTimeout(300);
    ok(/no hay un PIN vigente/.test(await p.innerText('#hotErr')) && await p.evaluate(() => __db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo), `${D}: sin PIN del creador no se quita nada`);
    // creador: primero configura su PIN fijo, luego genera un PIN de un solo uso para el cliente
    await p.evaluate(() => { S.me.plataforma = true; window.__MOCK.creador = true; dlg.open && dlg.close(); ir('gestion') }); await p.waitForTimeout(300);
    ok(await p.locator('[data-act=pinCreador]').isVisible(), `${D}: el creador ve «PIN de creador»`);
    await p.evaluate(id => ACT.quitarHotel({ dataset: { hid: id } }), dos); await p.waitForTimeout(300);
    ok(await p.locator('#fPinCreador').isVisible() && await p.locator('#fPinCreador [name=a]').count() === 0, `${D}: si aún no tiene PIN de creador, se le pide configurarlo antes de quitar`);
    await p.fill('#dlg [name=n]', '739251'); await p.fill('#dlg [name=r]', '739251'); await p.click('#dlg [type=submit]'); await p.waitForTimeout(500);
    ok(await p.locator('#fQuitarHotel').isVisible() && /creador/.test(await p.innerText('#fQuitarHotel label')), `${D}: guardado el PIN, vuelve a «¿Quitar?» pidiendo su PIN de creador`);
    await p.click('#dlg [data-act=pinHotel]'); await p.waitForTimeout(200); ok(/Escribe primero tu PIN/.test(await p.innerText('#hotErr')), `${D}: generar PIN para un cliente exige su PIN de creador`);
    await p.fill('#dlg [name=pin]', '111111'); await p.click('#dlg [data-act=pinHotel]'); await p.waitForTimeout(300); ok(/PIN de creador incorrecto/.test(await p.innerText('#hotErr')), `${D}: con PIN de creador equivocado no genera nada`);
    await p.fill('#dlg [name=pin]', '739251'); await p.click('#dlg [data-act=pinHotel]'); await p.waitForTimeout(300); ok(/482913/.test(await p.innerText('#pinOut')), `${D}: con su PIN genera un PIN de un solo uso para el cliente`);
    // el cliente (administrador) usa ese PIN
    await p.evaluate(() => { S.me.plataforma = false; window.__MOCK.creador = false }); await p.evaluate(id => ACT.quitarHotel({ dataset: { hid: id } }), dos); await p.waitForTimeout(300);
    await p.fill('#dlg [name=pin]', '000000'); await p.click('#dlg [type=submit]'); await p.waitForTimeout(300);
    ok(/PIN incorrecto · quedan 4 intentos/.test(await p.innerText('#hotErr')), `${D}: un PIN equivocado no quita el hotel y cuenta el intento`);
    await p.fill('#dlg [name=pin]', '482913'); await p.click('#dlg [type=submit]'); await p.waitForTimeout(600);
    ok(await p.evaluate(() => !__db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo && !D().hoteles.some(h => h.nombre === 'Hotel Real Dos') && __db.hoteles.length === 2), `${D}: con el PIN del cliente el hotel se quita (queda inactivo, no se borra)`);
    // el creador quita con su PIN fijo
    await p.evaluate(() => { __db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo = true; S.me.plataforma = true; window.__MOCK.creador = true; return cargarHoteles() }); await p.waitForTimeout(200);
    await p.evaluate(id => ACT.quitarHotel({ dataset: { hid: id } }), dos); await p.waitForTimeout(300); await p.fill('#dlg [name=pin]', '739251'); await p.click('#dlg [type=submit]'); await p.waitForTimeout(600);
    ok(await p.evaluate(() => !__db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo), `${D}: el creador quita un hotel con su PIN fijo`);
    await p.evaluate(() => { window.__pinC = null; S.me.plataforma = false; window.__MOCK.creador = false });
    ok(!errs.length, `${D}: sin errores de JavaScript ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'HOTELES Y TIPOS OK'); process.exit(fallos ? 1 : 0);
})();
