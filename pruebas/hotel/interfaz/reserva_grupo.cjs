/* Hotel v555 (H16): reservación de grupo. Un encargado reserva varias habitaciones a la vez; cada una puede llevar el nombre de quien la ocupa.
   Demostración (pantalla) y servidor simulado (mock_sb.js) para comprobar lo que se envía: hot.nuevo_grupo y un solo insert con todas las habitaciones.
   Uso: node pruebas/hotel/interfaz/reserva_grupo.cjs */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC', opt = movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } };
    // ---- demostración ----
    { const ctx = await b.newContext(opt), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
      await p.route(/fonts\.|jsdelivr/, r => r.abort()); await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`); await p.waitForFunction(() => typeof nuevaRes === 'function' && S.hotel); await p.waitForTimeout(400);
      await p.evaluate(() => nuevaRes(null, sumar(HOY, 3), sumar(HOY, 5))); await p.waitForTimeout(200);
      ok(await p.locator('#fRes [data-grp="1"]').isVisible() && await p.locator('#grpBox').isHidden(), `${D} demo: «Grupo · varias habitaciones» aparece y empieza en «Una habitación»`);
      await p.click('#fRes [data-grp="1"]'); await p.waitForTimeout(150);
      ok(await p.locator('#grpBox').isVisible() && (await p.innerText('#huLbl')) === 'Encargado del grupo' && /de grupo/.test(await p.innerText('#fRes [type=submit]')) && await p.locator('#fRes .res-per').first().isHidden(), `${D} demo: en grupo pide encargado y oculta adultos/niños`);
      await p.fill('#fRes [name=hun]', 'Carlos Encargado'); await p.click('#fRes [type=submit]'); await p.waitForTimeout(150); ok(/al menos 2 habitaciones/.test(await p.innerText('#hotErr')), `${D} demo: exige al menos 2 habitaciones`);
      for (let i = 0; i < 5; i++) { await p.locator('#grpBox [data-gh]:not(.on)').nth(1).click(); await p.waitForTimeout(60) }
      ok((await p.locator('#grpBox .grp-card').count()) === 5 && /5 habitaciones/.test(await p.innerText('#resResumen')), `${D} demo: elige 5 habitaciones y el resumen las suma`);
      // v556: lo elegido se ve azul aunque el dedo/ratón siga encima, y la lista de arriba lo marca
      { const on = p.locator('#grpBox .grp-hab.on').first(); await on.hover(); await p.waitForTimeout(80); ok((await on.evaluate(e => getComputedStyle(e).backgroundColor)) === 'rgb(0, 113, 227)', `${D} demo: la habitación elegida sigue azul tras tocarla`) }
      if (movil) { const sel = await p.evaluate(() => [...document.querySelectorAll('.rp-mov .rp-hab.on')].map(b => b.dataset.rphab).sort().join(',') === $('#fRes')._grp.sel.map(x => String(x.h)).sort().join(',') && /En el grupo/.test(document.querySelector('.rp-mov .rp-hab.on').innerText));
        ok(sel, `${D} demo: la lista con precios marca «✓ En el grupo» en todas las elegidas`);
        const libre = p.locator('.rp-mov .rp-hab:not(.on):not([disabled])').first(); const id = await libre.getAttribute('data-rphab'); await libre.click(); await p.waitForTimeout(100);
        ok(await p.evaluate(id => $('#fRes')._grp.sel.some(x => String(x.h) === id), id), `${D} demo: tocar una habitación de la lista la agrega al grupo`);
        await p.locator(`.rp-mov .rp-hab[data-rphab="${id}"]`).click(); await p.waitForTimeout(100);
        ok(await p.evaluate(id => !$('#fRes')._grp.sel.some(x => String(x.h) === id) && $('#fRes')._grp.sel.length === 5, id), `${D} demo: tocarla otra vez la quita del grupo`) }
      else ok((await p.locator('.rp-pc .rp-sel').count()) >= 5, `${D} demo: el calendario marca todas las habitaciones del grupo`);
      await p.fill('#fRes [name=hun]', 'Carlos Encargado'); const L = p.locator('#grpBox [data-gnom]').nth(1); await L.click(); await p.keyboard.type('Ana López');
      ok((await L.inputValue()) === 'Ana López' && (await p.locator('#grpBox [data-gnom]').first().getAttribute('placeholder')) === 'A nombre de Carlos Encargado', `${D} demo: nombre propio en una habitación; las demás quedan a nombre del encargado`);
      const up = p.locator('#grpBox [data-gp][data-d="1"]:not([disabled])').first(); const antes = await p.innerText('#resResumen'); if (await up.count()) { await up.click(); await p.waitForTimeout(100) }
      ok((await L.inputValue()) === 'Ana López', `${D} demo: cambiar personas no borra los nombres escritos`);
      const tot = await p.evaluate(() => { const f = $('#fRes'); return f._grp.sel.reduce((a, x) => a + grpPrecio(x, f.pn.value, f.un.value).total, 0) });
      ok(await p.evaluate(t => t > 0 && document.querySelector('#resResumen').innerText.includes(Q(t)), tot), `${D} demo: el total del grupo es la suma de las habitaciones`);
      await p.click('#fRes [type=submit]'); await p.waitForTimeout(300);
      const gr = await p.evaluate(() => D().reservas.filter(r => r.grupo === 'G-0001').map(r => ({ id: r.id, ocu: r.ocu, h: r.huesped })));
      ok(gr.length === 5 && gr.filter(x => x.ocu === 'Ana López').length === 1 && new Set(gr.map(x => x.h)).size === 1 && /Grupo G-0001 creado: 5 habitaciones/.test(await p.innerText('body')), `${D} demo: crea el grupo G-0001 con 5 reservas del mismo encargado`);
      const id2 = gr.find(x => !x.ocu).id; await p.evaluate(id => fichaRes(id), id2); await p.waitForTimeout(200);
      ok(/Grupo G-0001/.test(await p.innerText('#dlg')) && /Encargado: Carlos Encargado/.test(await p.innerText('#dlg')) && (await p.locator('#fGrpNom input').count()) === 5, `${D} demo: la ficha muestra el grupo, el encargado y las 5 habitaciones`);
      ok(await p.evaluate(() => !document.activeElement || document.activeElement.tagName !== 'INPUT'), `${D} demo: abrir la ficha no abre el teclado`);
      await p.fill(`#fGrpNom [name=o${id2}]`, 'Luis Pérez'); await p.click('#fGrpNom [type=submit]'); await p.waitForTimeout(200);
      ok((await p.evaluate(id => D().reservas.find(r => r.id === id).ocu, id2)) === 'Luis Pérez' && /Luis Pérez/.test(await p.innerText('#dlg h2')), `${D} demo: se cambia el nombre de una habitación desde la ficha`);
      await p.evaluate(() => { dlg.close(); ir('reservaciones') }); await p.waitForTimeout(200);
      ok(/Luis Pérez/.test(await p.innerText('main')) || movil, `${D} demo: el calendario muestra el nombre de quien ocupa`);
      ok(!errs.length, `${D} demo: sin errores ${errs.join(' | ')}`); await ctx.close() }
    // ---- servidor simulado ----
    for (const sinH16 of [false, true]) { const ctx = await b.newContext(opt), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
      await p.addInitScript(m => { window.__MOCK = m }, { sinH16 }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.route(/fonts\.|jsdelivr/, r => r.abort());
      await p.goto(`http://127.0.0.1:${port}/hotel.html`); await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.me && S.hotel); await p.waitForTimeout(500);
      await p.evaluate(() => nuevaRes(null, HOY, sumar(HOY, 1))); await p.waitForTimeout(200);
      if (sinH16) { ok(await p.locator('#fRes [data-grp]').count() === 0 && (await p.evaluate(() => D().reservas.length)) === 1, `${D} real sin H16: no ofrece grupo y sigue cargando las reservas`); ok(!errs.length, `${D} real sin H16: sin errores ${errs.join(' | ')}`); await ctx.close(); continue }
      await p.click('#fRes [data-grp="1"]'); for (let i = 0; i < 3; i++) { await p.locator('#grpBox [data-gh]:not(.on)').first().click(); await p.waitForTimeout(60) }
      await p.fill('#fRes [name=hun]', 'Encargada Real'); await p.evaluate(() => document.querySelector('#huSug').hidden = true); await p.locator('#grpBox [data-gnom]').first().click(); await p.keyboard.type('María Uno');
      await p.click('#fRes [type=submit]'); await p.waitForTimeout(500);
      const db = await p.evaluate(() => ({ log: window.__log.join(','), rs: window.__db.reservas.filter(r => r.grupo).map(r => ({ g: r.grupo, o: r.ocupante, h: r.huesped_id, ad: r.adultos })) }));
      ok(/rpc nuevo_grupo/.test(db.log) && db.rs.length === 3 && db.rs.every(r => r.g === 'G-0001') && db.rs.filter(r => r.o === 'María Uno').length === 1 && db.rs.filter(r => r.o === null).length === 2 && new Set(db.rs.map(r => r.h)).size === 1, `${D} real: pide el código a hot.nuevo_grupo y guarda 3 reservas del mismo encargado (${db.rs.length})`);
      ok((db.log.match(/insert reservas/g) || []).length === 1, `${D} real: todas las habitaciones van en un solo envío (si una falla, no se crea ninguna)`);
      ok(await p.evaluate(() => D().reservas.filter(r => r.grupo === 'G-0001').length === 3 && D().reservas.some(r => r.ocu === 'María Uno')), `${D} real: al recargar se ven el grupo y los nombres`);
      const id = await p.evaluate(() => D().reservas.find(r => r.grupo && !r.ocu).id); await p.evaluate(id => fichaRes(id), id); await p.waitForTimeout(200);
      await p.fill(`#fGrpNom [name=o${id}]`, 'Pedro Dos'); await p.click('#fGrpNom [type=submit]'); await p.waitForTimeout(400);
      ok((await p.evaluate(id => window.__db.reservas.find(r => r.id === id).ocupante, id)) === 'Pedro Dos', `${D} real: cambiar el nombre actualiza solo «ocupante» de esa reserva`);
      // check-in de una habitación con nombre propio: el documento queda en esa reserva, no en el encargado
      const im = await p.evaluate(() => D().reservas.find(r => r.ocu === 'María Uno').id);
      // v566: el DPI está APAGADO por omisión (interruptor por hotel): el check-in no lo pide
      await p.evaluate(id => { dlg.close(); D().config.dpi = false; checkin(id) }, im); await p.waitForTimeout(200);
      ok(!(await p.isVisible('#fIn [name=num]')) && !(await p.evaluate(() => $('#fIn [name=num]').required)), `${D} real: con el interruptor apagado, el check-in no pide DPI`);
      // Gestión → Configuración: el interruptor se guarda en hot.politicas (pedir_dpi_checkin)
      await p.evaluate(() => { dlg.close(); ir('gestion', 'config') }); await p.waitForSelector('#fCfg [name=dpi]', { timeout: 3000 }).catch(() => {});
      if (await p.$('#fCfg [name=dpi]')) { await p.check('#fCfg [name=dpi]'); await p.click('#fCfg [type=submit]'); await p.waitForTimeout(500); ok(await p.evaluate(() => D().config.dpi === true && window.__db.politicas.some(x => x.pedir_dpi_checkin === true)), `${D} real: Configuración activa «Pedir DPI o pasaporte» y queda guardado`); }
      else ok(false, `${D} real: Configuración muestra el interruptor del DPI`);
      await p.evaluate(id => { dlg.close(); D().config.dpi = true; checkin(id) }, im); await p.waitForTimeout(200);
      ok(/Check-in/.test(await p.innerText('#dlg .ci-cab')) && /María Uno/.test(await p.innerText('#dlg h2')), `${D} real: el check-in muestra a quien ocupa la habitación`);
      await p.fill('#fIn [name=num]', '2999888770101'); await p.click('#fIn [type=submit]'); await p.waitForTimeout(500);
      const ck = await p.evaluate(id => { const r = window.__db.reservas.find(x => x.id === id); return { doc: r.ocupante_doc, est: r.estado, enc: window.__db.huespedes.find(h => h.id === r.huesped_id).doc_num || null } }, im);
      const lg = await p.evaluate(() => window.__log.slice(-6).join(','));ok(ck.doc === 'DPI 2999888770101' && ck.enc === null && /update reservas,rpc checkin_con_cobro/.test(lg), `${D} real: el DPI se guarda en la reserva (ocupante) y no cambia el del encargado; luego llama a hot.checkin_con_cobro ${JSON.stringify(ck)}`);
      ok(!errs.length, `${D} real: sin errores ${errs.join(' | ')}`); await ctx.close() }
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'RESERVA DE GRUPO OK'); process.exit(fallos ? 1 : 0);
})();
