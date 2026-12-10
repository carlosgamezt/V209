/* Hotel: «Cancelar reservación» desde el diálogo de check-in (pide confirmación con motivo; no borra la reservación).
   Modo demostración (sin servidor). Uso: node pruebas/hotel/interfaz/checkin_cancelar.cjs [carpeta-capturas] */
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
    const rid = await p.evaluate(() => { const r = resH().find(r => r.pn === HOY && ['confirmada', 'tentativa'].includes(r.estado)); habDe(r.hab).estado = 'disponible'; return r.id });
    await p.evaluate(id => checkin(id), rid); await p.waitForSelector('#fIn');
    await p.click('#fIn [data-act=ciMas]'); const bc = p.locator('#dlg .ci-peligro [data-paso=cancelar]');
    ok(await bc.isVisible() && (await bc.innerText()).trim() === 'Cancelar reservación', `${D}: el check-in muestra «Cancelar reservación» dentro de «Otras acciones»`);
    ok(await p.locator('#dlg .ci-x[data-act=cerrar]').getAttribute('aria-label') === 'Cerrar', `${D}: cerrar sin hacer nada es la × de arriba (lejos de cancelar)`);
    ok((await p.locator('#dlg .ci-pie .ci-ok').innerText()).trim() === 'Hacer check-in', `${D}: «Hacer check-in» es la acción principal, fija abajo`);
    if (CAP) await p.screenshot({ path: `${CAP}/checkin-cancelar-${D}.png` });
    await bc.click(); await p.waitForSelector('#fCan');
    ok(await p.evaluate(id => D().reservas.find(r => r.id === id).estado !== 'cancelada', rid), `${D}: al tocarlo no cancela todavía: pide confirmación`);
    ok(await p.locator('#fCan [name=mo]').isVisible() && await p.locator('#fCan [type=submit]').isVisible(), `${D}: la confirmación pide motivo y «Confirmar cancelación»`);
    await p.click('#fCan [type=submit]'); await p.waitForTimeout(200);
    ok(await p.evaluate(id => { const r = D().reservas.find(r => r.id === id); return r && r.estado === 'cancelada' }, rid), `${D}: al confirmar queda cancelada y sigue en el historial`);
    // ficha de la reserva (desde el calendario): ofrece Check-in también fuera del modo demostración
    { const r2 = await p.evaluate(() => { const r = resH().find(r => r.pn <= HOY && ['confirmada', 'tentativa'].includes(r.estado)); if (!r) return null; habDe(r.hab).estado = 'disponible'; const x = document.querySelector('dialog[open]'); if (x) x.close(); S.demo = false; fichaRes(r.id); const hay = !!document.querySelector('#dlg [data-paso=in]'); S.demo = true; return hay }); ok(r2 === true, `${D}: la ficha de una reserva que llega hoy ofrece «Check-in» (también con datos reales)`) }
    // sin permiso de reservas no aparece
    const otro = await p.evaluate(() => { const r = resH().find(r => r.pn === HOY && ['confirmada', 'tentativa'].includes(r.estado)); if (!r) return null; habDe(r.hab).estado = 'disponible'; return r.id });
    if (otro) { await p.evaluate(id => { const x = document.querySelector('dialog[open]'); if (x) x.close(); ROLES.__prueba = { n: 'Prueba', p: ROLES[S.rol].p.filter(k => k !== 'reservas') }; S.rol = '__prueba'; checkin(id) }, otro); ok(await p.locator('#dlg .dlg-pie [data-paso=cancelar]').count() === 0, `${D}: sin permiso de reservaciones no aparece el botón`) }
    ok(!errs.length, `${D}: sin errores de página ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'TODO OK'); process.exit(fallos ? 1 : 0);
})();
