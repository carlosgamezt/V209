/* Hotel v640 · facturación y WhatsApp en la reservación (Carlos 14-dic-2026): la ficha trae «Facturación» (NIT o DPI, a nombre de, correo, Tel. de WhatsApp) editable ahí mismo
   (se guarda en el huésped), interruptor «Enviar factura por WhatsApp» por reservación (H23: hot.reservas.fac_whatsapp), buscador de reservaciones con botón directo a Check-in,
   concepto de la factura con habitación, tipo, noches, fechas y precio por noche, y casilla de WhatsApp en el cobro. Uso: node pruebas/hotel/interfaz/factura_whatsapp.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const oscuro of [false, true]) for (const movil of [false, true]) for (const modo of ['demo', 'real']) {
    if (oscuro && modo === 'real') continue;
    const real = modo === 'real', D = (movil ? 'celular' : 'PC') + ' ' + modo + (oscuro ? ' oscuro' : ''), K = (movil ? 'cel' : 'pc') + '-' + modo + (oscuro ? '-oscuro' : '');
    const ctx = await b.newContext({ ...(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 900 } }), deviceScaleFactor: CAP ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light' }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    if (real) { await p.addInitScript(() => { window.__MOCK = {} }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.goto(`http://127.0.0.1:${port}/hotel.html`) }
    else await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(300);
    if (real) await p.evaluate(async () => { const db = window.__db; if (!D().cajas[S.hotel].abierta) await S.sb.schema('hot').from('cajas').insert({ empresa_id: 'E1', hotel_id: hAct().dbid, fondo: 0, abierta_en: new Date().toISOString() });
      const h = db.habitaciones.find(x => x.id !== db.reservas[0].habitacion_id); await S.sb.schema('hot').from('reservas').insert({ empresa_id: 'E1', hotel_id: hAct().dbid, codigo: 'R-00031', huesped_id: db.huespedes[0].id, habitacion_id: h.id, primera_noche: HOY, ultima_noche: sumar(HOY, 2), adultos: 1, ninos: 0, estado: 'confirmada', total_hospedaje: 600 }); await recargar() });
    await p.evaluate(() => ir('reservaciones')); await p.waitForTimeout(250);
    // buscador
    const r0 = await p.evaluate(() => { const r = resH().find(x => ['tentativa', 'confirmada'].includes(x.estado) && x.pn <= HOY && x.un >= HOY) || resH().find(x => ['tentativa', 'confirmada'].includes(x.estado)); return { id: r.id, nom: nomRes(r), cod: r.codigo, hoy: r.pn <= HOY } });
    ok(await p.locator('#resQ').isVisible(), `${D}: barra «Buscar reservación» en Reservaciones`);
    await p.fill('#resQ', r0.nom.split(' ')[0].toLowerCase()); await p.waitForTimeout(150);
    ok(await p.evaluate(c => [...document.querySelectorAll('#resQr .res-qd')].some(x => x.innerText.includes(c)), r0.cod), `${D}: la búsqueda por nombre encuentra ${r0.cod}`);
    await p.fill('#resQ', r0.cod.toLowerCase()); await p.waitForTimeout(150);
    ok(await p.locator('#resQr .res-qd').count() >= 1, `${D}: también por código`);
    if (r0.hoy) { ok(await p.locator(`#resQr [data-paso=in][data-res="${r0.id}"]`).isVisible(), `${D}: llega hoy: botón directo a Check-in`);
      await p.click(`#resQr [data-paso=in][data-res="${r0.id}"]`); await p.waitForTimeout(400);
      ok(await p.evaluate(() => !!document.querySelector('#fIn')), `${D}: abre el check-in de esa reservación`);
      if (real) ok(await p.evaluate(() => !!document.querySelector('#fIn [name=fwa]') && !!document.querySelector('#fIn [name=fwt]')), `${D}: el cobro trae «Enviar por WhatsApp» con el Tel.`);
      if (CAP) await p.screenshot({ path: `${CAP}/${K}-checkin.png` });
      await p.evaluate(() => { try { dlg.close() } catch (e) { } }); await p.waitForTimeout(150) }
    // ficha: Facturación
    const rid = await p.evaluate(() => resH().find(x => ['tentativa', 'confirmada'].includes(x.estado)).id);
    await p.evaluate(id => fichaRes(id), rid); await p.waitForTimeout(250);
    const fx = await p.locator('#facFicha').innerText();
    ok(/Facturación/.test(fx) && /NIT o DPI/.test(fx) && /A nombre de/.test(fx) && /Correo/.test(fx) && /Tel\. WhatsApp/.test(fx), `${D}: la ficha trae «Facturación» con NIT, nombre, correo y Tel.`);
    ok(await p.locator('#facWaSw').count() === 1, `${D}: interruptor «Enviar factura por WhatsApp»`);
    await p.evaluate(() => $('[data-act=facFEdit]').click()); await p.waitForTimeout(200);
    await p.fill('#fFacF [name=fnit]', '4389174'); await p.waitForTimeout(1300);
    if (real) await p.evaluate(() => { const t = $('#fFacF [name=fnn]'); t.readOnly = false; t.closest('.nit-nom').hidden = false; if (!t.value) t.value = 'SISTEMAS TECNICOS DE GUATEMALA, S.A.' });
    await p.fill('#fFacF [name=ftel]', '4011 2233'); await p.fill('#fFacF [name=fco]', 'factura@empresa.test');
    if (CAP) await p.screenshot({ path: `${CAP}/${K}-editar.png` });
    await p.evaluate(() => $('#fFacF [type=submit]').click()); await p.waitForTimeout(real ? 700 : 300);
    const g = await p.evaluate(id => { const r = D().reservas.find(x => x.id === id), h = hues(r.huesped), db = window.__db; const hd = db ? db.huespedes.find(x => x.id === r.huesped) : null; return { nit: h.nit, nn: h.nitn, tel: h.tel, co: h.correo, db: hd ? [hd.nit, hd.nit_nombre, hd.telefono, hd.correo] : null, txt: $('#facFicha').innerText } }, rid);
    ok(g.nit === '4389174' && g.tel === '4011 2233' && g.co === 'factura@empresa.test' && g.nn && /NIT 4389174/.test(g.txt), `${D}: guarda NIT, nombre, correo y Tel. y la ficha los muestra`);
    if (real) ok(g.db && g.db[0] === '4389174' && g.db[1] && g.db[2] === '4011 2233' && g.db[3] === 'factura@empresa.test', `${D}: quedan en hot.huespedes (${g.db && g.db.join(' · ')})`);
    const antes = await p.evaluate(() => $('#facWaSw').checked);
    await p.evaluate(() => $('#facWaSw').click()); await p.waitForTimeout(real ? 600 : 200);
    const w = await p.evaluate(id => { const r = D().reservas.find(x => x.id === id), db = window.__db; return [r.fw, db ? db.reservas.find(x => x.id === id).fac_whatsapp : null] }, rid);
    ok(w[0] === !antes && (!real || w[1] === !antes), `${D}: el interruptor se guarda en la reservación (${w.join(' · ')})`);
    if (CAP) await p.screenshot({ path: `${CAP}/${K}-ficha.png` });
    // concepto de la factura con el detalle
    const c = await p.evaluate(id => { const r = D().reservas.find(x => x.id === id); return [facConcepto(r, null, 0, false), facConcepto(r, [{ q: 100, d: r.pn }, { q: 200, d: sumar(r.pn, 1) }, { q: 300, d: sumar(r.pn, 2) }], 0, false)] }, rid);
    ok(/^Hospedaje Hab\. \S+ \S+ · \d+ noches? \(.+\)/.test(c[0]) && c[0].length <= 120, `${D}: concepto de toda la estadía (${c[0]})`);
    ok(/· 1 noche \(/.test(c[1]), `${D}: concepto por noches (${c[1]})`);
    // interruptor Limpieza en Gestión → Configuración
    await p.evaluate(() => { S.tab.gestion = 'config'; ir('gestion') }); await p.waitForTimeout(250);
    ok(await p.locator('#cfgLimp').count() === 1 && await p.locator('#cfgLimp').isChecked(), `${D}: Gestión trae el interruptor «Limpieza» encendido`);
    await p.evaluate(() => $('#cfgLimp').click()); await p.waitForTimeout(real ? 600 : 200);
    const L = await p.evaluate(() => [D().config.limpieza, window.__db ? (window.__db.politicas[0] || {}).limpieza : null, D().habs.filter(h => h.estado === 'limpieza').length]);
    ok(L[0] === false && (!real || L[1] === false) && L[2] === 0, `${D}: apagar Limpieza se guarda y ninguna habitación queda «Por limpiar» (${L.join(' · ')})`);
    await p.evaluate(() => ir('inicio')); await p.waitForTimeout(200);
    ok(!/Por limpiar/.test(await p.locator('main').innerText()), `${D}: con Limpieza apagada, Inicio no muestra «Por limpiar»`);
    await p.evaluate(() => ir('habitaciones')); await p.waitForTimeout(200);
    ok(!/Por limpiar/.test(await p.locator('main').innerText()), `${D}: ni Habitaciones`);
    await p.evaluate(() => { S.tab.gestion = 'config'; ir('gestion') }); await p.waitForTimeout(250);
    await p.evaluate(() => $('#cfgLimp').click()); await p.waitForTimeout(real ? 600 : 200);
    ok(await p.evaluate(() => D().config.limpieza === true && (!window.__db || window.__db.politicas[0].limpieza === true)), `${D}: se vuelve a encender`);
    ok(!errs.length, `${D}: sin errores de página ${errs.join(' | ')}`);
    await ctx.close()
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'FACTURACIÓN Y WHATSAPP OK'); process.exit(fallos ? 1 : 0)
})();
