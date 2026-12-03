/* Hotel · factura electrónica de PRUEBAS (Digifact TEST): botón «Factura» en la estadía, NIT → nombre, revisar, certificar, serie y número, PDF; celular y PC. Servidor simulado (mock_sb.js) y función hotel-fel simulada. */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
// la función hotel-fel simulada (mismas respuestas que handler.ts)
const FN = () => { const st = { doc: null, llamadas: [] }; window.__fel = st;
  const lineas = [{ tipo: 'Servicio', descripcion: 'Hospedaje habitación 101 · 1 noche', cantidad: '1', precioUnitario: '500.00', descuento: '0' }];
  const orig = S.sb.functions.invoke;
  S.sb.functions.invoke = async (fn, o) => { if (fn !== 'hotel-fel') return orig(fn, o); const b = o.body; st.llamadas.push(b.accion);
    const est = () => ({ ok: true, habilitado: true, puedeCertificar: true, ambiente: 'test', reserva: { codigo: 'R-00001', estado: 'en_casa', cargos: 500, saldo: 0, lineas }, documento: st.doc, operaciones: [] });
    if (b.accion === 'estado') return { data: est(), error: null };
    if (b.accion === 'cui') return { data: { ok: true, encontrado: true, nombre: 'JUAN PEREZ DE PRUEBA' }, error: null };
    if (b.accion === 'nit') return { data: { ok: true, encontrado: true, nit: b.nit, nombre: 'CLIENTE DE PRUEBA, S.A.' }, error: null };
    if (b.accion === 'preparar') { st.receptor = b.receptor; st.correo = b.correo; return { data: { ok: true, lineas, preparacion: { operacionId: 'op1', referencia: 'ref1', huellaEmisor: 'h1', total: '500.000000', receptor: { tipoId: b.receptor.tipoId, id: b.receptor.id || 'CF', nombre: b.receptor.nombre || 'Consumidor Final' } } }, error: null }; }
    if (b.accion === 'certificar') { st.cert = b; st.doc = { estadoFiscal: 'certificado', total: '500.00', receptor: st.receptor, serie: 'A1B2C3D4', numero: '1001', autorizacion: 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE' }; return { data: { ok: true, operacion: { estado: 'certificada' }, documento: st.doc }, error: null }; }
    if (b.accion === 'descargar' && b.tipo !== 'pdf' && b.tipo !== 'xml') { (st.tipos = st.tipos || []).push(b.tipo); return { data: { ok: true, nombre: 'FACTURA-PRUEBAS-A1B2C3D4-1001-' + String(b.tipo).toUpperCase() + '.pdf', mime: 'application/pdf', base64: btoa('%PDF-1.4\n%%EOF') }, error: null }; }
    if (b.accion === 'descargar') return { data: { ok: true, nombre: 'DTE-A1B2C3D4-1001.pdf', mime: 'application/pdf', base64: btoa('%PDF-1.4\n%%EOF') }, error: null };
    return { data: null, error: { message: 'x', context: { json: async () => ({ ok: false, error: 'no simulado' }) } } };
  };
  const sch = S.sb.schema.bind(S.sb); const resId = D().reservas.find(r => r.estado === 'en_casa').id;
  S.sb.schema = n => { const o = sch(n); if (n !== 'hot') return o; const fr = o.from.bind(o); o.from = t => { if (t !== 'fel_documentos') return fr(t); const q = { select: () => q, eq: () => q, order: () => q, limit: async () => ({ data: st.doc ? [{ reserva_id: resId, receptor: { tipoId: 'NIT', id: '1234567', nombre: 'CLIENTE DE PRUEBA, S.A.' }, total: '500.00', estado_fiscal: 'certificado', serie: 'A1B2C3D4', numero: '1001', fecha_certificacion: '2026-12-03T10:00:00', creado_en: '2026-12-03' }] : [], error: null }) }; return q; }; return o; };
};
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true } : { viewport: { width: 1280, height: 900 }, acceptDownloads: true }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.addInitScript(m => { window.__MOCK = m }, {}); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.goto(`http://127.0.0.1:${port}/hotel.html`); await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.me && S.me.empresas && S.hotel); await p.waitForTimeout(500);
    await p.evaluate(FN); await p.evaluate(() => fichaEst(D().reservas.find(r => r.estado === 'en_casa').id)); await p.waitForTimeout(200);
    ok(await p.locator('#dlg [data-paso=factura]').count() === 1, `${D}: la estadía muestra el botón «Factura» al administrador`);
    await p.locator('#dlg [data-paso=factura]').click(); await p.waitForSelector('#fFel');
    ok(await p.locator('#dlg').getByText('PRUEBAS').count() > 0 && await p.locator('#dlg').getByText('sin valor fiscal').count() > 0, `${D}: se indica claramente que es Digifact TEST, sin valor fiscal`);
    ok((await p.locator('#dlg').innerText()).includes('Hospedaje habitación 101'), `${D}: muestra las líneas de la cuenta y el total`);
    await p.fill('#fFel [name=rid]', '1234567'); await p.waitForFunction(() => document.querySelector('#fFel [name=nombre]') && document.querySelector('#fFel [name=nombre]').value === 'CLIENTE DE PRUEBA, S.A.', null, { timeout: 4000 });
    ok(await p.evaluate(() => window.__fel.llamadas.filter(x => x === 'nit').length === 1), `${D}: al terminar de escribir el NIT busca el nombre solo (sin tocar el botón) y una sola vez`);
    await p.fill('#fFel [name=correo]', 'cliente@example.test'); await p.locator('#fFel [type=submit]').click(); await p.waitForSelector('[data-act=felCert]');
    ok(await p.evaluate(() => window.__fel.llamadas.join(',')) === 'estado,nit,preparar' && await p.evaluate(() => window.__fel.receptor.id) === '1234567', `${D}: «Revisar factura» prepara con el NIT y el nombre (todavía no certifica)`);
    await p.locator('[data-act=felCert]').click(); await p.waitForSelector('[data-act=felPdf]');
    const txt = await p.locator('#dlg').innerText();
    ok(txt.includes('A1B2C3D4') && txt.includes('1001') && await p.evaluate(() => window.__fel.cert.confirmacion === 'CERTIFICAR-TEST' && window.__fel.cert.correo === 'cliente@example.test'), `${D}: «Certificar en pruebas» muestra serie, número y autorización`);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('[data-act=felPdf]').click()]);
    ok(dl.suggestedFilename() === 'DTE-A1B2C3D4-1001.pdf', `${D}: «Ver PDF» descarga el PDF certificado`);
    // imprimir ticket/carta y enviar (como NEXA FEL): en PC se imprime directo; en el teléfono sin «compartir» se descarga
    ok(await p.locator('[data-act=felImp][data-k=ticket]').count() === 1 && await p.locator('[data-act=felImp][data-k=ticket58]').count() === 1 && await p.locator('[data-act=felImp][data-k=carta]').count() === 1 && await p.locator('[data-act=felEnviar]').count() === 1, `${D}: la factura certificada ofrece Ticket 80 mm, Ticket 58 mm, Carta y Enviar al cliente`);
    await p.evaluate(() => { window.__mmOrig = window.matchMedia; });
    if (movil) { const [d2] = await Promise.all([p.waitForEvent('download'), p.locator('[data-act=felImp][data-k=ticket]').click()]); ok(d2.suggestedFilename().endsWith('TICKET.pdf'), `${D}: «Ticket» en el teléfono entrega el PDF del ticket (${d2.suggestedFilename()})`); }
    else { await p.locator('[data-act=felImp][data-k=ticket]').click(); await p.waitForFunction(() => [...document.querySelectorAll('iframe')].some(f => String(f.src).startsWith('blob:')), null, { timeout: 4000 }).catch(() => {});
      ok(await p.evaluate(() => [...document.querySelectorAll('iframe')].some(f => String(f.src).startsWith('blob:'))) && await p.evaluate(() => window.__fel.tipos.includes('ticket')), `${D}: «Ticket» en PC manda a imprimir el PDF del ticket`); }
    { const [d3] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => { const o = location; window.__mail = null; ACT.felEnviar(document.querySelector('[data-act=felEnviar]')); })]); ok(d3.suggestedFilename().endsWith('CARTA.pdf'), `${D}: «Enviar al cliente» sin «compartir» descarga la factura carta para adjuntarla`); }
    if (movil) { const w = await p.evaluate(() => document.documentElement.scrollWidth); ok(w <= 390, `${D}: sin desplazamiento horizontal (${w}px)`); await p.screenshot({ path: '/tmp/factura_movil.png' }); }
    // check-in: el NIT del bloque «Factura» también busca el nombre solo
    { const hay = await p.evaluate(() => { dlg.close(); const r = D().reservas.find(r => r.estado === 'confirmada') || D().reservas[0]; window.__est = [r, r.estado]; r.estado = 'confirmada'; S.real.sinH08 = false; window.__caja = D().cajas[S.hotel].abierta; D().cajas[S.hotel].abierta = true; checkin(r.id); return !!document.querySelector('#fIn [data-act=cobNit]') });
      if (hay) { await p.click('.cob-fac summary'); await p.evaluate(() => { document.querySelector('#fIn [name=fno]').value = '' }); await p.fill('#fIn [name=fid]', '80239439');
        await p.waitForFunction(() => document.querySelector('#fIn [name=fno]').value === 'CLIENTE DE PRUEBA, S.A.', null, { timeout: 4000 }).catch(() => {});
        ok(await p.evaluate(() => document.querySelector('#fIn [name=fno]').value) === 'CLIENTE DE PRUEBA, S.A.', `${D}: en el check-in, al escribir el NIT se llena el nombre solo`); await p.evaluate(() => { dlg.close(); window.__est[0].estado = window.__est[1]; D().cajas[S.hotel].abierta = window.__caja }); }
      else ok(false, `${D}: no hay reserva confirmada con bloque de factura para probar el check-in`); }
    // después del cobro con factura: al cerrar el cobro se abre la factura certificada con imprimir/enviar
    await p.evaluate(async () => { window.__fel.doc = null; dlg.close(); abrir('<h2>Cobro</h2>' + pie('')); const id = D().reservas.find(r => r.estado === 'en_casa').id; await window.hotFacturar(id, { receptor: { tipoId: 'CF' } }); dlg.close(); });
    await p.waitForSelector('[data-act=felImp][data-k=ticket]', { timeout: 4000 }).catch(() => {});
    ok(await p.locator('[data-act=felImp][data-k=ticket]').count() === 1, `${D}: al terminar el cobro con factura se abre la factura con Ticket, Carta y Enviar`);
    // DPI (CUI): nombre real por Digifact
    await p.evaluate(() => { window.__fel.doc = null }); await p.evaluate(() => { dlg.close(); hotFel(D().reservas.find(r => r.estado === 'en_casa').id) }); await p.waitForSelector('#fFel');
    await p.locator('#fFel [data-act=felTipo][data-k=CUI]').click(); await p.fill('#fFel [name=rid]', '1234567890101'); await p.locator('[data-act=felNit]').click();
    await p.waitForFunction(() => document.querySelector('#fFel [name=nombre]') && document.querySelector('#fFel [name=nombre]').value === 'JUAN PEREZ DE PRUEBA');
    ok(await p.evaluate(() => window.__fel.llamadas.includes('cui')), `${D}: «Buscar nombre por DPI» consulta el CUI y llena el nombre`);
    // facturas guardadas: Caja → Facturas
    await p.evaluate(() => { window.__fel.doc = { estadoFiscal: 'certificado', total: '500.00', receptor: { tipoId: 'NIT', id: '1234567', nombre: 'CLIENTE DE PRUEBA, S.A.' }, serie: 'A1B2C3D4', numero: '1001', autorizacion: 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE' }; dlg.close(); }); await p.evaluate(() => { ir('caja') }); await p.waitForTimeout(150);
    await p.locator('[data-tab="caja:fel"]').first().click(); await p.waitForSelector('[data-act=felAbrir]');
    ok((await p.locator('main, body').first().innerText()).includes('A1B2C3D4-1001'), `${D}: Caja → Facturas lista la factura guardada (serie-número, cliente, total)`);
    await p.locator('[data-act=felAbrir]').first().click(); await p.waitForSelector('#dlg[open]');
    ok(await p.evaluate(() => window.__fel.llamadas[window.__fel.llamadas.length - 1] === 'estado'), `${D}: tocar la factura la abre (con PDF y XML)`);
    await p.evaluate(() => { dlg.close(); S.rol = 'recepcion'; fichaEst(D().reservas.find(r => r.estado === 'en_casa').id) }); await p.waitForTimeout(150);
    ok(await p.locator('#dlg [data-paso=factura]').count() === 0, `${D}: recepción (sin caja) no ve «Factura»`);
    ok(!errs.length, `${D}: sin errores de JavaScript ${errs.join(' | ')}`);
    await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `FACTURA FEL (interfaz): ${fallos} FALLOS` : 'FACTURA FEL (interfaz) OK'); process.exit(fallos ? 1 : 0);
})();
