/* Hotel v719 · fallas halladas con 4 celulares simulados (25-dic-2026):
   1) al reservar para hoy se avisa si el huésped anterior sigue en la habitación; 2) Inicio no dice «habitación lista» si está ocupada;
   3) la etiqueta del check-in muestra la habitación que se entrega; 4) última columna siempre visible en Limpieza y Caja → Movimientos;
   5) la ventana de la estadía abre arriba; 6) el anticipo empieza vacío (Carlos 25-dic).   Uso: node pruebas/hotel/interfaz/celulares_v719.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium, devices } = require('playwright');
const ROOT = path.resolve(process.env.NEXA_ROOT || path.join(__dirname, '../../../nexa')), CAP = process.argv[2];
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml' };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[f.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const EQ = [['Moto G4', 'light'], ['Galaxy S24', 'light'], ['Pixel 8', 'light'], ['Galaxy A55', 'dark']];
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const b = await chromium.launch();
  await Promise.all(EQ.map(async ([eq, tema]) => {
    const { defaultBrowserType, ...d } = devices[eq]; const ctx = await b.newContext({ ...d, colorScheme: tema, locale: 'es-GT' }), p = await ctx.newPage(), errs = []; p.setDefaultTimeout(4000); p.on('pageerror', e => errs.push(String(e)));
    const cap = async n => { if (CAP) await p.screenshot({ path: `${CAP}/${eq.replace(/ /g, '')}-${n}.png` }) };
    await p.goto(`http://127.0.0.1:${srv.address().port}/hotel.html?demo`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(400);
    // huésped que sale hoy + reservación nueva para hoy en la misma habitación, con otra libre del mismo tipo
    const e = await p.evaluate(() => {
      const r = resH().find(x => x.estado === 'en_casa'), t2 = D().tipos.find(t => t.cap >= 2 && habsH().filter(h => h.tipo === t.id).length > 1); r.hab = habsH().find(h => h.tipo === t2.id).id; habDe(r.hab).estado = 'ocupada'; r.un = sumar(HOY, -1); r.pn = sumar(HOY, -2);
      const h = habDe(r.hab), alt = habsH().find(x => x.tipo === h.tipo && x.id !== h.id); D().reservas = D().reservas.filter(x => x.hab !== alt.id && (x.hab !== h.id || x.id === r.id)); alt.estado = 'disponible';
      return { id: r.id, h: h.id, cod: h.codigo, alt: alt.codigo, nom: nomRes(r).split(' ')[0] } });
    await p.evaluate(() => nuevaRes()); await p.waitForSelector('#fRes'); await p.evaluate(() => { const f = $('#fRes'); f._rp.a = HOY; f._rp.b = HOY; f.pn.value = HOY; f.un.value = HOY; resRecalc() });
    const bt = p.locator(`#dlg [data-rphab="${e.h}"], #resPanel [data-rphab="${e.h}"]`).first();
    ok(new RegExp('Sale hoy: ' + e.nom).test(await bt.innerText()), `${eq}: la lista avisa «Sale hoy: ${e.nom}» y no solo «Libre»`); await bt.scrollIntoViewIfNeeded(); await cap('1-lista');
    await bt.click(); await p.waitForTimeout(150); ok(/Sale hoy.*check-out/.test(await p.locator('.rp-habsel').innerText()), `${eq}: con la habitación elegida el aviso sigue visible`); await cap('1-elegida');
    const an = await p.evaluate(() => { const f = $('#fRes'); return [f.ant.value, $('#resTot').innerText, D().movs.length] }); ok(an[0] === '' && /sin anticipo/.test(an[1]), `${eq}: el anticipo empieza vacío («${an[1]}»)`);
    await p.fill('#fRes [name=hun]', 'Prueba Sin Anticipo'); await p.evaluate(() => { const g = $('#huSug'); if (g) g.hidden = true; $('#fRes').ant.scrollIntoView({ block: 'center' }) }); await cap('6-anticipo'); const pd = p.locator('#fRes [data-antq="30"]'); await pd.click(); ok(await p.evaluate(() => { const f = $('#fRes'); return Math.abs(Number(f.ant.value) - Math.round(f.dataset.tot * 30) / 100) < .01 }), `${eq}: «30 %» sigue disponible con un toque`); await p.click('#fRes [data-antq="0"]');
    await p.click('#fRes [type=submit]'); await p.waitForTimeout(400); ok(await p.evaluate(n => { const r = D().reservas.find(x => hues(x.huesped).nombre === 'Prueba Sin Anticipo'); const b = r && D().movs.length === n; if (r) D().reservas = D().reservas.filter(x => x !== r); return b }, an[2]), `${eq}: crear sin anticipo no suma nada a la caja`);
    const rid = await p.evaluate(e => { dlg.close(); const o = D().reservas.find(x => x.id === e.id), n = { ...o, id: 99001, codigo: 'R-PRUEBA', estado: 'confirmada', pn: HOY, un: HOY }; D().reservas.push(n); ir('inicio'); return n.id }, e);
    const fila = await p.evaluate(id => [...document.querySelectorAll('[data-res="' + id + '"]')].map(x => (x.closest('.line,tr,li') || x.parentElement).innerText).join(' '), rid);
    ok(/Sale hoy/.test(fila) && !/habitación lista/.test(fila), `${eq}: Inicio no dice «habitación lista» con el huésped anterior adentro`); await cap('2-inicio');
    await p.evaluate(id => checkin(id), rid); await p.waitForSelector('#fIn'); let t = await p.locator('#ciHab').innerText().catch(() => '');
    ok(t.startsWith(e.alt) && t.includes('era ' + e.cod), `${eq}: la etiqueta del check-in dice ${e.alt} («${t}»)`); await cap('3-checkin');
    const v = await p.evaluate(() => { const s = $('#fIn').hab, o = [...s.options].at(-1); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); return [o.textContent.split(' ')[0], ($('#ciHab') || {}).innerText || ''] }); ok(v[1].startsWith(v[0]), `${eq}: al cambiar la habitación cambia la etiqueta`);
    await p.evaluate(() => { dlg.close(); const h = habsH().find(x => !resH().some(r => r.hab === x.id && r.estado === 'en_casa')); h.estado = 'limpieza' });
    const vis = async (sel, n) => { const r = await p.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const c = e.closest('.tablewrap').getBoundingClientRect(), a = e.getBoundingClientRect(), f = getComputedStyle(e.closest('td')).backgroundColor; return { d: a.right - c.right, i: a.left - c.left, f } }, sel); ok(r && r.d <= 1 && r.i >= 0 && !/, 0\)$|transparent/.test(r.f), `${eq}: ${n} se ve completo (${JSON.stringify(r)})`) };
    await p.evaluate(() => { S.sub = S.sub || {}; ir('habitaciones') }); await p.locator('.tabs button:visible', { hasText: 'Limpieza' }).last().click(); await p.waitForTimeout(150); await vis('[data-lista]', '«Marcar lista»'); await cap('4-limpieza');
    await p.evaluate(() => ir('caja')); await p.locator('.tabs button:visible', { hasText: 'Movimientos' }).click(); await p.waitForTimeout(150); await vis('tr[data-mov] td:last-child', 'el monto'); await cap('4-movimientos');
    await p.evaluate(id => { ir('estadias'); document.querySelector(`[data-res="${id}"]`).click() }, e.id); await p.waitForTimeout(300);
    ok(await p.evaluate(() => dlg.open && dlg.scrollTop === 0), `${eq}: la ficha de la estadía abre arriba`); await cap('5-ficha');
    await p.evaluate(id => { const x = [...dlg.querySelectorAll('button')].find(b => /^Cobrar/.test(b.textContent.trim())); if (x) x.click() }, e.id); await p.waitForTimeout(300); ok(await p.evaluate(() => dlg.scrollTop === 0), `${eq}: la ventana de cobro abre arriba`);
    ok(!errs.length, `${eq}: sin errores de página ${errs.join(' | ')}`); await ctx.close();
  }));
  await b.close(); srv.close(); console.log(fallos ? `\n${fallos} FALLOS` : '\nTODO OK'); process.exit(fallos ? 1 : 0);
})();
