/* Hotel v639 · editar la reservación (Carlos 14-dic-2026): la ficha trae «Cerrar · Editar · Cancelar reservación»; Editar abre
   el mismo panel lleno, con − / + noches, fechas «Llega/Sale» con el calendario del navegador, recuadro «Cambios», «Total a cobrar»
   fijo y grande, sobrante si abona de más, hora con a. m./p. m. El calendario dice HOY + día y el mes arriba de las fechas.
   Uso: node pruebas/hotel/interfaz/reserva_editar.cjs [carpeta-capturas] */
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
    if (real) await p.evaluate(async () => { if (!D().cajas[S.hotel].abierta) { await S.sb.schema('hot').from('cajas').insert({ empresa_id: 'E1', hotel_id: hAct().dbid, fondo: 0, abierta_en: new Date().toISOString() }); await recargar() } });
    if (real) await p.evaluate(async () => { const db = window.__db, h = db.habitaciones.find(x => x.id !== db.reservas[0].habitacion_id), pn = sumar(HOY, 3); await S.sb.schema('hot').from('reservas').insert({ empresa_id: 'E1', hotel_id: hAct().dbid, codigo: 'R-00009', huesped_id: db.huespedes[0].id, habitacion_id: h.id, primera_noche: pn, ultima_noche: sumar(pn, 1), adultos: 1, ninos: 0, estado: 'confirmada', total_hospedaje: 500 }); await recargar() });
    await p.evaluate(() => ir('reservaciones')); await p.waitForTimeout(250);
    const cab = await p.evaluate(m => { const c = document.querySelector((m ? '.cal-movil' : '.cal-wrap') + ' .cal-hoyt'); return c && c.offsetParent ? c.parentElement.innerText : '' }, movil);
    ok(/HOY/.test(cab) && /\b(lu|ma|mi|ju|vi|sá|do)\b/i.test(cab), `${D}: el calendario dice HOY y el día (${cab.replace(/\s+/g, ' ')})`);
    ok(await p.evaluate(m => [...document.querySelectorAll((m ? '.cal-movil' : '.cal-wrap') + ' .cal-mes')].some(x => x.offsetParent && /\d{4}/.test(x.innerText)), movil), `${D}: el mes y el año arriba de las fechas`);
    ok(await p.evaluate(() => [...document.querySelectorAll('.cal-ir, #fdm')].some(x => x.offsetParent)), `${D}: botón de calendario para ir a cualquier fecha`);
    // reservación libre para extender una noche
    const rid = await p.evaluate(() => { const r = D().reservas.find(r => ['confirmada', 'tentativa'].includes(r.estado) && !r.grupo && r.pn > HOY && libre(r.hab, sumar(r.un, 1), sumar(r.un, 1), r.id) && ((D().tipos.find(t => t.id === habDe(r.hab).tipo) || { cap: 9 }).cap) >= (r.adultos || 1) + (r.ninos || 0)); return r && r.id });
    ok(!!rid, `${D}: hay una reservación para editar`);
    if (!rid) { await ctx.close(); continue }
    await p.evaluate(id => fichaRes(id), rid); await p.waitForTimeout(200);
    const orden = await p.evaluate(() => [...document.querySelectorAll('#dlg .dlg-pie button, #dlg .pie button, #dlg footer button')].filter(x => x.offsetParent).map(x => x.innerText.trim()));
    const iC = orden.indexOf('Cerrar'), iE = orden.indexOf('Editar'), iX = orden.findIndex(t => /Cancelar reserv/.test(t));
    ok(iC >= 0 && iE > iC && (iX < 0 || iX > iE), `${D}: orden Cerrar · Editar · Cancelar (${orden.join(' · ')})`);
    if (CAP) await p.screenshot({ path: `${CAP}/${K}-ficha.png` });
    await p.evaluate(() => $('#dlg [data-paso=editar]').click()); await p.waitForTimeout(350);
    ok(await p.locator('#resPanel').isVisible() && /Editar/.test(await p.locator('#resPanel .ci-cab h2').innerText()), `${D}: Editar abre el panel con el título «Editar»`);
    ok(await p.evaluate(() => $('#resPanel [name=hun]').readOnly), `${D}: el huésped queda fijo (sus datos se corrigen con su «Editar»)`);
    ok(await p.evaluate(() => $('#resPanel .ci-ok').disabled), `${D}: sin cambios no se puede guardar`);
    const o = await p.evaluate(id => { const r = D().reservas.find(x => x.id === id); return { pn: r.pn, un: r.un, tot: hosp(r), pag: pagos(r) } }, rid);
    await p.evaluate(() => $('#resPanel [data-nn="1"]').click()); await p.waitForTimeout(250);
    ok(/3 noches|\d+ noches/.test(await p.locator('#resPanel .rp-noches').innerText()) && /Sale/.test(await p.locator('#rpCam').innerText()), `${D}: + agrega una noche y sale en «Cambios»`);
    const tot = await p.evaluate(() => Number($('#fRes').dataset.tot));
    await p.fill('#resPanel [name=ant]', String(tot + 100)); await p.waitForTimeout(200);
    ok(/Sobrante/.test(await p.locator('#antPct').innerText()) && /sobrante/i.test(await p.locator('#resTot').innerText()), `${D}: si abona de más dice «Sobrante»`);
    ok(/Total a cobrar/.test(await p.locator('#resTot').innerText()) && await p.locator('#resPanel .rp-tt').isVisible(), `${D}: «Total a cobrar» fijo abajo`);
    await p.evaluate(() => { const w = $('#fRes .rp-hora'); w.querySelector('[data-hh]').value = '3'; w.querySelector('[data-hh]').dispatchEvent(new Event('change', { bubbles: true })); const pm = w.querySelector('[data-ap="pm"]'); if (pm) pm.click() }); await p.waitForTimeout(150);
    ok(await p.evaluate(() => $('#fRes').hll.value) === '15:00', `${D}: 3 p. m. se guarda como 15:00`);
    if (CAP) await p.screenshot({ path: `${CAP}/${K}-panel.png` });
    await p.evaluate(() => $('#resPanel .ci-ok').click()); await p.waitForTimeout(real ? 1000 : 400);
    const r = await p.evaluate(id => { const r = D().reservas.find(x => x.id === id); return { un: r.un, pn: r.pn, tot: hosp(r), pag: pagos(r), hora: r.hora } }, rid);
    ok(r.pn === o.pn && r.un > o.un, `${D}: se guarda la salida nueva (${o.un} → ${r.un})`);
    ok(Math.abs(r.pag - r.tot) < 0.01, `${D}: lo abonado queda igual al total (sin contar el sobrante) (${r.pag} / ${r.tot})`);
    ok(!(await p.locator('#resPanel').count()) && !(await p.evaluate(() => S.rsel)), `${D}: el panel se cierra al guardar`);
    ok(!errs.length, `${D}: sin errores de página ${errs.join(' | ')}`);
    await ctx.close()
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'EDITAR RESERVACIÓN OK'); process.exit(fallos ? 1 : 0)
})();
