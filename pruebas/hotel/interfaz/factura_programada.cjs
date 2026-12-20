/* Hotel v663 · factura programada (Carlos 15-dic-2026): interruptores «Certificación programada» y «Enviar por WhatsApp al certificar» en Configuración (H26 hot.politicas),
   la ficha de la reservación muestra cuándo se certifica y deja cambiar la fecha y hora o quitarla, Caja → Facturas lista las programadas, y los teléfonos se escriben «4226 5795».
   Uso: node pruebas/hotel/interfaz/factura_programada.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const oscuro of [false, true]) for (const movil of [false, true]) {
    const D = (movil ? 'celular' : 'PC') + (oscuro ? ' oscuro' : ''), K = (movil ? 'cel' : 'pc') + (oscuro ? '-oscuro' : '');
    const ctx = await b.newContext({ ...(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 900 } }), deviceScaleFactor: CAP ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light' }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.addInitScript(() => { window.__MOCK = {} }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await p.goto(`http://127.0.0.1:${port}/hotel.html`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(300);
    // Configuración: interruptores
    await p.evaluate(() => { S.tab.gestion = 'config'; ir('gestion') }); await p.waitForTimeout(250);
    ok(await p.locator('#cfgProg').count() === 1 && !(await p.locator('#cfgProg').isChecked()), `${D}: «Certificación programada» en Configuración, apagada por omisión`);
    ok(await p.locator('#cfgProgWaL').isHidden(), `${D}: «Enviar por WhatsApp al certificar» oculto mientras está apagada`);
    await p.evaluate(() => $('#cfgProg').click()); await p.waitForTimeout(400);
    const pol = await p.evaluate(() => (window.__db.politicas[0] || {}));
    ok(pol.fac_programada === true && (await p.evaluate(() => D().config.prog)) === true, `${D}: al encenderla se guarda en hot.politicas`);
    ok(await p.locator('#cfgProgWaL').isVisible() && await p.locator('#cfgProgWa').isChecked(), `${D}: aparece «Enviar por WhatsApp al certificar», encendido`);
    if (CAP) await p.screenshot({ path: `${CAP}/${K}-ajustes.png` });
    await p.evaluate(() => $('#cfgProgWa').click()); await p.waitForTimeout(300);
    ok((await p.evaluate(() => window.__db.politicas[0].fac_prog_whatsapp)) === false, `${D}: el de WhatsApp también se guarda`);
    await p.evaluate(() => $('#cfgProgWa').click()); await p.waitForTimeout(300);
    // ficha: programada (la crea el servidor al encender; aquí se simula la fila)
    const rid = await p.evaluate(() => { const r = resH().find(x => ['confirmada', 'en_casa'].includes(x.estado)); const c = new Date(`${salida(r)}T12:00:00`); window.__db.fel_programadas.push({ id: 901, empresa_id: 'E1', hotel_id: hAct().dbid, reserva_id: r.id, cuando: c.toISOString(), manual: false, estado: 'programada', error: null, resultado: null, telefono: null, whatsapp: null }); return r.id });
    await p.evaluate(() => { const h = hues(resH().find(x => ['confirmada', 'en_casa'].includes(x.estado)).huesped); h.tel = '42265795' });
    await p.evaluate(id => fichaRes(id), rid); await p.waitForTimeout(400);
    const t = await p.locator('#facProg').innerText();
    ok(/Factura programada · \S+ \d+ \S+, 12:00 p\. m\./.test(t), `${D}: la ficha dice cuándo se certifica (${t.split('\n')[0]})`);
    ok(/Se certifica sola y se envía por WhatsApp al 4226 5795/.test(t), `${D}: y que se envía por WhatsApp al 4226 5795`);
    ok(/4226 5795/.test(await p.locator('#facFicha .fac-ftab').innerText()), `${D}: el Tel. WhatsApp se muestra con espacio`);
    if (CAP) await p.screenshot({ path: `${CAP}/${K}-ficha.png` });
    ok((await p.locator('[data-act=progGuardar]').innerText()).trim() === 'Guardar', `${D}: el botón dice «Guardar»`);
    ok(await p.locator('#progF option').first().innerText().then(t => /^Hoy · /.test(t)) && await p.locator('#progF option', { hasText: '(salida)' }).count() === 1, `${D}: el día se elige de una lista (Hoy… y la salida marcada)`);
    ok((await p.inputValue('#progF')) === await p.evaluate(() => ymdL(new Date())), `${D}: el día empieza en hoy`);
    await p.selectOption('#progF', await p.evaluate(() => ymdL(new Date()))); await p.selectOption('#progHr', '5'); await p.selectOption('#progMi', '40'); await p.selectOption('#progAp', '1'); await p.evaluate(() => $('[data-act=progGuardar]').click()); await p.waitForTimeout(400);
    const row = await p.evaluate(() => window.__db.fel_programadas[0]);
    ok(row.manual === true && new Date(row.cuando).getHours() === 17 && new Date(row.cuando).getMinutes() === 40, `${D}: «Cambiar» guarda la nueva hora (5:40 p. m.) como manual`);
    ok(await p.locator('#facProg .prog-c.guardado').count() === 1 && /✓ Guardado/.test(await p.locator('#facProg').innerText()) && (await p.locator('[data-act=progGuardar]').innerText()).trim() === 'Guardado ✓', `${D}: al guardar se pone verde con «✓ Guardado»`);
    if (CAP) await p.screenshot({ path: `${CAP}/${K}-guardado.png` });
    const tx = await p.locator('#facProg').innerText(); ok(/5:40 p\. m\./.test(tx), `${D}: la ficha muestra la hora nueva (${tx.split('\n')[0]})`);
    await p.evaluate(() => $('[data-act=progQuitar]').click()); await p.waitForTimeout(400);
    ok((await p.evaluate(() => window.__db.fel_programadas[0].estado)) === 'quitada' && /Sin factura programada/.test(await p.locator('#facProg').innerText()), `${D}: «Quitar» la deja sin programar`);
    await p.evaluate(() => $('[data-act=progGuardar]').click()); await p.waitForTimeout(400);
    ok((await p.evaluate(() => window.__db.fel_programadas[0].estado)) === 'programada', `${D}: «Programar» la vuelve a programar`);
    // teléfono con espacio al escribir
    await p.evaluate(() => $('[data-act=facFEdit]').click()); await p.waitForTimeout(200);
    await p.evaluate(() => { $('#fFacF [name=ftel]').value = '' }); await p.type('#fFacF [name=ftel]', '55512345');
    { const v = await p.inputValue('#fFacF [name=ftel]'); ok(v === '5551 2345', `${D}: al escribir el teléfono queda «5551 2345» (${v})`) }
    await p.evaluate(() => { $('#fFacF [name=ftel]').value = '' }); await p.type('#fFacF [name=ftel]', '+50255512345');
    ok((await p.inputValue('#fFacF [name=ftel]')) === '+50255512345', `${D}: con código de país se deja como se escribe`);
    // v664 · NIT ya guardado sin nombre: al abrir «Editar» se busca solo; si aún falta, se busca al guardar
    await p.evaluate(id => { window.__MOCK.felHotel = true; const h = hues(D().reservas.find(x => x.id === id).huesped); h.nit = '4389174'; h.nitn = ''; fichaRes(id) }, rid); await p.waitForTimeout(300);
    await p.evaluate(() => $('[data-act=facFEdit]').click()); await p.waitForTimeout(1300);
    ok((await p.inputValue('#fFacF [name=fnn]')) === 'EMPRESA REAL, S.A.' && await p.locator('#fFacF .fac-fnom').isVisible(), `${D}: NIT guardado sin nombre: al abrir Editar trae el nombre de la SAT`);
    await p.evaluate(() => { $('#fFacF [name=fnn]').value = ''; $('#fFacF [type=submit]').click() }); await p.waitForTimeout(600);
    { const h = await p.evaluate(id => hues(D().reservas.find(x => x.id === id).huesped).nitn, rid); ok(h === 'EMPRESA REAL, S.A.', `${D}: al guardar sin nombre lo busca y lo guarda (${h})`) }
    await p.evaluate(() => { try { dlg.close() } catch (e) { } });
    // Caja → Facturas: lista de programadas
    await p.evaluate(() => { window.__db.fel_programadas.push({ id: 902, empresa_id: 'E1', hotel_id: hAct().dbid, reserva_id: resH()[0].id, cuando: new Date(Date.now() - 3600e3).toISOString(), manual: false, estado: 'certificada', error: null, resultado: { numero: '1234', serie: 'A1', whatsapp: { telefono: '+502 4226 5795' } }, telefono: null, whatsapp: null }); S.tab.caja = 'fel'; ir('caja') }); await p.waitForTimeout(600);
    const lt = await p.locator('.prog-tab').innerText().catch(() => '');
    ok(/Cuándo/.test(lt) && /Programada|Espera pago/.test(lt) && /Certificada No\. 1234 ✓/.test(lt) && /WhatsApp ✓/.test(lt), `${D}: Caja → Facturas lista las programadas con su estado`);
    if (CAP) await p.screenshot({ path: `${CAP}/${K}-caja.png` });
    ok(!errs.length, `${D}: sin errores de JavaScript ${errs.join(' | ')}`);
    await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `FALLARON ${fallos}` : 'HOTEL v663 FACTURA PROGRAMADA OK'); process.exit(fallos ? 1 : 0);
})();
