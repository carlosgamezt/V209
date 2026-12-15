/* Hotel v662 · aviso de reservas simultáneas (Realtime Presence simulado) + nombre visible («Carlos Gámez» + rol). Real simulado (mock_sb), PC y celular. Uso: node reserva_simultanea.cjs [capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2], MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8');
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [false, true]) {
    const D = movil ? 'celular' : 'PC';
    const ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    await p.addInitScript(() => { window.__MOCK = {} }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await p.goto(`http://127.0.0.1:${port}/hotel.html`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(300);
    /* Realtime simulado: un canal en memoria; «Roberto» se agrega a mano */
    await p.evaluate(() => { window.__sub = 0; window.__rm = 0; S.sb.channel = (name, o) => { window.__name = name; const ch = { st: {}, on(ev, f, cb) { this.cb = cb; return this }, subscribe(fn) { window.__sub++; setTimeout(() => fn('SUBSCRIBED'), 10); return this }, track(x) { window.__track = x; this.st[o.config.presence.key] = [x]; setTimeout(() => this.cb && this.cb(), 5); return Promise.resolve() }, untrack() { }, presenceState() { return this.st } }; window.__ch = ch; return ch }; S.sb.removeChannel = () => { window.__rm++ };
      const sch = S.sb.schema.bind(S.sb); S.sb.schema = s => s === 'api' ? { rpc: async (fn, a) => fn === 'mi_nombre' ? (window.__nom = a.p_nombre, { data: a.p_nombre, error: null }) : sch(s).rpc(fn, a) } : sch(s);
      S.tab.reservaciones = 'calendario'; ir('reservaciones') });
    await p.waitForTimeout(300);
    ok(await p.evaluate(() => window.__sub === 0), `${D}: sin panel abierto no se conecta`);
    const libres = await p.evaluate(() => habsH().filter(h => libre(h.id, HOY, sumar(HOY, 1), -1) && !['mantenimiento', 'fuera_de_servicio'].includes(h.estado)).map(h => h.id));
    const sel = movil ? `.cal7 [data-celda="${libres[0]}|${await p.evaluate(() => HOY)}"]` : `.cal-wrap [data-celda="${libres[0]}|${await p.evaluate(() => HOY)}"]`;
    await p.click(sel); await p.waitForTimeout(600);
    const tr = await p.evaluate(() => [window.__sub, window.__track, window.__name]);
    ok(tr[0] === 1 && tr[1] && tr[1].h === libres[0] && tr[1].n === 'Usuaria', `${D}: al abrir el panel se conecta y avisa solo el primer nombre (${JSON.stringify(tr[1])})`);
    ok(/^hot-res-E1-\d+$/.test(tr[2]), `${D}: canal por empresa y hotel (${tr[2]})`);
    /* Roberto en la MISMA habitación y noche */
    await p.evaluate(h => { window.__ch.st.otro = [{ h, a: HOY, b: sumar(HOY, 1), n: 'Roberto' }]; window.__ch.cb() }, libres[0]); await p.waitForTimeout(150);
    const vis = movil ? '.cal7 .cal-otro' : '.cal-wrap .cal-otro';
    ok(await p.locator(vis).count() === 1 && /Roberto reservando…/.test(await p.locator(vis).first().innerText()), `${D}: la habitación se ve en rosado «Roberto reservando…»`);
    ok(/Roberto está reservando la/.test(await p.innerText('#resPanel')), `${D}: el panel avisa que Roberto reserva esa misma habitación`);
    if (CAP) { fs.mkdirSync(CAP, { recursive: true }); await p.screenshot({ path: path.join(CAP, `simultanea-${movil ? 'cel' : 'pc'}.png`) }) }
    /* Roberto en OTRA habitación: rosado en su fila, sin aviso en el panel */
    await p.evaluate(h => { window.__ch.st.otro = [{ h, a: HOY, b: HOY, n: 'Roberto' }]; window.__ch.cb() }, libres[1]); await p.waitForTimeout(150);
    ok(await p.locator(vis).count() === 1 && await p.locator('#rpPres').count() === 0, `${D}: otra habitación: rosado en su fila y sin aviso en mi panel`);
    /* cerrar el panel desconecta */
    await p.evaluate(() => cerrarPanel()); await p.waitForTimeout(100);
    ok(await p.evaluate(() => window.__rm === 1 && !document.querySelector('.cal-otro')), `${D}: al cerrar el panel se desconecta y se quita el rosado`);
    /* interruptor apagado: no se conecta */
    await p.evaluate(() => { D().config.aviso = false }); await p.click(sel); await p.waitForTimeout(500);
    ok(await p.evaluate(() => window.__sub === 1), `${D}: con el aviso apagado no se conecta`); await p.evaluate(() => { cerrarPanel(); D().config.aviso = true });
    ok(await p.evaluate(() => /Otra persona acaba de reservar/.test(msgErr({ code: '23P01', message: 'conflicting key value violates exclusion constraint "reservas_sin_traslape"' }))), `${D}: choque en el servidor con mensaje claro`);
    /* nombre visible */
    if (!movil) {
      ok(await p.evaluate(() => /^Usuaria real\s*Administrador/.test($('#cuenta').innerText)), `${D}: abajo del menú «nombre» y el rol («${(await p.evaluate(() => $('#cuenta').innerText)).replace(/\s+/g, ' ').slice(0, 40)}»)`);
      await p.evaluate(() => { S.me.nombre = S.me.usuario; cuenta() });
      ok(await p.locator('#cuenta [data-act=miNombre]').count() === 1, `${D}: sin nombre propio sale «Agrega tu nombre»`);
      await p.click('#cuenta [data-act=miNombre]'); await p.waitForSelector('#fNom');
      await p.fill('#fNom [name=n]', 'Carlos Alberto Gámez Tipaz'); await p.click('#fNom [type=submit]'); await p.waitForTimeout(100);
      ok(/un nombre y un apellido/.test(await p.innerText('#hotErr')), `${D}: pide solo nombre y apellido si es largo`);
      await p.fill('#fNom [name=n]', 'Carlos Gámez'); await p.click('#fNom [type=submit]'); await p.waitForTimeout(200);
      ok(await p.evaluate(() => window.__nom === 'Carlos Gámez' && /^Carlos Gámez\s*Administrador/.test($('#cuenta').innerText) && !document.querySelector('#cuenta [data-act=miNombre]')), `${D}: guardado con mi_nombre y se ve «Carlos Gámez · Administrador»`);
      ok(await p.evaluate(() => nom1() === 'Carlos'), `${D}: al reservar se ve solo «Carlos»`);
      if (CAP) await p.screenshot({ path: path.join(CAP, 'nombre-pc.png'), clip: { x: 0, y: 560, width: 300, height: 300 } });
    }
    ok(!errs.length, `${D}: sin errores ${errs.join(' | ')}`); await ctx.close()
  }
  await b.close(); srv.close(); console.log(fallos ? `FALLOS: ${fallos}` : 'RESERVA SIMULTÁNEA OK'); process.exit(fallos ? 1 : 0)
})();
