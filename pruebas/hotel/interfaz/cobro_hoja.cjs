/* Hotel v733 · cobro y factura en una sola hoja: botón que dice qué falta, factura en segundo plano, aviso abajo, y los casos malos (Digifact tarda, rechaza, WhatsApp falla, sin internet).
   Servidor simulado (mock_sb.js) y felApi simulada; celular, PC y demostración a la vez. Uso: node cobro_hoja.cjs [capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
async function corre(b, port, movil, real, oscuro) {
  const D = `${real ? 'real simulado' : 'demo'} ${movil ? 'celular' : 'PC'}${oscuro ? ' oscuro' : ''}`, K = `${real ? 'real' : 'demo'}-${movil ? 'cel' : 'pc'}${oscuro ? '-oscuro' : ''}`;
  const ctx = await b.newContext({ ...(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 } }), deviceScaleFactor: CAP ? 2 : 1 }), p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(String(e)));
  const foto = async n => { if (CAP) { await p.waitForTimeout(450); await p.screenshot({ path: `${CAP}/${K}-${n}.png` }) } };
  await p.route(/fonts\.|jsdelivr/, r => r.abort());
  if (oscuro) await p.addInitScript(() => localStorage.setItem('nexa_tema', 'oscuro'));
  if (real) await p.route(/\/(config|supabase)\.js/, r => r.fulfill({ contentType: 'text/javascript', body: r.request().url().includes('config') ? '' : MOCK }));
  await p.goto(`http://127.0.0.1:${port}/hotel.html${real ? '' : '?demo'}`); await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(300);
  await p.evaluate(async real => {
    if (real) {
      const sb = S.sb.schema('hot'), h = hAct(); if (!D().cajas[S.hotel].abierta) { await sb.from('cajas').insert({ empresa_id: h.empresa, hotel_id: h.dbid, fondo: 500 }); await recargar() }
      window.__cob = [];
      const sc = S.sb.schema.bind(S.sb); S.sb.schema = n => { const s = sc(n), rpc = s.rpc.bind(s); return Object.assign(Object.create(s), s, { rpc: async (fn, a) => { if (fn !== 'registrar_cobro') return rpc(fn, a);
        window.__cob.push(a); await new Promise(z => setTimeout(z, 120)); if (window.__cobErr) return { data: null, error: { code: '23514', message: 'HOTEL_MONTO: el monto supera el saldo (0)' } };
        const rv = window.__db.reservas.find(x => x.id === a.p_reserva), rs = []; for (const l of a.p_lineas) { const x = await s.from('movimientos').insert({ empresa_id: rv.empresa_id, hotel_id: rv.hotel_id, reserva_id: rv.id, tipo: rv.estado === 'en_casa' ? 'pago' : 'anticipo', monto: l.monto, metodo: l.metodo }).select('*').single(); if (x.error) return x; rs.push(x.data.recibo) }
        return { data: { grupo: 'g1', recibos: rs }, error: null } } }) };
      const F = window.__f = { modo: 'bien', ll: [], n: 1000, ms: 700 };
      const doc = b => ({ estadoFiscal: 'certificado', serie: 'A1B2C3D4', numero: String(++F.n), autorizacion: 'AUT', total: '100.00', parte: F.n - 1000, receptor: b.receptor || { tipoId: 'CF' } });
      window.felConciliarAuto = (o => (r, i, p) => o(r, i, p, [0, 300]))(felConciliarAuto);
      window.felApi = async b => { F.ll.push(b); if (b.accion === 'calentar') return { ok: true }; if (b.accion === 'nit') return { ok: true, encontrado: true, nombre: 'EMPRESA CORREGIDA, S.A.' };
        await new Promise(z => setTimeout(z, F.ms));
        if (b.accion === 'emitir') { if (F.modo === 'red') throw new Error('No se pudo conectar con la facturación. Intenta de nuevo.'); if (F.modo === 'nohab') throw new Error('La factura de pruebas no está habilitada para esta empresa.');
          if (F.modo === 'tarda' || F.modo === 'nunca') return { ok: true, operacion: { id: 'op1', estado: 'desconocida' } }; if (F.modo === 'rechaza') return { ok: true, operacion: { id: 'op1', estado: 'rechazada', resultado: { mensaje: 'NIT del receptor no válido' } } };
          return { ok: true, operacion: { id: 'op1', estado: 'certificada' }, documento: doc(b), ...(b.whatsapp ? { whatsapp: F.modo === 'wa' ? { enviado: false, error: 'WhatsApp no respondió.' } : { pendiente: true } } : {}) } }
        if (b.accion === 'conciliar') return F.modo === 'nunca' ? { ok: true, operacion: { id: 'op1', estado: 'desconocida' } } : { ok: true, resultado: 'certificada', operacion: { id: 'op1', estado: 'certificada' }, documento: doc(b) };
        if (b.accion === 'whatsapp') { if (F.modo === 'wa2') throw new Error('WhatsApp no respondió.'); return { ok: true, telefono: b.telefono } } throw new Error('no simulado ' + b.accion) };
    }
    ir('caja')
  }, real);
  // deja la estadía con saldo Q300 y abre el cobro
  const abre = (o = {}) => p.evaluate(async ({ o, real }) => { if (dlg.open) dlg.close(); await new Promise(z => setTimeout(z, 60)); const r0 = resH().find(r => r.estado === 'en_casa'), falta = 300 - saldo(r0);
    if (real) { const rv = window.__db.reservas.find(x => x.id === r0.id); rv.total_hospedaje = Number(rv.total_hospedaje) + falta; rv.estado = o.estado || 'en_casa'; window.__f.modo = o.modo || 'bien'; window.__f.ll.length = 0; window.__cob.length = 0; window.__f.ms = o.ms || 500; await recargar() } else r0.hosp = hosp(r0) + falta;
    ir('caja'); const r = D().reservas.find(x => x.id === r0.id); PASO.cobrar(r.id); const f = $('#fCob'); if (real && f.fwa) { f.fwa.checked = !!o.wa; f.fwt.value = o.wa ? '40112233' : '' } f.fid.value = ''; cobSuma(f); f.dispatchEvent(new Event('input')); return { id: r.id, s: saldo(r) } }, { o, real });
  const paga = async () => { const n = await p.evaluate(() => C2.js.size); await p.click('.c2-ok'); await p.waitForFunction(n => C2.js.size > n || document.querySelector('#hotErr') && document.querySelector('#hotErr').textContent, n) }, pasos = () => p.innerText('#dlg .ci-pasos'), est = e => p.waitForFunction(e => [...C2.js.values()].pop().est === e, e, { timeout: 7000 }).then(() => true, () => false);
  // 1 · el botón dice qué va a pasar o qué falta
  let a = await abre({ wa: true }); await p.waitForTimeout(450); await foto('1-cobrar');
  ok(/^Cobrar Q\s?300\.00$/.test(await p.innerText('.c2-ok')), `${D}: el botón dice «${await p.innerText('.c2-ok')}»`);
  await p.fill('#cobLineas [name=lq]', '350'); await p.waitForTimeout(60); ok(/^Te pasas por Q\s?50\.00$/.test(await p.innerText('.c2-ok')) && await p.locator('.c2-ok').isDisabled(), `${D}: si se pasa, lo dice y no deja cobrar`);
  await p.fill('#cobLineas [name=lq]', ''); await p.waitForTimeout(60); ok(await p.innerText('.c2-ok') === 'Escribe el monto' && await p.locator('.c2-ok').isDisabled(), `${D}: sin monto, «Escribe el monto»`);
  await p.click('#fCob .cob-modo:has(input[value=Tarjeta])'); await p.waitForTimeout(300); ok(/Tarjeta · factura a Consumidor final/.test(await p.innerText('.c2-res')), `${D}: el resumen sigue la forma de pago elegida`);
  ok(await p.evaluate(() => { const d = document.querySelector('.cob-modos .c2-dedo').getBoundingClientRect(), l = document.querySelector('.cob-modos input:checked').closest('label').getBoundingClientRect(); return Math.abs(d.left - l.left) < 2 && Math.abs(d.width - l.width) < 2 }), `${D}: el fondo se desliza a la opción elegida`);
  if (movil) ok(await p.evaluate(() => Math.abs(dlg.getBoundingClientRect().bottom - innerHeight) < 2 && dlg.scrollWidth <= innerWidth), `${D}: la hoja sale desde abajo y no se corta`);
  // 2 · un solo resultado, sin esperar a Digifact
  await p.evaluate(() => { document.querySelector('.c2-ok').click(); document.querySelector('#fCob') && document.querySelector('#fCob').requestSubmit() }); await p.waitForSelector('.c2-fin');
  ok(/Cobrado Q\s?300\.00/.test(await p.innerText('.c2-fin')) && /Certificando la factura/.test(await pasos()), `${D}: «Cobrado» sale mientras la factura se certifica`); await foto('2-certificando');
  if (real) ok(await p.evaluate(() => window.__cob.length === 1), `${D}: dos toques seguidos registran UN cobro`);
  ok(await est('ok') && /Factura A1B2C3D4-\d+/.test(await pasos()) && await p.locator('.c2-acc button:not([disabled])').count() === 4, `${D}: la misma hoja pasa a la factura lista con Ticket, Carta, WhatsApp y Más`); await foto('3-lista');
  if (real) { ok(await p.evaluate(() => window.__f.ll.filter(x => x.accion !== 'calentar').map(x => x.accion).join() === 'emitir' && window.__f.ll.find(x => x.accion === 'emitir').todoPagado === true && !('job' in window.__f.ll.find(x => x.accion === 'emitir'))), `${D}: una sola llamada «emitir»`); ok(/WhatsApp en camino/.test(await pasos()), `${D}: WhatsApp en camino (lo manda el servidor)`) }
  await p.click('.c2-ok'); await p.waitForFunction(() => !dlg.open); await p.waitForTimeout(950);
  ok(await p.locator('.c2-pil').count() === 0 && !(await p.evaluate(() => dlg.open)), `${D}: al cerrar no se abre otra ventana ni queda aviso`);
  ok(await p.evaluate(id => !document.querySelector(`#main [data-res="${id}"][data-paso=cobrar]`) && !!document.querySelector('#main .c2-nuevo') && saldo(D().reservas.find(r => r.id === id)) < 0.01, a.id), `${D}: la fila cobrada se va de Caja y el cobro sale marcado`);
  // 3 · cerrar antes: aviso que avanza y se abre
  await abre({ ms: 1300 }); await paga(); await p.waitForSelector('.c2-fin'); await p.waitForTimeout(400);
  if (movil) { const m = await p.locator('.c2-asa').boundingBox(); await p.mouse.move(195, m.y + 10); await p.mouse.down(); await p.mouse.move(195, m.y + 90, { steps: 3 }); await p.mouse.move(195, m.y + 190, { steps: 3 }); await p.mouse.up() } else await p.click('.c2-ok');
  await p.waitForFunction(() => !dlg.open, null, { timeout: 2000 }).catch(() => {});
  ok(!(await p.evaluate(() => dlg.open)) && /Certificando/.test(await p.innerText('.c2-pil')), `${D}: ${movil ? 'al bajar la hoja con el dedo' : 'al tocar «Listo» antes'} queda el aviso «Certificando»`); await foto('4-aviso');
  ok(await est('ok') && /Factura lista/.test(await p.innerText('.c2-pil')), `${D}: el aviso cambia solo a «Factura lista»`); await p.click('.c2-pil .c2-ver'); ok(/Factura A1B2C3D4/.test(await pasos()) && await p.locator('.c2-pil').count() === 0, `${D}: «Ver» abre la factura`);
  if (real) {
    // 4 · rechaza → corregir
    await abre({ modo: 'rechaza' }); await paga(); ok(await est('mal') && /Digifact rechazó la factura/.test(await pasos()) && /El cobro sí quedó registrado/.test(await pasos()) && /NIT del receptor no válido/.test(await pasos()), `${D}: si Digifact la rechaza, lo dice con el motivo y no lo tapa nada`); await foto('5-rechazada');
    await p.click('[data-act=c2Corrige]'); await p.fill('#fC2r [name=fid]', '4389174'); await p.waitForFunction(() => document.querySelector('#fC2r [name=fno]').value, null, { timeout: 3000 }).catch(() => {}); await foto('6-corregir');
    await p.evaluate(() => { window.__f.modo = 'bien' }); await p.click('#fC2r [type=submit]'); ok(await est('ok') && /NIT 4389174 · EMPRESA CORREGIDA/.test(await pasos()) && await p.evaluate(() => window.__cob.length === 1 && window.__f.ll.filter(x => x.accion === 'emitir').length === 2), `${D}: se corrige el NIT ahí mismo y se reenvía sin volver a cobrar`);
    // 5 · tarda → consulta sin reenviar, y manda el WhatsApp al confirmarse
    await abre({ modo: 'tarda', wa: true }); await paga(); ok(await est('ok') && await p.evaluate(() => { const l = window.__f.ll.map(x => x.accion).filter(x => x !== 'calentar'); return l.filter(x => x === 'emitir').length === 1 && l.includes('conciliar') && l.filter(x => x === 'whatsapp').length === 1 }), `${D}: si Digifact tarda, consulta sin reenviar y manda el WhatsApp una vez`);
    await p.waitForTimeout(700); ok(/Enviada por WhatsApp/.test(await pasos()), `${D}: y lo confirma en la hoja`);
    await abre({ modo: 'nunca' }); await paga(); ok(await est('revisa') && /aún no confirma/.test(await pasos()), `${D}: si no confirma, queda «sin confirmar» con «Consultar a Digifact»`);
    await p.evaluate(() => { window.__f.modo = 'bien' }); await p.click('[data-act=c2Reint]'); ok(await est('ok') && await p.evaluate(() => window.__f.ll.filter(x => x.accion === 'emitir').length === 1), `${D}: consultar otra vez no la reenvía`);
    // 6 · WhatsApp falla
    await abre({ modo: 'wa', wa: true }); await paga(); ok(await est('ok') && /No se envió por WhatsApp/.test(await pasos()) && /WhatsApp no respondió/.test(await pasos()), `${D}: si falla WhatsApp se ve en la hoja`); await p.click('[data-act=c2Wa]'); await p.waitForTimeout(800); ok(/Enviada por WhatsApp/.test(await pasos()), `${D}: «WhatsApp» lo vuelve a intentar`);
    // 7 · sin internet al facturar → el aviso no se va solo
    await abre({ modo: 'red' }); await paga(); await p.waitForSelector('.c2-fin'); await p.click('.c2-ok'); ok(await est('err') && /Factura sin enviar/.test(await p.innerText('.c2-pil')), `${D}: sin internet el aviso queda en rojo`); await p.click('.c2-ver'); await p.evaluate(() => { window.__f.modo = 'bien' }); await p.click('[data-act=c2Reint]'); ok(await est('ok'), `${D}: «Volver a intentar» la certifica`);
    // 8 · el cobro falla: la hoja sigue abierta con lo escrito
    await abre(); await p.evaluate(() => { window.__cobErr = true }); await p.fill('#cobLineas [name=lq]', '120'); await paga(); await p.waitForFunction(() => document.querySelector('#hotErr').textContent); ok(/supera el saldo/.test(await p.innerText('#hotErr')) && await p.inputValue('#cobLineas [name=lq]') === '120' && /Cobrar Q\s?120/.test(await p.innerText('.c2-ok')) && await p.evaluate(() => !window.__f.ll.some(x => x.accion === 'emitir')), `${D}: si el cobro no se guarda, avisa, conserva lo escrito y no factura`);
    // 9 · pago parcial + reservación sin check-in + empresa sin factura
    await p.evaluate(() => { window.__cobErr = false }); await paga(); ok(await est('ok') && /quedan Q\s?180\.00/.test(await p.innerText('.c2-fin')), `${D}: pago parcial dice cuánto queda`); await p.click('.c2-ok'); await p.waitForTimeout(700); ok(await p.evaluate(id => Math.abs(saldo(D().reservas.find(r => r.id === id)) - 180) < 0.01, a.id), `${D}: y el saldo se actualiza`);
    await abre({ modo: 'nohab' }); await paga(); await p.waitForFunction(() => [...C2.js.values()].pop().est === 'sin'); ok(/Sin factura electrónica/.test(await pasos()), `${D}: empresa sin factura electrónica: lo dice sin pedir reintentos`);
    await p.click('.c2-mas [data-act=c2Rec]'); ok(/Recibo interno/.test(await p.innerText('#recibo')), `${D}: el recibo interno se abre desde la hoja`);
    await abre({ estado: 'confirmada' }); await p.waitForTimeout(60); ok(/se factura cuando haga check-in/.test(await p.innerText('.c2-res')), `${D}: sin check-in, avisa que se factura después`); await paga(); await p.waitForSelector('.c2-fin'); ok(/Factura pendiente/.test(await pasos()) && await p.evaluate(() => !window.__f.ll.some(x => x.accion === 'emitir')), `${D}: y no factura todavía`)
  } else { await p.evaluate(() => { D().cajas[S.hotel].abierta = false; dlg.close(); PASO.cobrar(resH().find(r => r.estado === 'en_casa').id) }); ok(await p.evaluate(() => !dlg.open && S.vista === 'caja'), `${D}: con la caja cerrada pide abrirla, como antes`); await p.evaluate(() => { D().cajas[S.hotel].abierta = true; cobrar(null, true) }); ok(await p.locator('#fCob [name=con]').count() === 1 && await p.locator('.c2').count() === 0, `${D}: el cobro libre sigue igual`) }
  ok(!errs.length, `${D}: sin errores de página ${errs.join(' | ')}`); await ctx.close()
}
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  const rs = await Promise.allSettled([corre(b, port, true, true), corre(b, port, false, true), corre(b, port, true, false), ...(CAP ? [corre(b, port, true, true, true)] : [])]); rs.filter(x => x.reason).forEach(x => { fallos++; console.log('FALLO ' + String(x.reason.stack || x.reason).slice(0, 700)) });
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'COBRO EN UNA HOJA OK'); process.exit(fallos ? 1 : 0)
})();
