/* Hotel H08: cobro en el check-in (efectivo, tarjeta, transferencia, depósito bancario y mixto; boleta, fecha y verificación; datos de la factura).
   Modo demostración (sin servidor) para la pantalla y una llamada real simulada para comprobar lo que se envía a hot.checkin_con_cobro / hot.registrar_cobro.
   Uso: node pruebas/hotel/interfaz/cobro_checkin.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2];
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAP ? 2 : 1 } : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: CAP ? 2 : 1 }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`); await p.waitForFunction(() => typeof ir === 'function' && S.demo && S.hotel); await p.waitForTimeout(300);
    // una reserva que llega hoy, en una habitación lista
    const rid = await p.evaluate(() => { const r = resH().find(r => r.pn === HOY && ['confirmada', 'tentativa'].includes(r.estado)); const h = habDe(r.hab); h.estado = 'disponible'; return r.id });
    const s0 = await p.evaluate(id => saldo(D().reservas.find(r => r.id === id)), rid);
    await p.evaluate(id => checkin(id), rid); await p.waitForSelector('#fIn .cobro-bloque');
    ok(await p.locator('#fIn [name=cm]').count() === 6, `${D}: el check-in ofrece Efectivo, Tarjeta, Transferencia, Depósito, Mixto y Después`);
    ok(await p.locator('#fIn [name=cm][value=Efectivo]').isChecked() && Number(await p.inputValue('#cobLineas [name=lq]')) === s0, `${D}: por omisión cobra el saldo completo en efectivo`);
    // transferencia: pide boleta y fecha
    await p.click('#fIn .cob-modo:has(input[value=Transferencia])');
    ok(await p.locator('#cobLineas [name=lb]').isVisible() && await p.locator('#cobLineas [name=lf]').isVisible() && await p.locator('#cobLineas [name=lv]').count() === 1, `${D}: transferencia muestra boleta, fecha del pago y «ya está verificado»`);
    ok(await p.inputValue('#cobLineas [name=lf]') === await p.evaluate(() => HOY), `${D}: la fecha del pago empieza en hoy`);
    // mixto
    await p.click('#fIn .cob-masm'); await p.click('#fIn .cob-modo:has(input[value=Mixto])'); await p.waitForSelector('#cobLineas .cob-linea:nth-child(2)');
    ok(await p.locator('#cobLineas .cob-linea').count() === 2 && await p.locator('.cob-mas').isVisible(), `${D}: mixto abre dos formas de pago y permite agregar más`);
    const l = p.locator('#cobLineas .cob-linea');
    await l.nth(0).locator('[name=lq]').fill('300');
    await l.nth(1).locator('[name=lm]').selectOption('Depósito bancario'); await l.nth(1).locator('[name=lq]').fill(String(s0 - 300 - 100));
    ok(await l.nth(1).locator('[name=lb]').isVisible(), `${D}: al elegir depósito bancario en una línea aparecen sus campos`);
    await p.click('.cob-mas'); await l.nth(2).locator('[name=lq]').fill('100');
    ok(await l.nth(2).locator('[name=lm]').inputValue() === 'Tarjeta' && /Autorización/.test(await l.nth(2).innerText()), `${D}: la tercera línea es tarjeta con autorización opcional`);
    ok(/saldo cubierto|completo/.test(await p.innerText('#cobSuma')), `${D}: la suma muestra el saldo cubierto`);
    ok(await p.locator("#fIn [name=firma]").count() === 0, `${D}: el check-in ya no pide la casilla «El huésped firmó la tarjeta de registro»`);
    await p.click('#fIn [type=submit]'); ok(await p.evaluate(() => document.querySelector('#dlg').open && !document.querySelector('#fIn').checkValidity()), `${D}: no deja confirmar un depósito sin boleta`);
    await l.nth(1).locator('[name=lb]').fill('004512');
    await l.nth(2).locator('[name=lq]').fill('150'); await p.click('#fIn [type=submit]');
    ok(/supera el saldo/.test(await p.innerText('#hotErr')), `${D}: no deja cobrar más que el saldo`); await l.nth(2).locator('[name=lq]').fill('100');
    // factura con NIT
    ok(await p.locator('#fIn [name=fco]').isVisible(), `${D}: el correo del huésped se ve en el check-in sin abrir «Factura»`); await p.fill('#fIn [name=fco]', 'factura@example.test');
    await p.click('#fIn [data-act=facCambiar]'); await p.fill('#fIn [name=fid]', '1234567-k'); await p.fill('#fIn [name=fno]', 'Comercial Prueba');
    ok(/NIT 1234567K/.test(await p.innerText('#facRes')), `${D}: el resumen de la factura muestra el NIT`);
    ok(await p.locator('.fac-card [name=ft]').count() === 0 && await p.locator('.fac-card [name=fid]').count() === 1, `${D}: factura simple: un solo campo «NIT o DPI», sin selector NIT/CUI/CF`);
    { const prev = await p.inputValue('#fIn [name=fid]'); await p.fill('#fIn [name=fid]', '1234567890101'); ok(/^DPI 1234567890101/.test(await p.innerText('#facRes')), `${D}: 13 dígitos se reconocen como DPI`);
      await p.fill('#fIn [name=fid]', ''); ok(/CF|Consumidor final/.test(await p.innerText('#facRes')) && await p.locator('#fIn .fac-datos').isHidden(), `${D}: vacío = Consumidor final (se oculta el nombre)`); await p.fill('#fIn [name=fid]', prev); await p.fill('#fIn [name=fno]', 'Comercial Prueba') }
    if (CAP && movil) { await p.evaluate(() => document.querySelector('#fIn .fac-card').scrollIntoView({ block: 'center' })); await p.screenshot({ path: path.join(CAP, 'factura-simple-celular.png') }) }
    if (CAP && movil) { await p.evaluate(() => document.querySelector('#fIn .cobro-bloque').scrollIntoView()); await p.screenshot({ path: path.join(CAP, 'checkin-cobro-mixto-celular.png') }) }
    if (CAP && !movil) await p.locator('#dlg').screenshot({ path: path.join(CAP, 'checkin-cobro-mixto-pc.png') });
    await p.evaluate(() => { window.__fac = null; window.hotFacturar = async (r, d) => { window.__fac = [r, d] } });
    await p.click('#fIn [type=submit]'); await p.waitForSelector('#dlg .ci-fin');
    const fTxt = await p.innerText('#ciFac');
    ok(/NIT 1234567K · Comercial Prueba/.test(fTxt) && /factura@example\.test/.test(fTxt), `${D}: la hoja «Check-in listo» muestra la factura con NIT normalizado, nombre y correo`);
    await p.waitForSelector('#ciFac.ok', { timeout: 6000 });
    ok(await p.evaluate(id => { const f = D().reservas.find(r => r.id === id).facturas || []; return f.length === 1 && f[0].monto > 0 }, rid) && await p.locator('#ciFacAcc [data-act=ciDemo]').count() === 3, `${D}: la factura del pago queda certificada (demo) con Ticket, WhatsApp y Carta`);
    if (CAP && movil) await p.screenshot({ path: path.join(CAP, 'checkin-listo-celular.png') });
    await p.click('#dlg .ci-ok'); await p.waitForFunction(() => !document.querySelector('#dlg').open);
    const st = await p.evaluate(id => { const r = D().reservas.find(r => r.id === id), ms = D().movs.filter(m => m.reserva === id); return { estado: r.estado, saldo: saldo(r), n: ms.filter(m => m.grupo).length, dep: ms.find(m => m.metodo === 'Depósito bancario'), grupo: new Set(ms.filter(m => m.grupo).map(m => m.grupo)).size, nit: hues(r.huesped).nit } }, rid);
    if (process.env.DEPURA) console.log(JSON.stringify(st), s0);
    ok(st.estado === 'en_casa' && st.saldo === 0 && st.n === 3 && st.grupo === 1, `${D}: check-in hecho con 3 recibos de un mismo cobro y saldo cero`);
    ok(st.dep && st.dep.boleta === '004512' && st.dep.verificado === false && st.dep.fechaPago, `${D}: el depósito queda con boleta, fecha y «por verificar»`);
    ok(st.nit === '1234567K', `${D}: el NIT queda en el huésped para la próxima vez`); ok(await p.evaluate(id => hues(D().reservas.find(r => r.id === id).huesped).correo, rid) === 'factura@example.test', `${D}: el correo va a la factura y queda guardado en el huésped`);
    // Caja: por verificar y verificación
    await p.evaluate(() => ir('caja')); await p.waitForTimeout(200);
    ok(/Por verificar en el banco/.test(await p.innerText('#main, body')) && /004512/.test(await p.innerText('body')), `${D}: Caja muestra el depósito por verificar con su boleta`);
    if (CAP && movil) { await p.evaluate(() => [...document.querySelectorAll('.card h2')].find(h => /Por verificar/.test(h.textContent)).scrollIntoView({ block: 'center' })); await p.screenshot({ path: path.join(CAP, 'caja-por-verificar-celular.png') }) }
    await p.click('[data-act=verificar]'); await p.waitForTimeout(200);
    ok(await p.evaluate(id => D().movs.find(m => m.reserva === id && m.metodo === 'Depósito bancario').verificado === true, rid) && !/Por verificar en el banco/.test(await p.innerText('body')), `${D}: «Verificar» marca el pago y desaparece de pendientes`);
    // «Después»: check-in sin cobro
    const rid2 = await p.evaluate(() => { const r = resH().find(r => r.pn <= HOY && ['confirmada', 'tentativa'].includes(r.estado)); if (!r) return null; r.pn = HOY; const h = habDe(r.hab); h.estado = 'disponible'; return r.id });
    if (rid2) { await p.evaluate(id => checkin(id), rid2); await p.waitForSelector('#fIn .cobro-bloque'); await p.click('#fIn .cob-masm'); await p.click('#fIn .cob-modo:has(input[value=Despues])'); await p.click('#fIn [type=submit]'); await p.waitForSelector('#dlg .ci-fin'); ok(/Sin cobro ahora/.test(await p.innerText('#dlg')), `${D}: «Después» muestra «Sin cobro ahora» en la hoja final`); await p.click('#dlg .ci-ok'); await p.waitForFunction(() => !document.querySelector('#dlg').open);
      if (process.env.DEPURA) console.log(await p.evaluate(id => JSON.stringify([D().reservas.find(r => r.id === id), D().movs.filter(m => m.reserva === id), document.querySelector('#hotErr') && document.querySelector('#hotErr').textContent]), rid2));
      ok(await p.evaluate(id => D().reservas.find(r => r.id === id).estado === 'en_casa' && D().movs.filter(m => m.reserva === id && !m.previo).length === 0, rid2), `${D}: «Después» hace el check-in sin cobrar`) }
    // llamada real simulada: lo que se envía al servidor
    const env = await p.evaluate(async id => {
      const r = D().reservas.find(r => r.id === id); r.estado = 'confirmada'; r.pn = HOY; D().movs = D().movs.filter(m => m.reserva !== id); habDe(r.hab).estado = 'disponible';
      checkin(id); const f = document.querySelector('#fIn'); f.querySelector('.cob-modo input[value=Transferencia]').click(); f.querySelector('#cobLineas [name=lb]').value = 'TRX-1'; f.querySelector('#cobLineas [name=lv]').checked = true;
      const llamadas = []; S.demo = false; S.real = { sinH08: false }; recargar = async () => {}; window.hotFacturar = async () => {};
      S.sb = { schema: () => ({ from: t => ({ update: v => ({ eq: async () => { llamadas.push(['update', t, v]); return { error: null } } }) }), rpc: async (fn, a) => { llamadas.push(['rpc', fn, a]); await new Promise(z => setTimeout(z, 150)); return { data: { grupo: 'g', recibos: ['REC-000001'] }, error: null } } }) };
      hacerCheckin(f); await new Promise(z => setTimeout(z, 50)); const b = document.querySelector('#dlg .ci-ok'); llamadas.durante = { abierto: dlg.open, txt: b && b.textContent, cargando: !!(b && b.classList.contains('cargando')) };
      await new Promise(z => setTimeout(z, 400)); llamadas.despues = { abierto: dlg.open, fin: !!document.querySelector('#dlg .ci-fin') }; S.demo = true; dlg.close(); return { ll: llamadas, durante: llamadas.durante, despues: llamadas.despues } }, rid);
    const rpc = env.ll.find(x => x[0] === 'rpc');
    ok(env.durante && env.durante.abierto && env.durante.cargando && /Haciendo check-in/.test(env.durante.txt), `${D}: al tocar «Hacer check-in» la hoja se queda abierta y muestra «Haciendo check-in…»`);
    ok(env.despues && env.despues.abierto && env.despues.fin, `${D}: después pasa directo a «Check-in listo» sin volver al listado`);
    ok(rpc && rpc[1] === 'checkin_con_cobro' && rpc[2].p_lineas.length === 1 && rpc[2].p_lineas[0].metodo === 'Transferencia' && rpc[2].p_lineas[0].boleta === 'TRX-1' && rpc[2].p_lineas[0].verificado === true && rpc[2].p_lineas[0].fecha_pago && rpc[2].p_deposito === null, `${D}: en modo real se llama a hot.checkin_con_cobro con boleta, fecha y verificación (una sola transacción)`);
    // servidor sin H08: el check-in vuelve al formulario anterior
    const viejo = await p.evaluate(id => { const r = D().reservas.find(r => r.id === id); r.estado = 'confirmada'; S.demo = false; S.real = { sinH08: true }; checkin(id); const x = { bloque: !!document.querySelector('#fIn .cobro-bloque'), dep: !!document.querySelector('#fIn [name=dep]') }; S.demo = true; dlg.close(); return x }, rid);
    ok(!viejo.bloque && viejo.dep, `${D}: si el servidor aún no tiene H08, el check-in queda como antes (compatibilidad)`);
    // v579: NIT de la reservación sin nombre guardado → busca el nombre solo al abrir (caso real de Carlos, NIT 4389174)
    { const r = await p.evaluate(async () => { if (document.querySelector('#dlg').open) document.querySelector('#dlg').close(); const r = D().reservas.find(r => ['confirmada', 'tentativa'].includes(r.estado)) || D().reservas[0]; r.estado = 'confirmada'; r.pn = HOY; D().movs = D().movs.filter(m => m.reserva !== r.id); habDe(r.hab).estado = 'disponible'; const h = hues(r.huesped); h.nit = '4389174'; h.nitn = ''; h.nit_nombre = '';
        const pedidos = []; S.demo = false; S.real = { sinH08: false }; felApi = async a => { pedidos.push(a); return { encontrado: true, nombre: 'GAMEZ PRUEBA, CARLOS' } }; checkin(r.id); await new Promise(z => setTimeout(z, 300));
        const f = document.querySelector('#fIn'); if (!f || !f.fno) return { pedidos, nom: document.querySelector('#dlg').innerText.slice(0, 300) }; return { pedidos, nom: f.fno.value, cab: document.querySelector('#facNom').textContent, res: document.querySelector('#facRes').textContent } });
      if (process.env.DEPURA) console.log(JSON.stringify(r)); ok(r.pedidos.length === 1 && r.pedidos[0].accion === 'nit' && r.pedidos[0].nit === '4389174', `${D}: con NIT sin nombre, al abrir el check-in busca el nombre una sola vez`);
      ok(r.nom === 'GAMEZ PRUEBA, CARLOS' && r.cab === 'GAMEZ PRUEBA, CARLOS' && /de la reservación/.test(r.res), `${D}: el nombre encontrado aparece en la factura (no «Falta el nombre»)`) }
    ok(errs.length === 0, `${D}: sin errores de JavaScript` + (errs[0] ? ' ' + errs[0] : '')); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `COBRO EN EL CHECK-IN: ${fallos} FALLOS` : 'COBRO EN EL CHECK-IN OK'); process.exit(fallos ? 1 : 0);
})();
