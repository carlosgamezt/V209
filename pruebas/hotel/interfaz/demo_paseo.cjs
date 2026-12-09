/* Paseo guiado del enlace de DEMOSTRACIÓN de Hotel (vista previa). Recorre todos los pasos en celular y PC y comprueba:
   tarjeta dentro de la pantalla, «Paso N de M», anillo sobre la opción (sin caer al título por error), que no tape la opción, diálogos encima, cierre y registro.
   Uso: node pruebas/hotel/interfaz/demo_paseo.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'), { chromium } = require('playwright');
const R = path.resolve(__dirname, '../../..'), CAP = process.argv[2], OUT = fs.mkdtempSync('/tmp/demo-paseo-');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const T = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml' };
const lotes = [];
const srv = http.createServer((q, r) => {
  if (q.url === '/functions/v1/hotel-demo') { let b = ''; q.on('data', c => b += c); q.on('end', () => { try { lotes.push(JSON.parse(b)) } catch (_) {} r.writeHead(200, { 'content-type': 'application/json' }); r.end('{"ok":true}') }); return }
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(OUT, p);
  if (!f.startsWith(OUT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  execFileSync('bash', [path.join(R, 'hotel/vista-previa/construir.sh'), OUT], { env: { ...process.env, REG_URL: `http://127.0.0.1:${port}/functions/v1/hotel-demo` } });
  const b = await chromium.launch();
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC'; lotes.length = 0;
    const ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAP ? 2 : 1 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: CAP ? 2 : 1 });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.goto(`http://127.0.0.1:${port}/?c=prueba`); await p.waitForSelector('.demo-paseo');
    await p.click('.demo-completo'); await p.waitForSelector('.px-card');
    const tot = await p.evaluate(() => hotPaseo.pasos); let n = 0, malos = [], tapa = [], titulo = [], vistos = new Set();
    for (;;) {
      await p.waitForTimeout(450);
      const st = await p.evaluate(() => { const c = document.querySelector('.px-card').getBoundingClientRect(), a = document.querySelector('.px-anillo'), ar = a.getBoundingClientRect();
        const enc = (x, y) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest('.px-root')) };
        return { n: document.querySelector('#pxN').textContent, t: document.querySelector('#pxT').textContent, sig: document.querySelector('.px-sig').textContent,
          c: [c.left, c.top, c.right, c.bottom], W: innerWidth, H: innerHeight, anillo: !a.hidden, ar: [ar.left, ar.top, ar.right, ar.bottom],
          encima: enc(c.left + 20, c.top + 20), dlg: document.querySelector('#dlg').open } });
      n++; vistos.add(st.t);
      if (st.c[0] < 0 || st.c[1] < 0 || st.c[2] > st.W + 1 || st.c[3] > st.H + 1 || !st.encima) malos.push(st.n + ' ' + st.t);
      if (st.anillo) { const [a, b2, c2, d] = st.ar, [x, y, z, w] = st.c, ix = Math.max(0, Math.min(c2, z) - Math.max(a, x)), iy = Math.max(0, Math.min(d, w) - Math.max(b2, y)); if (ix * iy > 0.35 * (c2 - a) * (d - b2) && (c2 - a) * (d - b2) < st.W * st.H * 0.4) tapa.push(st.n + ' ' + st.t) }
      const usaTitulo = await p.evaluate(() => { const a = document.querySelector('.px-anillo').getBoundingClientRect(), h = document.querySelector('#main .heading'); if (!h || document.querySelector('.px-anillo').hidden) return false; const r = h.getBoundingClientRect(); return Math.abs(r.top - 6 - a.top) < 2 && Math.abs(r.left - 6 - a.left) < 2 });
      if (usaTitulo) titulo.push(st.n + ' ' + st.t);
      if (CAP && /PASO (13|35) DE/.test(st.n)) await p.screenshot({ path: path.join(CAP, `paseo-${D}-${st.n.split(' ')[1].padStart(2, '0')}.png`) });
      if (st.sig === 'Terminar') { ok(/PASO \d+ DE \d+/.test(st.n), `${D}: último paso «${st.t}»`); await p.click('.px-sig'); break }
      if (n > tot + 2) break; await p.click('.px-sig');
    }
    ok(n >= tot - 4 && n <= tot, `${D}: recorre ${n} de ${tot} pasos (se saltan solo los que no aplican)`);
    ok(!malos.length, `${D}: la tarjeta queda dentro de la pantalla y encima de todo` + (malos.length ? ' → ' + malos.join(', ') : ''));
    ok(!tapa.length, `${D}: la tarjeta no tapa la opción resaltada` + (tapa.length ? ' → ' + tapa.join(', ') : ''));
    console.log(`      ${D}: pasos que caen al título de la pantalla: ${titulo.join(', ') || 'ninguno'}`);
    ok(vistos.has('Check-in: factura FEL de la SAT') && vistos.has('Formulario de reservación'), `${D}: el paseo muestra el check-in y la reservación abiertos`);
    ok(!(await p.locator('.px-root').count()) && !(await p.evaluate(() => dlg.open)), `${D}: «Terminar» cierra el paseo y los diálogos`);
    // volver a abrir con el libro, Anterior, Esc
    await p.click('#pxBtn'); await p.waitForSelector('.px-card'); ok(await p.locator('.px-ant').isDisabled(), `${D}: el libro de arriba vuelve a abrir el paseo (Anterior apagado en el paso 1)`);
    await p.click('.px-sig'); await p.waitForTimeout(200); await p.click('.px-ant'); await p.waitForTimeout(200); ok(/PASO 1 DE/.test(await p.innerText('#pxN')), `${D}: «Anterior» regresa`);
    await p.click('.px-omit'); ok(!(await p.locator('.px-root').count()), `${D}: «Omitir todo» cierra`);
    // paseo rápido (libro) hasta el final: botones de venta
    await p.click('#pxBtn'); await p.waitForSelector('.px-card'); const nc = await p.evaluate(() => hotPaseo.corto);
    ok(new RegExp(`DE ${nc}$`).test(await p.innerText('#pxN')) && nc >= 7 && nc <= 10, `${D}: el libro abre el paseo rápido de ${nc} pasos`);
    for (let k = 0; k < nc + 3 && (await p.innerText('.px-sig')) !== 'Terminar'; k++) { await p.click('.px-sig'); await p.waitForTimeout(350) }
    ok(await p.locator('.px-wa').isVisible() && /wa\.me\/50242265795/.test(await p.getAttribute('.px-wa', 'href')), `${D}: el último paso tiene «Quiero mi mes gratis por WhatsApp»`);
    if (CAP) await p.screenshot({ path: path.join(CAP, `paseo-${D}-final.png`) });
    await p.click('.px-sig'); ok(await p.locator('#demoCta').isVisible(), `${D}: la franja de demostración tiene «Quiero mi mes gratis»`);
    await p.evaluate(() => __hotDemo.enviar && __hotDemo.enviar()); await p.waitForTimeout(400);
    const acc = lotes.flatMap(l => (l.eventos || []).map(e => e.n)).join('|');
    ok(/paseo:iniciar/.test(acc) && /paseo:paso 12/.test(acc) && /paseo:terminado/.test(acc) && /paseo:omitir/.test(acc), `${D}: el uso del paseo queda registrado (inicio, pasos, terminado, omitido)`);
    // «Quiero mi mes gratis»: en el teléfono abre WhatsApp en la misma pestaña (la app se abre sola); en PC, WhatsApp Web en otra pestaña
    await ctx.route(/wa\.me/, r => r.fulfill({ body: 'wa' })); await p.evaluate(() => ir('inicio'));
    ok(await p.locator('#demoCta .wa-ic').isVisible() && /Quiero mi mes gratis/.test(await p.innerText('#demoCta')), `${D}: la franja muestra el logo de WhatsApp y «Quiero mi mes gratis»`);
    await p.click('#pxBtn'); await p.waitForSelector('.px-card'); for (let k = 0; k < 15 && (await p.innerText('.px-sig')) !== 'Terminar'; k++) { await p.click('.px-sig'); await p.waitForTimeout(300) }
    ok(await p.locator('.px-wa .wa-ic').isVisible() && (await p.innerText('.px-wa')).trim() === 'Quiero mi mes gratis', `${D}: el botón final dice «Quiero mi mes gratis» con el logo de WhatsApp`);
    if (movil) { await Promise.all([p.waitForURL(/wa\.me\/50242265795\?text=/), p.click('.px-wa')]); ok(true, `${D}: al tocarlo abre WhatsApp directo con el mensaje listo`) }
    else { const [np] = await Promise.all([ctx.waitForEvent('page'), p.click('.px-wa')]); await np.waitForLoadState().catch(() => {}); ok(/wa\.me\/50242265795\?text=Hola/.test(np.url()), `${D}: al hacer clic abre WhatsApp con el mensaje listo`) }
    ok(!errs.length, `${D}: sin errores de JavaScript` + (errs.length ? ' → ' + errs.slice(0, 3).join(' | ') : ''));
    await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `PASEO: ${fallos} fallos` : 'PASEO OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
