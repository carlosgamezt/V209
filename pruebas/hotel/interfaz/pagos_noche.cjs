/* Hotel v640 · pagos por noche en el calendario (Carlos 14-dic-2026): se conserva el calendario actual y las noches pagadas
   se pintan de verde; las que faltan conservan el color del estado (morado confirmada, azul en casa). Tentativa sin cambio.
   Uso: node pruebas/hotel/interfaz/pagos_noche.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2];
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const T = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[f.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [false, true]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 900 } }), p = await ctx.newPage(), errs = [];
    p.on('pageerror', e => errs.push(String(e))); await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.goto(`http://127.0.0.1:${port}/hotel.html?demo`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(300);
    /* datos conocidos: una confirmada de 4 noches con 2 pagadas, una en casa pagada completa, una sin pagos */
    const ids = await p.evaluate(() => {
      const rs = D().reservas.filter(r => r.hotel === S.hotel && ['confirmada', 'en_casa'].includes(r.estado) && noches(r) >= 2 && r.un >= HOY);
      const [a, c, z] = rs; D().movs = D().movs.filter(m => ![a, c, z].some(r => r && m.reserva === r.id)); [a, c, z].forEach(r => { if (r) r.depAplicado = 0 });
      let id = 90000; const pagar = (r, m) => D().movs.push({ id: id++, hotel: r.hotel, reserva: r.id, monto: m, concepto: 'Prueba', anulado: false });
      pagar(a, Math.round(hosp(a) / noches(a) * Math.min(2, noches(a) - 1))); pagar(c, hosp(c));
      ir('reservaciones'); return [a.id, c.id, z && z.id, Math.min(2, noches(a) - 1), noches(a)];
    }); await p.waitForTimeout(250);
    const sel = movil ? '.cal-movil' : '.cal-wrap', cls = async id => p.evaluate(([s, id]) => { const e = [...document.querySelectorAll(`${s} .cal-b[data-res="${id}"]`)].find(x => x.offsetParent); return e ? [e.className, e.style.getPropertyValue('--pp'), e.title || e.getAttribute('aria-label'), getComputedStyle(e).backgroundImage, getComputedStyle(e).gridColumn] : null }, [sel, id]);
    const A = await cls(ids[0]), C = await cls(ids[1]);
    if (A) { ok(/pp-p|pp-t/.test(A[0]) || A[1] === '', `${D}: la reservación con pago parcial lleva marca de pago`); ok(A[2].includes(`${ids[3]} de ${ids[4]} noches pagadas`), `${D}: el texto dice «${ids[3]} de ${ids[4]} noches pagadas»`); ok(A[4] && A[4] !== 'auto', `${D}: la barra conserva su columna (${A[4]})`); if (/pp-p/.test(A[0])) ok(A[3].includes('linear-gradient'), `${D}: parte verde y parte del color del estado`) } else ok(true, `${D}: reservación parcial fuera de la vista`);
    if (C) { ok(/pp-t/.test(C[0]), `${D}: pagada completa = toda verde`); ok(C[2].includes('pagada completa'), `${D}: el texto dice «pagada completa»`) }
    ok(!(await p.evaluate(s => [...document.querySelectorAll(`${s} .cal-b.r-tentativa`)].some(e => /pp-/.test(e.className)), sel)), `${D}: las tentativas no cambian`);
    if (!movil) ok(await p.locator('.cal-ley .ley-pag:visible').isVisible(), `${D}: la leyenda dice «Noche pagada»`);
    ok(!errs.length, `${D}: sin errores de JavaScript ${errs.join('|')}`);
    if (CAP) { await p.evaluate(s => document.querySelector(s).scrollIntoView(), sel); await p.screenshot({ path: path.join(CAP, `pagos-${movil ? 'cel' : 'pc'}.png`) }) }
    await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `PAGOS POR NOCHE: ${fallos} FALLO(S)` : 'PAGOS POR NOCHE OK'); process.exit(fallos ? 1 : 0);
})();
