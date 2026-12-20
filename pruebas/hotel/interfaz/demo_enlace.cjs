/* Enlace de DEMOSTRACIÓN de Hotel (vista previa, 9-dic-2026): se construye con hotel/vista-previa/construir.sh y se prueba en celular y PC.
   Comprueba: bienvenida, marca y 12 habitaciones de Hotel Del Río, check-in, recibo con WhatsApp (wa.me), cambio de puesto y que el registro de uso
   llega a la función (simulada aquí) con pantallas, acciones y segundos, sin nombres de huéspedes ni texto escrito. Uso: node pruebas/hotel/interfaz/demo_enlace.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'), { chromium } = require('playwright');
const R = path.resolve(__dirname, '../../..'), CAP = process.argv[2], OUT = fs.mkdtempSync('/tmp/demo-hotel-');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const T = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml' };
const lotes = [];
const srv = http.createServer((q, r) => {
  if (q.url === '/functions/v1/hotel-demo') { let b = ''; q.on('data', c => b += c); q.on('end', () => { try { lotes.push(JSON.parse(b)) } catch (_) { lotes.push({ malo: b }) } r.writeHead(200, { 'content-type': 'application/json' }); r.end('{"ok":true}') }); return }
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(OUT, p);
  if (!f.startsWith(OUT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const salida = execFileSync('bash', [path.join(R, 'hotel/vista-previa/construir.sh'), OUT], { env: { ...process.env, REG_URL: `http://127.0.0.1:${port}/functions/v1/hotel-demo` } }).toString();
  ok(/modo demostración/.test(salida) && !fs.existsSync(path.join(OUT, 'config.js')), 'la vista previa se construye sin config.js ni claves');
  const prod = fs.readFileSync(path.join(R, 'nexa/hotel.html'), 'utf8'); ok(!/semillaRio|HOT_DEMO_REG|registro\.js/.test(prod), 'producción (nexa/hotel.html) no tiene nada de la demo');
  const b = await chromium.launch();
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC'; lotes.length = 0;
    const ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAP ? 2 : 1 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: CAP ? 2 : 1 });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); const wa = []; ctx.on('page', np => wa.push(np.url())); await ctx.route(/wa\.me/, r => { wa.push(r.request().url()); r.fulfill({ body: 'wa' }) });
    await p.goto(`http://127.0.0.1:${port}/?c=Hotel Del Río`); await p.waitForSelector('.demo-bienv');
    ok(/Hotel Del Río/.test(await p.innerText('.demo-bienv')) && /ficticios/.test(await p.innerText('.demo-bienv')), `${D}: bienvenida explica la demo y lo que se registra`);
    if (CAP) await p.screenshot({ path: path.join(CAP, `0-bienvenida-${D}.png`) });
    await p.click('.demo-ok'); ok(!(await p.locator('.demo-bienv').count()), `${D}: «Empezar» cierra la bienvenida`);
    ok(await p.evaluate(() => S.demo && D().hoteles.length === 1 && D().hoteles[0].nombre === 'HOTEL DEL RÍO' && habsH().length === 12 && D().tipos.map(t => t.nombre + t.precio).join() === 'Individual125,Doble250'), `${D}: Hotel Del Río con 12 habitaciones, Individual Q125 y Doble Q250`);
    ok(await p.locator(movil ? '#cabLogo' : '#brandHotel').isVisible(), `${D}: se ve el logo del hotel`);
    if (CAP) await p.screenshot({ path: path.join(CAP, `1-inicio-${D}.png`), fullPage: !movil });
    for (const v of ['reservaciones', 'estadias', 'habitaciones', 'caja', 'reportes', 'cierre', 'gestion']) { await p.evaluate(v => ir(v), v); await p.waitForTimeout(80) }
    ok(!/No se pudieron|undefined/.test(await p.innerText('#main')), `${D}: recorre todas las secciones sin errores visibles`);
    // check-in desde Inicio
    await p.evaluate(() => ir('inicio')); await p.click('[data-paso="in"] >> nth=0'); await p.waitForSelector('#fIn');
    await p.evaluate(() => { const f = document.querySelector('#fIn'); f.querySelectorAll('input[required]').forEach(i => { if (!i.value) i.value = 'Demo' }) });
    await p.click('#fIn [type=submit]'); await p.waitForTimeout(1500); ok(await p.evaluate(() => resH().filter(r => r.estado === 'en_casa').length >= 6), `${D}: el check-in funciona en la demo`);
    await p.evaluate(() => { if (dlg.open) dlg.close() });
    // recibo con WhatsApp
    await p.evaluate(() => ir('caja')); await p.click('[data-tab="caja:movimientos"]'); await p.waitForTimeout(100); await p.click('[data-mov] >> nth=0'); await p.waitForSelector('#recibo');
    ok(await p.locator('[data-demo-wa]').isVisible(), `${D}: el recibo interno tiene botón WhatsApp`);
    if (CAP) await p.screenshot({ path: path.join(CAP, `2-recibo-${D}.png`) });
    await p.click('[data-demo-wa]'); await p.waitForTimeout(400);
    const u = wa.find(x => /wa\.me/.test(x)) || ''; const txt = decodeURIComponent((u.split('text=')[1] || '').replace(/\+/g, ' '));
    ok(/^https:\/\/wa\.me\/\?text=/.test(u) && /Recibo interno REC-/.test(txt) && /Total: Q/.test(txt) && /no es factura/.test(txt), `${D}: WhatsApp abre wa.me con el recibo (sin número)`);
    await p.evaluate(() => dlg.close());
    // puesto Recepción desde Mi cuenta
    await p.evaluate(() => ir('cuenta')); await p.click('[data-rol=recepcion]'); ok(await p.evaluate(() => S.rol === 'recepcion'), `${D}: puede cambiar al puesto Recepción`);
    await p.click('[data-rol=administrador]');
    await p.evaluate(() => window.__hotDemo.enviar()); await p.waitForTimeout(500);
    const ev = lotes.flatMap(l => l.eventos || []), pant = ev.filter(e => e.t === 'v').map(e => e.n), acc = ev.filter(e => e.t === 'a').map(e => e.n);
    ok(lotes.length > 0 && lotes.every(l => l.enlace === 'hotel-del-rio' && l.dispositivo === (movil ? 'celular' : 'pc') && /^[0-9a-f-]{36}$/.test(l.visita)), `${D}: los lotes llevan visita, enlace «hotel-del-rio» y equipo`);
    ok(['inicio', 'reservaciones', 'caja', 'caja/movimientos', 'cuenta', 'ventana:Recibo'].every(x => pant.includes(x)) && pant.includes('ventana:Check-in') && !pant.some(x => /Prueba|Simulada|Modelo/.test(x)), `${D}: registra pantallas y ventanas (${pant.length})`);
    ok(['bienvenida:empezar', 'paso:in', 'guardar:fIn', 'recibo:whatsapp', 'rol:recepcion'].every(x => acc.includes(x)), `${D}: registra acciones (${acc.join(', ')})`);
    const todo = JSON.stringify(lotes); ok(!/Ana Prueba|Lucía|María Demo|Comercial Demo|Demo"|@example/.test(todo), `${D}: no envía nombres de huéspedes ni texto escrito`);
    ok(lotes.every(l => JSON.stringify(l).length < 16000 && (l.eventos || []).length <= 60), `${D}: lotes pequeños (≤ 60 eventos)`);
    ok(!errs.length, `${D}: sin errores de JavaScript ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); fs.rmSync(OUT, { recursive: true, force: true }); console.log(fallos ? `FALLOS: ${fallos}` : 'DEMO OK'); process.exit(fallos ? 1 : 0)
})();
