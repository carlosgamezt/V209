/* Hotel v637 · reserva y check-in más rápidos (Carlos 14-dic-2026):
   1) «Llega ahora»: huésped sin reservación → habitación lista + nombre → check-in directo (sin volver a Inicio).
   2) Reservación corta: al elegir habitación (teléfono) el calendario se pliega; canal en botones que recuerda el último; «Más datos»; total y «Crear» fijos abajo.
   3) Check-in compacto: formas de pago en una fila (Más…) y «Pagado ✓» si no hay saldo.
   4) Sin recarga completa tras crear o hacer check-in (modo real simulado: se cuentan las consultas).
   Uso: node pruebas/hotel/interfaz/reserva_rapida.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const cap = async (p, n) => { if (CAP) await p.screenshot({ path: `${CAP}/${n}.png` }) };
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const oscuro of [false, true]) for (const movil of [true, false]) for (const modo of ['demo', 'real']) {
    if (oscuro && modo === 'real') continue;
    const real = modo === 'real', D = (movil ? 'celular' : 'PC') + ' ' + modo + (oscuro ? ' oscuro' : ''), K = (movil ? 'cel' : 'pc') + '-' + modo + (oscuro ? '-oscuro' : '');
    const ctx = await b.newContext({ ...(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }), deviceScaleFactor: CAP ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light' }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    if (real) { await p.addInitScript(() => { window.__MOCK = {} }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })); await p.goto(`http://127.0.0.1:${port}/hotel.html`) }
    else await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(400);
    if (real) await p.evaluate(async () => { if (!D().cajas[S.hotel].abierta) { await S.sb.schema('hot').from('cajas').insert({ empresa_id: 'E1', hotel_id: hAct().dbid, fondo: 0, abierta_en: new Date().toISOString() }); await recargar() } });
    // --- 1 · Llega ahora ---
    await p.evaluate(() => ir('inicio')); await p.waitForTimeout(150);
    ok(await p.locator('.heading [data-act=llegaAhora]').isVisible(), `${D}: Inicio muestra «Llega ahora» junto a «Nueva reservación»`);
    await cap(p, `${K}-1-inicio`);
    await p.click('.heading [data-act=llegaAhora]'); await p.waitForSelector('#fRes[data-llega]');
    const lis = await p.evaluate(() => { const f = $('#fRes'); return [...f.querySelectorAll('.ll-hab')].map(x => habDe(Number(x.dataset.rphab))) .every(h => h.estado === 'disponible') });
    ok(lis, `${D}: «Llega ahora» solo ofrece habitaciones listas (limpias) para esta noche`);
    ok(await p.locator('#fRes .res-extra').isHidden() && await p.locator('#fRes .grp-modo').count() === 0, `${D}: sin anticipo, canal ni grupo (no hacen falta para quien llega)`);
    await p.click('#fRes [data-lln="1"]'); ok(await p.evaluate(() => dif($('#fRes').pn.value, $('#fRes').un.value) + 1 === 2 && $('#fRes').pn.value === HOY), `${D}: «+» suma una noche (la primera sigue siendo hoy)`);
    await p.click('#fRes .ll-hab >> nth=0'); await p.waitForTimeout(100);
    ok(await p.evaluate(() => !!$('#fRes').hab.value) && /total/.test(await p.innerText('#resTot')), `${D}: al tocar la habitación queda elegida y el pie muestra el total`);
    await p.fill('#fRes [name=hun]', 'Ana Llega Ahora'); await p.evaluate(() => $('#huSug').hidden = true);
    await cap(p, `${K}-2-llega-ahora`);
    const antes = real ? await p.evaluate(() => window.__log.length) : 0;
    await p.click('#fRes [type=submit]'); await p.waitForSelector('#fIn', { timeout: 5000 }).catch(() => {});
    ok(await p.locator('#fIn').count() === 1, `${D}: «Continuar al check-in» abre directo el check-in del huésped nuevo`);
    if (real) { const q = await p.evaluate(n => window.__log.slice(n), antes); ok(!q.includes('select hoteles') && q.filter(x => x.startsWith('select')).length <= 5, `${D}: crear + abrir check-in sin recarga completa (${q.length} llamadas: ${q.join(', ')})`) }
    const rid = await p.evaluate(() => Number($('#fIn').dataset.id));
    ok(await p.evaluate(id => { const r = D().reservas.find(x => x.id === id); return r && r.estado === 'confirmada' && hues(r.huesped).nombre === 'Ana Llega Ahora' && (!r.origen || r.origen === 'mostrador') }, rid), `${D}: la reservación quedó confirmada a nombre del huésped, canal «En recepción»`);
    // --- 3 · check-in compacto (con saldo) ---
    ok(await p.locator('#fIn .cob-modos.cob-4').count() === 1 && await p.locator('#fIn .cob-x >> nth=0').isHidden() && await p.locator('#fIn .cob-masm').isVisible(), `${D}: formas de pago en una fila: Efectivo, Tarjeta, Transferencia y «Más…»`);
    await cap(p, `${K}-3-checkin-compacto`);
    await p.click('#fIn .cob-masm'); ok(await p.locator('#fIn .cob-x >> nth=0').isVisible(), `${D}: «Más…» muestra Depósito, Mixto y Después`);
    await p.click('#fIn .cob-modo:has(input[value=Efectivo])');
    const antes2 = real ? await p.evaluate(() => window.__log.length) : 0;
    await p.click('#fIn [type=submit]'); await p.waitForSelector('.ci-fin', { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(400);
    ok(await p.locator('.ci-fin').count() === 1, `${D}: el check-in queda hecho («Check-in listo»)`);
    ok(await p.evaluate(id => { const r = D().reservas.find(x => x.id === id); return r && r.estado === 'en_casa' }, rid), `${D}: la estadía queda en casa`);
    if (real) { const q = await p.evaluate(n => window.__log.slice(n), antes2); ok(q.includes('rpc checkin_con_cobro') && !q.includes('select tipos_habitacion') && !q.includes('select politicas'), `${D}: check-in sin recarga completa (${q.join(', ')})`); ok(await p.evaluate(id => D().movs.some(m => m.reserva === id && m.monto > 0) && habDe(D().reservas.find(x => x.id === id).hab).estado === 'ocupada', rid), `${D}: tras la actualización parcial se ven el pago y la habitación ocupada`) }
    await p.evaluate(() => { const d = $('#dlg'); if (d.open) d.close() });
    // --- 3b · reservación ya pagada → «Pagado ✓» ---
    if (!real) {
      const pid = await p.evaluate(() => { const r = resH().find(r => r.pn <= HOY && ['confirmada', 'tentativa'].includes(r.estado)); if (!r) return null; habDe(r.hab).estado = 'disponible'; mov(r, 'Anticipo ' + r.codigo, 'Efectivo', saldo(r)); return r.id });
      if (pid) { await p.evaluate(id => checkin(id), pid); await p.waitForSelector('#fIn'); ok(await p.locator('#fIn .cob-pagado').isVisible() && /Pagado/.test(await p.innerText('#fIn .cob-pagado')), `${D}: reservación ya pagada muestra «Pagado ✓» en lugar del cobro`); await cap(p, `${K}-4-checkin-pagado`); await p.click('#fIn [type=submit]'); await p.waitForSelector('.ci-fin', { timeout: 4000 }).catch(() => {}); ok(await p.evaluate(id => D().reservas.find(x => x.id === id).estado === 'en_casa', pid), `${D}: y el check-in se hace sin cobro`); await p.evaluate(() => { const d = $('#dlg'); if (d.open) d.close() }) }
    }
    // --- 2 · reservación corta ---
    await p.evaluate(() => { try { localStorage.removeItem('hot_canal') } catch (e) {} ; nuevaRes() }); await p.waitForSelector('#fRes');
    ok(await p.locator('#fRes [name=ori] option').count() === 7 && await p.locator('#fRes [data-canal].on').getAttribute('data-canal') === 'telefono', `${D}: canal en botones, «Teléfono» por omisión`);
    ok(await p.locator('#fRes details.res-mas [name=est]').count() === 1 && await p.locator('#fRes details.res-mas [name=hll]').count() === 1 && !(await p.locator('#fRes details.res-mas').getAttribute('open')), `${D}: estado, hora de llegada y notas van en «Más datos» (cerrado)`);
    if (movil) {
      await p.click('#fRes .rp-mov [data-rphab] >> nth=0'); await p.waitForTimeout(150);
      ok(await p.locator('#fRes [data-rpcambiar]').isVisible() && await p.locator('#fRes .rp-mes').count() === 0, `${D}: al elegir la habitación el calendario se pliega en «Cambiar noches o habitación»`);
      const alto = await p.evaluate(() => $('#dlg').scrollHeight); ok(alto < 1700, `${D}: la hoja es más corta (${alto} px; antes ~2,200)`);
    } else { await p.evaluate(() => { const f = $('#fRes'), h = habsH().find(h => h.estado === 'disponible' && libre(h.id, HOY, HOY) && (D().tipos.find(t => t.id === h.tipo) || { cap: 9 }).cap >= 2); f.dataset.h = h.id; f.hab.innerHTML = ''; resRecalc() }) }
    ok(/total/.test(await p.innerText('#resTot')) && await p.locator('#fRes .ci-pie [type=submit]').isVisible(), `${D}: total y «Crear reservación» fijos abajo, sin bajar`);
    await p.click('#fRes [data-canal=whatsapp]'); ok(await p.evaluate(() => $('#fRes').ori.value === 'whatsapp' && localStorage.getItem('hot_canal') === 'whatsapp'), `${D}: tocar un canal lo elige y lo recuerda`);
    await p.click('#fRes [data-antq="100"]'); ok(await p.evaluate(() => Math.abs(Number($('#fRes').ant.value) - Number($('#fRes').dataset.tot)) < 0.01), `${D}: «Todo» pone el anticipo igual al total`);
    await p.click('#fRes [data-antq="0"]'); ok(await p.evaluate(() => Number($('#fRes').ant.value) === 0) && /sin anticipo/.test(await p.innerText('#resTot')), `${D}: «Sin anticipo» lo deja en cero`);
    await p.fill('#fRes [name=hun]', 'Huésped Por Teléfono'); await p.evaluate(() => $('#huSug').hidden = true);
    await cap(p, `${K}-5-reservacion-corta`);
    const n0 = await p.evaluate(() => D().reservas.length), antes3 = real ? await p.evaluate(() => window.__log.length) : 0;
    await p.click('#fRes [type=submit]'); await p.waitForTimeout(600);
    ok(await p.evaluate(n => D().reservas.length === n + 1 && D().reservas.some(r => hues(r.huesped).nombre === 'Huésped Por Teléfono' && (!S.real || r.origen === 'whatsapp')), n0), `${D}: la reservación se crea con el canal elegido`);
    if (real) { const q = await p.evaluate(n => window.__log.slice(n), antes3); ok(!q.includes('select tipos_habitacion') && !q.includes('select modulos'), `${D}: crear reservación sin recarga completa (${q.join(', ')})`) }
    await p.evaluate(() => nuevaRes()); ok(await p.locator('#fRes [data-canal].on').getAttribute('data-canal') === 'whatsapp', `${D}: la siguiente reservación ya trae el último canal`); await p.evaluate(() => $('#dlg').close());
    ok(!errs.length, `${D}: sin errores de página ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'RESERVA RÁPIDA OK'); process.exit(fallos ? 1 : 0);
})();
