/* Hotel v557: editar los datos de un huésped ya guardado desde «Nueva reservación» (botón Editar en su ficha). Demostración y servidor simulado (mock_sb.js).
   Uso: node pruebas/hotel/interfaz/huesped_editar.cjs */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) for (const real of [false, true]) {
    const D = (movil ? 'celular' : 'PC') + (real ? ' real' : ' demo'), ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    if (real) { await p.addInitScript(m => { window.__MOCK = m }, {}); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.goto(`http://127.0.0.1:${port}/hotel.html`) }
    else await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`);
    await p.waitForFunction(() => typeof nuevaRes === 'function' && typeof S !== 'undefined' && S.hotel && D().huespedes.length); await p.waitForTimeout(400);
    const id = await p.evaluate(() => { nuevaRes(null, sumar(HOY, 3), sumar(HOY, 4)); const h = D().huespedes[0]; h.nit = 'CF'; huElegir($('#fRes'), h.id); return h.id }); await p.waitForTimeout(150);
    ok(await p.locator('#huFicha [data-act=huEditar]').isVisible() && /Consumidor final/.test(await p.innerText('#huFicha')), `${D}: la ficha del huésped tiene «Editar» (sale CF)`);
    await p.click('#huFicha [data-act=huEditar]'); await p.waitForTimeout(100);
    await p.fill('#huFicha [data-he=nit]', '12345abc'); await p.click('#huFicha [data-act=huEditOk]'); await p.waitForTimeout(150);
    ok(/Revisa el NIT/.test(await p.innerText('#huEditErr')), `${D}: no acepta un NIT con letras`);
    await p.fill('#huFicha [data-he=nit]', '4389174'); await p.fill('#huFicha [data-he=tel]', '5555-1234'); /* v663: el teléfono queda «5555 1234» (espacio a los 4 dígitos) */ await p.click('#huFicha [data-act=huEditOk]'); await p.waitForTimeout(300);
    ok(/NIT 4389174/.test(await p.innerText('#huFicha')) && /5555 1234/.test(await p.innerText('#huFicha')), `${D}: guarda el NIT y el teléfono y vuelve a la ficha`);
    if (real) ok(await p.evaluate(id => { const h = window.__db.huespedes.find(x => x.id === id); return h.nit === '4389174' && h.telefono === '5555 1234' && window.__log.includes('update huespedes') }, id), `${D}: se guarda en hot.huespedes`);
    await p.click('#huFicha [data-act=huEditar]'); await p.click('#huFicha [data-act=huEditNo]'); await p.waitForTimeout(100);
    ok(/NIT 4389174/.test(await p.innerText('#huFicha')), `${D}: «Cancelar» vuelve sin cambios`);
    ok(await p.evaluate(() => $('#fRes').hu.value !== 'nuevo'), `${D}: la reservación sigue con el mismo huésped`);
    // v557: «NIT o DPI para factura» con nombre automático, siempre aparte del nombre del huésped
    if (real) await p.evaluate(() => { window.__MOCK.felHotel = true });
    await p.evaluate(() => { dlg.close(); nuevaRes(null, sumar(HOY, 3), sumar(HOY, 4)); huElegir($('#fRes'), 'nuevo') }); await p.waitForTimeout(100);
    await p.fill('#fRes [name=hun]', 'Juan Huésped'); await p.evaluate(() => $('#huSug').hidden = true);
    await p.fill('#fRes [name=hunit]', '4389174'); await p.waitForTimeout(1100);
    const nn = await p.evaluate(() => { const i = $('#fRes [name=hunn]'); return { v: i.value, ro: i.readOnly, vis: !i.closest('.nit-nom').hidden, hun: $('#fRes').hun.value } });
    ok(nn.vis && nn.ro && nn.v.length > 3 && nn.hun === 'Juan Huésped', `${D}: el NIT trae su nombre aparte, fijo, y no cambia el nombre del huésped (${nn.v})`);
    if (real) ok(await p.evaluate(() => { const x = window.__fel.at(-1); return x.accion === 'nit' && x.nit === '4389174' && x.hotel && !x.reserva }), `${D}: consulta el NIT con el hotel (sin reserva)`);
    await p.dblclick('#fRes [name=hunn]'); await p.waitForTimeout(80);
    ok(await p.evaluate(() => !$('#fRes [name=hunn]').readOnly) && /Editando/.test(await p.innerText('#fRes')), `${D}: doble toque desbloquea el nombre del NIT`);
    await p.fill('#fRes [name=hunit]', '2999888770101'); await p.waitForTimeout(1100);
    const cu = await p.evaluate(() => ({ v: $('#fRes [name=hunn]').value, ro: $('#fRes [name=hunn]').readOnly, hun: $('#fRes').hun.value }));
    ok(cu.ro && cu.v.length > 3 && cu.hun === 'Juan Huésped', `${D}: con DPI trae su nombre aparte y fijo (${cu.v})`);
    await p.dblclick('#fRes [name=hunn]'); await p.waitForTimeout(80); ok(await p.evaluate(() => $('#fRes [name=hunn]').readOnly), `${D}: el nombre del DPI no se desbloquea`);
    await p.fill('#fRes [name=hud]', '2999888770101'); await p.waitForTimeout(900); ok((await p.evaluate(() => $('#fRes').hun.value)) === 'Juan Huésped', `${D}: escribir el documento del huésped no cambia su nombre`);
    if (real) { await p.evaluate(() => { window.__MOCK.felHotel = false }); await p.fill('#fRes [name=hunit]', '1234560'); await p.waitForTimeout(1100);
      ok(/aún no está activa/.test(await p.innerText('#fRes')) && await p.evaluate(() => !$('#fRes [name=hunn]').readOnly), `${D}: si la función aún no busca sin reserva, deja escribir el nombre`);
      await p.fill('#fRes [name=hunn]', 'EMPRESA ESCRITA');
      const hab = await p.evaluate(() => { const f = $('#fRes'), o = [...f.hab.options].find(x => x.value); if (o) { f.hab.value = o.value } return o && o.value });
      if (hab) { await p.evaluate(() => $('#fRes').requestSubmit()); await p.waitForTimeout(600);
        ok(await p.evaluate(() => window.__db.huespedes.some(h => h.nombre === 'Juan Huésped' && h.nit === '1234560' && h.nit_nombre === 'EMPRESA ESCRITA')), `${D}: el huésped nuevo se guarda con su nombre y aparte el nombre del NIT`) } else ok(false, `${D}: sin habitación libre para la prueba`) }
    ok(!errs.length, `${D}: sin errores ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'EDITAR HUESPED OK'); process.exit(fallos ? 1 : 0);
})();
