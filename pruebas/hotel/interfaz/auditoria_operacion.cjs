/* Hotel v575 · mejoras de la auditoría de operación (8-dic-2026): habitaciones con dos estados y filtros, caja por urgencia y arqueo,
   check-out desglosado con factura, cierre del día (H21), canal y hora de llegada, semana en el celular, reportes con lo ya reservado.
   Demo y modo real simulado (mock_sb.js), con H21 y sin H21. Uso: node pruebas/hotel/interfaz/auditoria_operacion.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) for (const modo of ['demo', 'real', 'real sin H21']) {
    const real = modo !== 'demo', D = (movil ? 'celular' : 'PC') + ' ' + modo;
    const ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAP ? 2 : 1 } : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: CAP ? 2 : 1 }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    if (real) { await p.addInitScript(m => { window.__MOCK = m }, modo === 'real sin H21' ? { sinH21: true } : {}); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.goto(`http://127.0.0.1:${port}/hotel.html`) }
    else await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(400);
    // --- Inicio: tablero del turno ---
    await p.evaluate(() => ir('inicio')); const ini = await p.innerText('#main');
    ok(/Llegadas/.test(ini) && /Salidas/.test(ini) && /Ocupación esta noche/.test(ini) && /Pendientes del turno/.test(ini), `${D}: Inicio muestra el tablero del turno`);
    ok(!/Nuevo/.test(ini), `${D}: sin etiquetas «Nuevo»`);
    // --- Habitaciones: dos estados y filtros con conteo ---
    await p.evaluate(() => ir('habitaciones')); await p.waitForTimeout(150);
    ok(await p.locator('.hab-chips [data-foc=todas]').count() === 1 && await p.locator('.hab .hab-tags').count() > 0, `${D}: Habitaciones tiene filtros con conteo y etiquetas`);
    const cuentas = await p.evaluate(() => { const o = {}; habsH().forEach(h => { const k = ocupHab(h); o[k] = (o[k] || 0) + 1 }); return o });
    if (cuentas.encasa) { await p.click('.hab-chips [data-foc=encasa]'); await p.waitForTimeout(100); ok(await p.locator('.hab-grid .hab').count() === cuentas.encasa, `${D}: «En casa» filtra ${cuentas.encasa} habitaciones`); await p.click('.hab-chips [data-foc=encasa]') }
    ok(await p.evaluate(() => { const h = habsH()[0], e = h.estado; h.estado = 'limpieza'; const a = limpHab(h); h.estado = 'mantenimiento'; const m = limpHab(h); h.estado = e; return a === 'limpiar' && m === 'mant' }), `${D}: limpieza y mantenimiento se leen aparte de la ocupación`);
    ok(await p.locator('details.mas-filtros').count() === 1, `${D}: fecha, tipo y módulo quedan en «Más filtros»`);
    // reserva que sale hoy (para caja, check-out y cierre)
    const rid = await p.evaluate(() => { let r = resH().find(r => r.estado === 'en_casa' && salida(r) <= HOY); if (!r) { r = resH().find(r => r.estado === 'en_casa'); if (r) { r.un = sumar(HOY, -1); if (r.pn > r.un) r.pn = r.un } } return r ? r.id : null });
    if (rid != null) {
      await p.evaluate(() => ir('habitaciones')); ok(/Sale hoy/.test(await p.innerText('#habCuerpo')), `${D}: la que sale hoy se marca «Sale hoy»`);
      // --- Caja: por urgencia ---
      const abierta = await p.evaluate(() => (D().cajas[S.hotel] || {}).abierta);
      if (abierta) { await p.evaluate(() => ir('caja')); const cj = await p.innerText('#main'); ok(/Saldos por cobrar/.test(cj) && (/Sale hoy/.test(cj) || /No hay saldos/.test(cj)), `${D}: Caja agrupa los saldos por urgencia`);
        await p.evaluate(() => ACT.cerrarCaja()); await p.waitForSelector('#fCie details.arqueo'); await p.evaluate(() => $('#fCie details.arqueo').open = true);
        await p.fill('#fCie [data-den="200"]', '2'); await p.fill('#fCie [data-den="20"]', '3'); await p.fill('#fCie [data-mon]', '0.50'); await p.waitForTimeout(50);
        ok(await p.inputValue('#fCie [name=c]') === '460.50', `${D}: el arqueo por billete suma solo (Q 460.50)`); await p.evaluate(() => dlg.close()) }
      // --- Check-out desglosado ---
      await p.evaluate(id => checkout(id), rid); await p.waitForTimeout(real ? 400 : 100); const co = await p.innerText('#dlg');
      ok(/Cuenta de la estadía/.test(co) && /noches? ×/.test(co) && /Factura/.test(co) && /Por limpiar/.test(co), `${D}: el check-out desglosa la cuenta, la factura y avisa «Por limpiar»`);
      ok(!/Nuevo/.test(co), `${D}: check-out sin «Nuevo»`); await p.evaluate(() => dlg.close());
    }
    // --- Cierre del día ---
    await p.evaluate(() => ir('cierre')); await p.waitForTimeout(250); let ci = await p.innerText('#main');
    ok(/Cierre del día/.test(ci) && /Antes de cerrar/.test(ci) && /Resumen del día/.test(ci), `${D}: la pantalla Cierre del día existe`);
    const pend = await p.evaluate(() => resH().filter(r => r.estado === 'en_casa' && salida(r) <= HOY).length + resH().filter(r => ['confirmada', 'tentativa'].includes(r.estado) && r.pn <= HOY).length);
    ok(await p.locator('[data-act=cerrarDia]').isDisabled() === (pend > 0), `${D}: «Cerrar el día» ${pend ? 'espera a que se resuelvan salidas y llegadas' : 'está disponible'}`);
    const ln = await p.evaluate(() => { const r = resH().find(r => ['confirmada', 'tentativa'].includes(r.estado) && r.pn <= HOY); return r ? r.id : null });
    if (ln != null) { await p.click(`[data-act=noShow][data-id="${ln}"]`); await p.waitForTimeout(100); ok(await p.evaluate(() => $('#fCan [name=mo]').value) === 'no_show', `${D}: «No show» abre la cancelación con el motivo ya elegido`); await p.evaluate(() => dlg.close()) }
    // resolver todo para poder cerrar
    await p.evaluate(() => { resH().forEach(r => { if (r.estado === 'en_casa' && salida(r) <= HOY) r.estado = 'salida'; if (['confirmada', 'tentativa'].includes(r.estado) && r.pn <= HOY) r.estado = 'en_casa' }); S.cierreK = null; ir('cierre') }); await p.waitForTimeout(250);
    await p.click('[data-act=cerrarDia]'); await p.waitForTimeout(400); ci = await p.innerText('#main');
    if (modo === 'real sin H21') ok(/todavía no está activado/.test(ci), `${D}: sin H21 avisa que el cierre no está activado (no rompe)`);
    else { ok(/Día cerrado/.test(ci) && !(await p.locator('[data-act=cerrarDia]').count()), `${D}: el día queda cerrado y el resumen guardado`);
      if (real) ok(await p.evaluate(() => window.__db.cierres_dia.length === 1 && window.__db.cierres_dia[0].fecha === HOY && typeof window.__db.cierres_dia[0].resumen.ocupacion === 'number'), `${D}: se guarda en hot.cierres_dia con su resumen`) }
    // --- Nueva reservación: canal y hora de llegada ---
    await p.evaluate(() => { ir('reservaciones'); nuevaRes() }); await p.waitForTimeout(200);
    ok(await p.locator('#fRes [name=ori] option').count() === 7 && await p.locator('#fRes [name=hll]').count() === 1, `${D}: la reservación pide canal y hora estimada de llegada`);
    if (real) { const h = await p.evaluate(() => { const l = libresEn(sumar(HOY, 20), sumar(HOY, 21), 1); return l[0] && l[0].id }); await p.evaluate(h => { dlg.close(); nuevaRes(h, sumar(HOY, 20), sumar(HOY, 21)) }, h); await p.waitForTimeout(200);
      await p.evaluate(() => { const f = $('#fRes'); f.hun.value = 'Huésped Canal'; f.ori.value = 'whatsapp'; f.hll.value = '15:30'; f.est.value = 'tentativa'; resRecalc() }); await p.evaluate(() => $('#huSug').hidden = true);
      await p.click('#fRes [type=submit]'); await p.waitForTimeout(500);
      const ins = await p.evaluate(() => window.__db.reservas.find(r => r.primera_noche === sumar(HOY, 20)));
      if (modo === 'real') ok(ins && ins.origen === 'whatsapp' && ins.hora_llegada === '15:30', `${D}: se guardan canal (WhatsApp) y hora de llegada`);
      else ok(ins && ins.origen === undefined && ins.hora_llegada === undefined, `${D}: sin H21 la reservación se guarda sin mandar columnas nuevas`) }
    // --- Reservaciones en el celular: la semana ---
    await p.evaluate(() => { if (dlg.open) dlg.close(); ir('reservaciones') }); await p.waitForTimeout(150);
    if (movil) ok(await p.locator('.cal-movil .cal7 .cal-head .cal-d').count() === 7 && await p.locator('.cal7-libres .chip-f').count() > 0, `${D}: el celular ve 7 noches y las libres por tipo`);
    if (movil && CAP && modo !== 'real sin H21') await p.screenshot({ path: path.join(CAP, `reservas-${modo}-celular.png`), fullPage: true });
    // --- Reportes ---
    await p.evaluate(() => ir('reportes')); await p.waitForTimeout(real ? 600 : 150); const rp = await p.innerText('#main');
    ok(/Ya reservado/.test(rp) && /De dónde vienen las reservas/.test(rp) && !/pendiente de aprobación/.test(rp), `${D}: Reportes con lo ya reservado y canales, sin el texto viejo`);
    if (CAP && modo === 'demo') for (const v of ['inicio', 'habitaciones', 'caja', 'cierre', 'reportes']) { await p.evaluate(v => ir(v), v); await p.waitForTimeout(150); await p.screenshot({ path: path.join(CAP, `${v}-${movil ? 'celular' : 'pc'}.png`), fullPage: true }) }
    ok(!errs.length, `${D}: sin errores de JavaScript ${errs.join(' | ')}`); await ctx.close()
  }
  await b.close(); srv.close(); console.log(fallos ? `FALLOS: ${fallos}` : 'AUDITORÍA DE OPERACIÓN OK'); process.exit(fallos ? 1 : 0)
})();
