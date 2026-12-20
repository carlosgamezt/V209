/* Hotel v661 · casos de la auditoría (decisiones de Carlos 15-dic-2026): sin Tentativa, Ampliar cobra, llegada tardía, no show = 1 noche
   como hospedaje + devolución en efectivo + factura, caja cerrada pide abrirla, salida anticipada «solo lo usado» + sobrante, traslado con otro precio,
   habitación por limpiar desde ayer. Demo y real simulado (mock_sb). Uso: node auditoria_casos.cjs [carpeta_capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const foto = async (p, n) => { if (CAP) { fs.mkdirSync(CAP, { recursive: true }); await p.screenshot({ path: path.join(CAP, n + '.png') }) } };
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const modo of ['demo', 'real']) for (const movil of [false, true]) {
    const real = modo === 'real', D = (movil ? 'celular' : 'PC') + ' ' + modo;
    const ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    if (real) { await p.addInitScript(() => { window.__MOCK = {} }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.goto(`http://127.0.0.1:${port}/hotel.html`) }
    else await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(400);
    const sub = async () => { await p.click('#dlg [type=submit]'); await p.waitForTimeout(real ? 600 : 200) };
    const cerrar = async () => p.evaluate(() => { if (dlg.open) dlg.close() });
    /* caja abierta (real: se abre en la base simulada) */
    if (real) await p.evaluate(async () => { const db = window.__db, h = D().hoteles.find(x => x.id === S.hotel); if (!db.cajas.some(c => c.hotel_id === h.dbid && !c.cerrada_en)) db.cajas.push({ id: 7001, empresa_id: h.empresa, hotel_id: h.dbid, fondo: 0, abierta_en: new Date().toISOString(), cerrada_en: null }); await recargar() });
    /* real: la base simulada trae 4 habitaciones de un tipo; se agregan 6 dobles y 2 suites (otro precio) */
    if (real) await p.evaluate(async () => { const db = window.__db, h0 = db.habitaciones[0]; let id = 8800; const st = { ...db.tipos_habitacion[0], id: 8890, codigo: 'suite', nombre: 'Suite', precio_base: 800 }; db.tipos_habitacion.push(st);
      ['104', '105', '106', '202', '203', '204', '301', '302'].forEach((c, i) => db.habitaciones.push({ ...h0, id: ++id, codigo: c, estado: 'disponible', ...(i >= 6 ? { tipo_id: st.id, tipo: 'suite' } : {}) })); await recargar() });
    /* reservaciones de prueba en habitaciones libres */
    const base = await p.evaluate(async real => {
      const libres = habsH().filter(h => h.estado === 'disponible' && libre(h.id, sumar(HOY, -3), sumar(HOY, 6), -1)), hu = D().huespedes[0];
      const mk = (hab, pn, un, estado, hospT) => { if (real) { const db = window.__db, b0 = db.reservas[0], id = 950 + db.reservas.length; db.reservas.push({ ...b0, id, codigo: 'R-0' + id, habitacion_id: hab.id, estado, primera_noche: pn, ultima_noche: un, total_hospedaje: hospT, adultos: 2, ninos: 0 }); return id } const id = ++D().ids.rid + 5000; D().reservas.push({ id, codigo: 'R-' + id, hotel: S.hotel, hab: hab.id, huesped: hu.id, estado, pn, un, adultos: 2, ninos: 0, hosp: hospT, tarifa: 0, anticipo: 0 }); return id };
      const ids = { ns: mk(libres[0], sumar(HOY, -1), sumar(HOY, 1), 'confirmada', 900), amp: mk(libres[1], sumar(HOY, -1), HOY, 'en_casa', 300), sal: mk(libres[2], sumar(HOY, -2), sumar(HOY, 1), 'en_casa', 1000), tra: mk(libres[3], sumar(HOY, -1), sumar(HOY, 1), 'en_casa', 600), tar: mk(libres[4], sumar(HOY, -2), sumar(HOY, 1), 'confirmada', 800) };
      if (real) { const db = window.__db; db.habitaciones.filter(h => [libres[1], libres[2], libres[3]].some(x => x.id === h.id)).forEach(h => h.estado = 'ocupada') } else[libres[1], libres[2], libres[3]].forEach(h => h.estado = 'ocupada');
      if (real) await recargar();
      return { ids, otro: libres.slice(5).map(h => ({ id: h.id, tipo: h.tipo })), tipo3: libres[3].tipo }
    }, real);
    const ids = base.ids;
    /* anticipos: no show Q900 (3 noches de Q300) y salida anticipada pagada completa (Q1000, 4 noches) */
    const pagar = async (id, monto, tipo) => p.evaluate(async ([id, monto, tipo, real]) => { const r = D().reservas.find(x => x.id === id); if (real) { const x = await movReal(r, tipo, monto, 'Efectivo', (tipo === 'anticipo' ? 'Anticipo ' : 'Pago ') + r.codigo); if (x.error) throw new Error(x.error.message); await refrescarRes([id]) } else mov(r, (tipo === 'anticipo' ? 'Anticipo ' : 'Pago ') + r.codigo, 'Efectivo', monto) }, [id, monto, tipo, real]);
    await pagar(ids.ns, 900, 'anticipo'); await pagar(ids.sal, 1000, 'pago');

    // 1 · Tentativa ya no existe
    await p.evaluate(() => { ir('reservaciones') }); await p.waitForTimeout(250);
    ok(!/value="tentativa"/.test(await p.content()), `${D}: no hay opción «Tentativa»`);

    // 2 · Ampliar cobra las noches nuevas
    await p.evaluate(id => ampliar(id), ids.amp); await p.waitForSelector('#fAmp');
    const ampT = await p.innerText('#ampRes'); ok(/Q/.test(ampT), `${D}: Ampliar muestra el costo de las noches nuevas («${ampT.replace(/\s+/g, ' ').slice(0, 80)}»)`);
    if (!movil) await foto(p, 'ampliar-' + modo);
    const h0 = await p.evaluate(id => hosp(D().reservas.find(x => x.id === id)), ids.amp); await sub();
    const h1 = await p.evaluate(id => hosp(D().reservas.find(x => x.id === id)), ids.amp); ok(h1 > h0, `${D}: Ampliar sube el hospedaje ${h0} → ${h1}`);
    await cerrar();

    // 3 · Llegada tardía: el check-in avisa y no cobra las noches perdidas
    await p.evaluate(id => checkin(id), ids.tar); await p.waitForTimeout(200);
    const ct = await p.evaluate(() => (document.querySelector('.ci-tarde') || {}).innerText || ''); ok(/tarde/.test(ct) && /no se cobra/.test(ct), `${D}: aviso de llegada tardía («${ct.slice(0, 70)}»)`);
    if (!movil) await foto(p, 'llegada-tarde-' + modo);
    await cerrar(); await p.waitForTimeout(80);
    ok(await p.evaluate(id => { const r = D().reservas.find(x => x.id === id); return r.pn < HOY && hosp(r) === 800 }, ids.tar), `${D}: al cerrar sin check-in la reservación queda igual`);

    // 4 · No show con caja cerrada → pide abrirla
    await p.evaluate(() => { D().cajas[S.hotel].abierta = false }); await p.evaluate(id => cancelarRes(id), ids.ns); await p.selectOption('#fCan [name=mo]', 'no_show'); await p.waitForTimeout(50);
    ok(/Abre la caja/.test(await p.innerText('#canRes')), `${D}: con caja cerrada avisa «Abre la caja»`); await sub();
    ok(/Abre la caja/.test(await p.innerText('#hotErr')) && await p.evaluate(id => D().reservas.find(x => x.id === id).estado === 'confirmada', ids.ns), `${D}: no marca No show sin poder devolver`);
    await cerrar(); await p.evaluate(() => { D().cajas[S.hotel].abierta = true });

    // 5 · No show: se cobra 1 noche (Q300) como hospedaje, se devuelven Q600 en efectivo y se factura
    await p.evaluate(id => cancelarRes(id), ids.ns); await p.selectOption('#fCan [name=mo]', 'no_show'); await p.waitForTimeout(50);
    const nt = await p.innerText('#canRes'); ok(/1 noche \(Q\s?300\.00\) como hospedaje/.test(nt) && /Q\s?600\.00 en efectivo/.test(nt), `${D}: hoja No show «${nt.replace(/\s+/g, ' ').slice(0, 120)}»`);
    if (!movil) await foto(p, 'no-show-' + modo);
    await p.evaluate(() => { window.__fn = null }); await sub(); await p.waitForTimeout(real ? 500 : 0);
    if (real) {
      const x = await p.evaluate(id => { const db = window.__db, r = db.reservas.find(y => y.id === id), dv = db.movimientos.filter(m => m.reserva_id === id && m.tipo === 'devolucion'); return { e: r.estado, t: Number(r.total_hospedaje), un: r.ultima_noche, pn: r.primera_noche, dv: dv.map(m => [m.monto, m.metodo]), fn: window.__fn } }, ids.ns);
      ok(x.e === 'no_show' && x.t === 300 && x.un === x.pn, `${D}: guardado no_show, 1 noche, total Q${x.t}`);
      ok(x.dv.length === 1 && x.dv[0][0] === 600 && x.dv[0][1] === 'Efectivo', `${D}: devolución Q600 en efectivo (${JSON.stringify(x.dv)})`);
      ok(x.fn && x.fn[0] === 'hotel-fel' && x.fn[1].accion === 'emitir' && x.fn[1].todoPagado && /Hospedaje 1 noche/.test(x.fn[1].concepto), `${D}: factura la noche como hospedaje (${x.fn && x.fn[1].concepto})`);
    } else {
      const x = await p.evaluate(id => { const r = D().reservas.find(y => y.id === id); return { e: r.estado, h: hosp(r), pg: pagos(r), mo: r.motivo } }, ids.ns);
      ok(x.e === 'no_show' && x.h === 300 && Math.abs(x.pg - 300) < .01, `${D}: no show con hospedaje Q${x.h} y pagado neto Q${x.pg}`);
    }

    // 6 · Salida anticipada: «Cobrar solo lo usado» (2 de 4 noches) → sobrante Q500 → devolver en efectivo
    await cerrar(); await p.evaluate(id => checkout(id), ids.sal); await p.waitForTimeout(200);
    ok(/usó 2 de 4 noches/.test(await p.innerText('#dlg')), `${D}: check-out ofrece cobrar solo lo usado`);
    if (!movil) await foto(p, 'salida-antes-' + modo);
    await p.click('[data-paso=acortar]'); await p.waitForTimeout(real ? 700 : 200);
    const so = await p.evaluate(id => { const r = D().reservas.find(x => x.id === id); return { h: hosp(r), s: saldo(r), un: r.un } }, ids.sal);
    ok(so.h === 500 && Math.abs(so.s + 500) < .01, `${D}: hospedaje Q${so.h}, sobrante Q${-so.s}`);
    ok(await p.locator('[data-paso=devolverSob]').count() === 1 && /Sobrante a devolver/.test(await p.innerText('#dlg')), `${D}: botón «Devolver sobrante»`);
    if (!movil) await foto(p, 'sobrante-' + modo);
    await p.click('[data-paso=devolverSob]'); await p.waitForTimeout(real ? 700 : 200);
    ok(await p.evaluate(id => Math.abs(saldo(D().reservas.find(x => x.id === id))) < .01, ids.sal), `${D}: saldo en cero tras devolver`);
    ok(await p.locator('[data-paso=cerrarOut]').count() === 1, `${D}: ya se puede cerrar la estadía`);
    await cerrar();

    // 7 · Traslado: mismo tipo sin cobro; otro tipo con diferencia
    const otro = base.otro.find(h => h.tipo !== base.tipo3), igual = base.otro.find(h => h.tipo === base.tipo3);
    await p.evaluate(id => traslado(id), ids.tra); await p.waitForTimeout(100);
    if (igual) { await p.selectOption('#fTra [name=hab]', String(igual.id)); ok(/Mismo precio/.test(await p.innerText('#traRes')), `${D}: traslado a otra del mismo tipo sin cobro extra`) }
    if (otro) {
      await p.selectOption('#fTra [name=hab]', String(otro.id)); await p.waitForTimeout(50); const tt = await p.innerText('#traRes'); ok(/otro precio/.test(tt), `${D}: traslado a otro tipo muestra la diferencia («${tt.replace(/\s+/g, ' ').slice(0, 90)}»)`);
      if (!movil) await foto(p, 'traslado-' + modo);
      const d = await p.evaluate(([id, n]) => traDif(D().reservas.find(x => x.id === id), n), [ids.tra, otro.id]), t0 = await p.evaluate(id => hosp(D().reservas.find(x => x.id === id)), ids.tra);
      await p.fill('#fTra [name=mo]', 'Prueba'); await sub();
      const t1 = await p.evaluate(id => hosp(D().reservas.find(x => x.id === id)), ids.tra); ok(Math.abs(t1 - (t0 + d)) < .01, `${D}: hospedaje ${t0} → ${t1} (diferencia ${d})`);
    } else ok(true, `${D}: (sin otro tipo libre para probar diferencia)`);
    await cerrar();

    // 8 · Habitación por limpiar desde ayer → aviso en Inicio (demo)
    if (!real) {
      await p.evaluate(() => { const h = habsH().find(x => x.estado === 'disponible'); h.estado = 'limpieza'; D().reservas.push({ id: 8999, codigo: 'R-8999', hotel: S.hotel, hab: h.id, huesped: D().huespedes[0].id, estado: 'salida', pn: sumar(HOY, -4), un: sumar(HOY, -3), adultos: 1, ninos: 0, hosp: 100, tarifa: 0 }); ir('inicio') }); await p.waitForTimeout(200);
      ok(/sin limpiar[\s\S]*por limpiar desde hace 2 días/.test(await p.innerText('#main')), `${D}: Inicio avisa la habitación sin limpiar desde hace 2 días`);
    }
    ok(!errs.length, `${D}: sin errores ${errs.join(' | ')}`); await ctx.close()
  }
  await b.close(); srv.close(); console.log(fallos ? `FALLOS: ${fallos}` : 'AUDITORÍA DE CASOS OK'); process.exit(fallos ? 1 : 0)
})();
