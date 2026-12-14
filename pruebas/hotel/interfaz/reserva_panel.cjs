/* Hotel v638 (v639: hora con a. m./p. m. en .rp-hora; «Total a cobrar» fijo sin el %) · · reservar en la misma pantalla (Carlos 14-dic-2026): en el calendario de Reservaciones se toca la primera
   noche y luego la última; sale un panel (PC a la derecha, teléfono desde abajo) sin abrir la ventana «Nueva reservación».
   Panel: recuadro «N noches · Llega · Sale», huésped que crece con nombres largos, anticipo solo por monto con «Abonó N %»,
   sin botones de canal (queda el último usado), NIT + nombre del contribuyente, en PC hora y notas a la vista.
   Uso: node pruebas/hotel/interfaz/reserva_panel.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const NOM = 'María Fernanda de los Ángeles Castañeda Hernández de Rodríguez';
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
    await p.evaluate(() => { try { localStorage.setItem('hot_canal', 'whatsapp') } catch (e) { } ir('reservaciones') }); await p.waitForTimeout(250);
    const sel = movil ? '.cal-movil [data-celda]' : '.cal-wrap [data-celda]';
    const cel = await p.evaluate(s => { const l = [...document.querySelectorAll(s)].filter(x => x.offsetParent); const h = l.find(x => { const [hh, d] = x.dataset.celda.split('|'); return d > HOY && libre(+hh, d, sumar(d, 1)) && libre(+hh, sumar(d, 1), sumar(d, 1)) }); const [hh, d] = h.dataset.celda.split('|'); return [hh, d, sumar(d, 1)] }, sel);
    await p.click(`${sel}[data-celda="${cel[0]}|${cel[1]}"]`, { force: true }); await p.waitForTimeout(200);
    ok(!(await p.evaluate(() => dlg.open)) && await p.locator('#resPanel').isVisible(), `${D}: el primer toque abre el panel, no la ventana`);
    await p.evaluate(c => document.querySelector(`${c[3]}[data-celda="${c[0]}|${c[2]}"]`).click(), [...cel, sel]); await p.waitForTimeout(250);
    ok(await p.evaluate(() => document.querySelectorAll('.cal-sel').length >= 1), `${D}: la selección se ve en el calendario`);
    const caja = await p.locator('#resPanel .rp-noches').innerText();
    ok(/2 noches/.test(caja) && /Llega/.test(caja) && /Sale/.test(caja), `${D}: recuadro de noches (${caja.replace(/\s+/g, ' ')})`);
    ok(/Habitación/.test(await p.locator('#resPanel .ci-cab h2').innerText()), `${D}: el título dice la habitación`);
    ok(!(await p.locator('#resPanel .ant-rap').isVisible()) && !(await p.locator('#resPanel .res-canal').isVisible()), `${D}: sin botones de anticipo ni de canal`);
    await p.fill('#resPanel [name=hun]', NOM); await p.evaluate(() => { $('#huSug').hidden = true }); await p.waitForTimeout(150);
    const hh = await p.evaluate(() => { const t = $('#resPanel [name=hun]'); return [t.tagName, t.clientHeight, t.scrollHeight] });
    ok(hh[0] === 'TEXTAREA' && hh[2] <= hh[1] + 4 && hh[1] > 50, `${D}: el nombre largo se ve completo (${hh.join(' · ')})`);
    await p.fill('#resPanel [name=hunit]', '1234560'); await p.waitForTimeout(1000);
    ok(await p.locator('#resPanel [name=hunn]').isVisible() && (real || (await p.inputValue('#resPanel [name=hunn]')).length > 3), `${D}: NIT con el nombre del contribuyente a la vista${real ? ' (búsqueda simulada sin servidor: se escribe)' : ' y lleno'}`);
    const tot = await p.evaluate(() => Number($('#fRes').dataset.tot)); const mitad = Math.round(tot * 50) / 100;
    ok(await p.inputValue('#resPanel [name=ant]') === '', `${D}: el anticipo empieza vacío`);
    await p.fill('#resPanel [name=ant]', String(mitad)); await p.waitForTimeout(150);
    ok(/Abonó\s*50 %/.test(await p.locator('#antPct').innerText()), `${D}: con la mitad del total dice «Abonó 50 %»`);
    if (!movil) ok(await p.locator('#resPanel .rp-hora').isVisible() && await p.locator('#resPanel [name=no]').isVisible(), `${D}: hora y notas a la vista en PC`);
    else ok(!(await p.locator('#resPanel .rp-hora').isVisible()), `${D}: en el teléfono hora y notas quedan plegadas`);
    if (CAP) await p.screenshot({ path: `${CAP}/${K}.png` });
    const n0 = await p.evaluate(() => D().reservas.length);
    await p.evaluate(() => $('#resPanel [type=submit]').click()); await p.waitForTimeout(real ? 900 : 400);
    const r = await p.evaluate(n => { const r = D().reservas.find(x => hues(x.huesped).nombre === n); return r ? { pn: r.pn, un: r.un, origen: r.origen, ant: S.real ? (window.__db.movimientos.filter(m => m.reserva_id === r.id && m.tipo === 'anticipo').reduce((a, m) => a + Number(m.monto), 0)) : r.anticipo } : null }, NOM);
    ok(r && r.pn === cel[1] && r.un === cel[2], `${D}: la reservación se crea con las noches elegidas`);
    ok(r && r.origen === 'whatsapp', `${D}: el canal es el último usado (${r && r.origen})`);
    ok(r && Math.abs(r.ant - mitad) < 0.01, `${D}: el anticipo se guarda (${r && r.ant})`);
    ok(!(await p.locator('#resPanel').count()) && !(await p.evaluate(() => S.rsel)), `${D}: el panel se cierra al crear`);
    ok(!errs.length, `${D}: sin errores de página ${errs.join(' | ')}`);
    await ctx.close()
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'RESERVA EN PANEL OK'); process.exit(fallos ? 1 : 0)
})();
