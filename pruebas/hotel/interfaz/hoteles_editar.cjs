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
    await p.fill('#dlg [name=pin]', '1111'); await p.waitForTimeout(300);
    ok(/PIN incorrecto/.test(await p.innerText('#hotErr')) && await p.evaluate(() => __db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo), `${D}: sin PIN del creador no se quita nada`);
    // creador: primero configura su PIN fijo, luego genera un PIN de un solo uso para el cliente
    await p.evaluate(() => { S.me.plataforma = true; window.__MOCK.creador = true; dlg.open && dlg.close(); ir('gestion') }); await p.waitForTimeout(300);
    ok(await p.locator('[data-act=pinCreador]').isVisible(), `${D}: el creador ve «PIN de creador»`);
    await p.evaluate(id => ACT.quitarHotel({ dataset: { hid: id } }), dos); await p.waitForTimeout(300);
    ok(await p.locator('#fPinCreador').isVisible() && await p.locator('#fPinCreador [name=a]').count() === 0, `${D}: si aún no tiene PIN de creador, se le pide configurarlo antes de quitar`);
    await p.fill('#dlg [name=n]', '5927'); await p.fill('#dlg [name=r]', '5927'); await p.click('#dlg [type=submit]'); await p.waitForTimeout(500);
    ok(await p.locator('#fQuitarHotel').isVisible() && /creador/.test(await p.innerText('#fQuitarHotel label')), `${D}: guardado el PIN, vuelve a «¿Quitar?» pidiendo su PIN de creador`);
    await p.locator('#dlg [name=pin]').pressSequentially('1111', { delay: 20 }); await p.waitForTimeout(400); ok(/PIN de creador incorrecto/.test(await p.innerText('#hotErr')) && await p.locator('#fQuitarHotel').isVisible(), `${D}: con PIN de creador equivocado no quita nada (se envía solo al completar 4 dígitos)`);
    await p.evaluate(() => { dlg.close() }); await p.evaluate(id => ACT.pinTemp({ dataset: { hid: id } }), dos); await p.waitForTimeout(300); await p.locator('#dlg [name=pin]').pressSequentially('5927', { delay: 20 }); await p.waitForTimeout(400); ok(/4829/.test(await p.innerText('#dlg .usr-cred')), `${D}: con su PIN genera un PIN temporal para el cliente (sin Enter)`);
    // el cliente (administrador) usa ese PIN
    await p.evaluate(() => { S.me.plataforma = false; window.__MOCK.creador = false }); await p.evaluate(id => ACT.quitarHotel({ dataset: { hid: id } }), dos); await p.waitForTimeout(300);
    await p.fill('#dlg [name=pin]', '0000'); await p.waitForTimeout(300);
    ok(/PIN incorrecto · quedan 4 intentos/.test(await p.innerText('#hotErr')), `${D}: un PIN equivocado no quita el hotel y cuenta el intento`);
    await p.fill('#dlg [name=pin]', '4829'); await p.waitForTimeout(600);
    ok(await p.evaluate(() => !__db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo && !D().hoteles.some(h => h.nombre === 'Hotel Real Dos') && __db.hoteles.length === 2), `${D}: con el PIN del cliente el hotel se quita (queda inactivo, no se borra)`);
    // el creador quita con su PIN fijo
    await p.evaluate(() => { __db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo = true; S.me.plataforma = true; window.__MOCK.creador = true; return cargarHoteles() }); await p.waitForTimeout(200);
    await p.evaluate(id => ACT.quitarHotel({ dataset: { hid: id } }), dos); await p.waitForTimeout(300); await p.fill('#dlg [name=pin]', '5927'); await p.waitForTimeout(600);
    ok(await p.evaluate(() => !__db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo), `${D}: el creador quita un hotel con su PIN fijo`);
    // PIN temporal desde la tarjeta del hotel (como la contraseña temporal)
    await p.evaluate(() => { __db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo = true; S.me.plataforma = true; window.__MOCK.creador = true; return cargarHoteles().then(() => ir('gestion')) }); await p.waitForTimeout(300);
    ok(await p.locator('[data-act=pinTemp]').count() === 2, `${D}: el creador ve «PIN temporal» en cada hotel`);
    await p.evaluate(id => ACT.pinTemp({ dataset: { hid: id } }), dos); await p.waitForTimeout(300); await p.fill('#dlg [name=pin]', '5927'); await p.waitForTimeout(400);
    ok(/4829/.test(await p.innerText('#dlg .usr-cred')) && await p.locator('#dlg [data-act=usrCopiar]').isVisible(), `${D}: genera el PIN temporal y lo muestra con «Copiar mensaje», igual que la contraseña temporal`);
    await p.evaluate(() => { dlg.close(); S.me.plataforma = false; window.__MOCK.creador = false; ir('gestion') }); await p.waitForTimeout(200);
    ok(await p.locator('[data-act=pinTemp]').count() === 0, `${D}: el cliente no ve «PIN temporal»`);
    await p.evaluate(id => ACT.quitarHotel({ dataset: { hid: id } }), dos); await p.waitForTimeout(300); await p.locator('#dlg [name=pin]').pressSequentially('4829', { delay: 20 }); await p.waitForTimeout(600);
    ok(await p.evaluate(() => !__db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo), `${D}: el cliente quita el hotel con ese PIN temporal al completar los 4 dígitos (sin Enter)`);
    // H13: el creador escribe su PIN fijo en la sesión del cliente
    await p.evaluate(() => { __db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo = true; S.me.plataforma = false; window.__MOCK.creador = false; return cargarHoteles() }); await p.waitForTimeout(200);
    await p.evaluate(id => ACT.quitarHotel({ dataset: { hid: id } }), dos); await p.waitForTimeout(300);
    ok((await p.getAttribute('#dlg [name=pin]', 'type')) === 'password' && (await p.getAttribute('#dlg [name=pin]', 'maxlength')) === '8', `${D}: en la sesión del cliente el campo acepta el PIN del creador (oculto, hasta 8 dígitos)`);
    await p.fill('#dlg [name=pin]', '5927'); await p.waitForTimeout(600);
    ok(await p.evaluate(() => !__db.hoteles.find(h => h.nombre === 'Hotel Real Dos').activo), `${D}: con el PIN del creador escrito en la sesión del cliente se quita el hotel`);
    // v547: usuarios (creador): nombre arriba, usuario abajo, restablecer contraseña
    await p.evaluate(() => { dlg.open && dlg.close(); ir('gestion', 'usuarios') }); await p.waitForTimeout(300);
    ok(/administra el creador/.test(await p.innerText('main')), `${D}: el administrador del hotel no ve cuentas ajenas (solo el creador)`);
    await p.evaluate(() => { S.me.plataforma = true; window.__MOCK.creador = true; ir('gestion', 'usuarios') }); await p.waitForTimeout(400);
    const it = await p.innerText('#usrLista');
    ok(/Juan Pérez/.test(it) && /Usuario: adminhoteldelrio/.test(it) && /Propietario · Administrador/.test(it) && !/planes\.sistegua/.test(it), `${D}: el creador ve nombre arriba, «Usuario: …» abajo y roles`);
    await p.locator('[data-act=usrClave]').first().click(); await p.waitForTimeout(150); ok(/Restablecer la contraseña/.test(await p.innerText('#dlg')), `${D}: restablecer pide confirmación dentro de Nexa`);
    await p.click('#dlg [data-act=usrClaveOk]'); await p.waitForTimeout(400);
    ok(/Kp7xQm2vRt/.test(await p.innerText('#dlg')) && /adminhoteldelrio/.test(await p.innerText('#dlg .usr-cred')) && (await p.evaluate(() => window.__fn[1].accion + '|' + window.__fn[1].user)) === 'restablecer|u-a', `${D}: muestra usuario y contraseña temporal una vez (core-accesos «restablecer»)`);
    await p.evaluate(() => { window.__MOCK.sinMfa = true; dlg.close(); ACT.usrClave({ dataset: { u: 'u-b' } }) }); await p.waitForTimeout(150); await p.click('#dlg [data-act=usrClaveOk]'); await p.waitForTimeout(400);
    ok(/verificación en dos pasos/.test(await p.innerText('#hotErr')), `${D}: sin verificación en dos pasos explica qué hacer`);
    await p.evaluate(() => { window.__MOCK.sinMfa = false; dlg.open && dlg.close() });
    await p.evaluate(() => { window.__pinC = null; S.me.plataforma = false; window.__MOCK.creador = false });
    // v548: hotel único de su empresa se puede quitar (con aviso) y cada hotel muestra su empresa
    await p.evaluate(() => { dlg.open && dlg.close(); const hs = D().hoteles; hs.forEach(h => h.empNombre = 'Hotel Del Río PR'); hs.push({ id: 'h999', dbid: 999, empresa: 'E9', empNombre: 'Empresa NEXA', nombre: 'HOTEL DEL RÍO', ciudad: 'Sacapulas', rol: hs[0].rol }); ir('gestion', 'hoteles') }); await p.waitForTimeout(300);
    const g = await p.innerText('main'); ok(/Empresa NEXA/.test(g) && /Hotel Del Río PR/.test(g), `${D}: con varias empresas, cada hotel muestra a cuál pertenece`);
    await p.evaluate(() => ACT.editarHotel({ dataset: { hid: D().hoteles.find(h => h.empresa === 'E9').id } })); await p.waitForTimeout(200);
    ok(await p.locator('#dlg [data-act=quitarHotel]').isVisible() && /único hotel de su empresa/.test(await p.innerText('#dlg')), `${D}: el único hotel de una empresa también se puede quitar, con aviso`);
    await p.evaluate(() => { dlg.close(); D().hoteles = D().hoteles.filter(h => h.id !== 'h999') });
    // v549: la empresa sin hotel se muestra al creador como «Hoteles · acceso admin» (sin el nombre de la empresa)
    await p.evaluate(async () => { S.me.plataforma = true; S.real.emps = [...S.real.emps, { id: 'E8', nombre: 'Nexa Sistegua PA', roles: ['hotel.administrador'], modulos: [{ modulo: 'hotel' }] }]; await cargarHoteles(); ir('gestion', 'hoteles') }); await p.waitForTimeout(300);
    const ga = await p.innerText('main'); ok(/Hoteles · acceso admin/.test(ga) && !/Nexa Sistegua PA/.test(ga), `${D}: el creador ve «Hoteles · acceso admin» en lugar de la empresa vacía`);
    await p.evaluate(async () => { S.me.plataforma = false; await cargarHoteles() }); ok(await p.evaluate(() => D().hoteles.some(h => h.virtual && h.nombre === 'Nexa Sistegua PA')), `${D}: a quien no es creador se le sigue mostrando el nombre de la empresa`);
    await p.evaluate(async () => { S.real.emps = S.real.emps.filter(e => e.id !== 'E8'); await cargarHoteles() });
    ok(!errs.length, `${D}: sin errores de JavaScript ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'HOTELES Y TIPOS OK'); process.exit(fallos ? 1 : 0);
})();
