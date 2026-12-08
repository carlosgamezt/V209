/* NEXA v569 · Gastos personales (G01): botón «💰 Gastos personales» en la cabecera (solo creador) y pantalla gastos.html.
   Navegador real (Playwright). Nexa con el Supabase falso del banco; gastos.html con un cliente falso en memoria que imita api.gastos_* (sin red, nunca toca producción).
   Uso: node pruebas/gastos/interfaz_gastos.cjs [carpeta_capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../nexa'), FAKE = fs.readFileSync(path.join(__dirname, '../egress/fake_supabase.js'), 'utf8'), CAP = process.argv[2];
const DATA = { maxPlans: 6, acts: 2, thumbs: 2, notifs: 10, arqueos: 5, descargas: 5, mensual: 5, caps: {} };
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const VER = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/const APP_VER='(v\d+)'/)[1];
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; if (p === '/version.json') { r.writeHead(200); return r.end(JSON.stringify({ v: VER })) } const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.html') ? 'text/html' : p.endsWith('.woff2') ? 'font/woff2' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const CTX = () => { const orig = window.supabase.createClient; window.supabase.createClient = (...a) => { const c = orig(...a); window.__RPC = 0; c.schema = () => ({ rpc: async (fn) => { if (fn === 'mis_invitaciones') return { data: [], error: null }; window.__RPC++; const m = window.__CTXMODO; return { data: { plataforma: m === 'plat', empresas: [{ id: 'E1', nombre: 'Empresa NEXA', roles: ['operaciones.admin'], modulos: [{ modulo: 'operaciones' }] }] }, error: null } } }); return c } };
const vp = movil => movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, serviceWorkers: 'block' };
async function nexa(browser, port, modo, movil) {
  const ctx = await browser.newContext(vp(movil)), page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.__errs = errs;
  await page.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};" }));
  await page.route('**/functions/v1/**', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await page.route(/fonts\.(googleapis|gstatic)|jsdelivr/, r => r.abort()); await page.route('**/gastos.html', r => r.fulfill({ contentType: 'text/html', body: '<p>gastos</p>' }));
  await page.addInitScript(({ P, M }) => { window.__EG = P; window.__CTXMODO = M }, { P: { ...DATA, user: 'admin' }, M: modo }); await page.addInitScript(FAKE); await page.addInitScript(CTX);
  await page.clock.install({ time: new Date('2026-12-06T14:00:00Z') });
  await page.goto(`http://127.0.0.1:${port}/index.html`); await page.waitForFunction(() => typeof me !== 'undefined' && me && db, null, { timeout: 60000 }); await page.clock.runFor(2500); return page;
}
/* cliente falso de Supabase para gastos.html: sesión, api.gastos_* en memoria (persistida en localStorage para simular el servidor entre recargas) */
const FALSO = `window.supabase={createClient:()=>{const S=JSON.parse(localStorage.getItem('__srv')||'{"n":0,"filas":[],"t":0}');const save=()=>localStorage.setItem('__srv',JSON.stringify(S));
 const ahora=()=>new Date(Date.now()+(++S.t)).toISOString();window.__LLAM=[];
 return {auth:{getSession:async()=>({data:{session:window.__SINSESION?null:{user:{id:'u-creador'}}}})},schema:()=>({rpc:async(fn,a)=>{window.__LLAM.push([fn,a]);if(window.__RED)return{data:null,error:{message:'Failed to fetch'}};if(window.__NOCREADOR)return{data:null,error:{message:'GASTOS_SOLO_CREADOR'}};
  if(fn==='gastos_listar'){const l=S.filas.filter(f=>a.p_desde?f.actualizado_en>a.p_desde:!f.borrado);return{data:{ahora:ahora(),movimientos:l},error:null}}
  if(fn==='gastos_guardar'){if(!(a.p_monto>0))return{data:null,error:{message:'check'}};let f;if(a.p_id==null){f={id:++S.n,borrado:false};S.filas.push(f)}else{f=S.filas.find(x=>x.id===a.p_id&&!x.borrado);if(!f)return{data:null,error:{message:'GASTOS_NO_EXISTE'}}}
   Object.assign(f,{fecha:a.p_fecha,concepto:a.p_concepto,monto:a.p_monto,division:a.p_division,categoria:a.p_categoria,actualizado_en:ahora()});save();return{data:{...f},error:null}}
  if(fn==='gastos_borrar'){const f=S.filas.find(x=>x.id===a.p_id);f.borrado=true;f.actualizado_en=ahora();save();return{data:true,error:null}}
  return{data:null,error:{message:'?'}}}})}}};`;
async function gastos(browser, port, movil, init, suf = '') {
  const ctx = await browser.newContext({ ...vp(movil), permissions: ['clipboard-read', 'clipboard-write'] }), page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.__errs = errs;
  await page.route(/config\.js/, r => r.fulfill({ contentType: 'text/javascript', body: "window.PA_CONFIG={url:'https://fake.supabase.co',key:'k'};" }));
  await page.route(/supabase\.js/, r => r.fulfill({ contentType: 'text/javascript', body: FALSO }));
  if (init) await page.addInitScript(init);
  await page.goto(`http://127.0.0.1:${port}/gastos.html` + suf); await page.waitForTimeout(400); return page;
}
const B = '#nxap .nxapp[data-k=ga]'; /* v575: Gastos es un mosaico de la pantalla Apps (solo creador) */
const cap = async (p, n) => { if (CAP) await p.screenshot({ path: path.join(CAP, n + '.png') }) };
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, browser = await chromium.launch();
  for (const movil of [false, true]) {
    const D = movil ? 'celular 390 px' : 'PC 1440 px';
    let p = await nexa(browser, port, 'plat', movil);
    ok(await p.locator(B).count() === 1 && /Gastos/.test((await p.locator(B).textContent()).trim()) && await p.locator('header .nxav').count() === 1, `${D}: el creador ve «💰 Gastos personales» y Salir sigue ahí`);
    if (movil) ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'celular: con el botón nuevo la cabecera no se sale del ancho');
    ok(await p.evaluate(() => window.__RPC) === 1, `${D}: sin consultas extra (la misma consulta de CORE de siempre)`);
    await cap(p, (movil ? 'celular' : 'pc') + '-nexa-boton');
    const [nav] = await Promise.all([p.waitForRequest(r => r.url().includes('/gastos.html')), p.locator(B).click()]); ok(!!nav, `${D}: el botón abre gastos.html`);
    ok(p.__errs.length === 0, `${D}: Nexa sin errores de JavaScript` + (p.__errs[0] ? ' ' + p.__errs[0] : '')); await p.context().close();
    p = await nexa(browser, port, 'sin', movil); ok(await p.locator(B).count() === 0 && p.__errs.length === 0, `${D}: un usuario que no es el creador NO ve el botón`); await p.context().close();
  }
  // pantalla de gastos (celular)
  let p = await gastos(browser, port, true);
  ok(await p.locator('#saldoIni').count() === 1, 'gastos: la primera vez pide el saldo actual');
  await p.fill('#saldoIni', '2500'); await p.click('text=Guardar saldo'); await p.waitForTimeout(200);
  ok(/Q2,500\.00/.test(await p.locator('.saldo .monto').textContent()), 'gastos: guarda el saldo inicial como «Saldo anterior» (saldo por pagar Q2,500.00)');
  await p.click('text=＋ Gasto'); await p.waitForTimeout(350);
  ok(await p.locator('#segDiv button.on').textContent() === 'Mitad' && await p.locator('text=¿Quién pagó?').count() === 0, 'gastos: «Mitad» por defecto y no pregunta quién pagó');
  await p.fill('#fMonto', '350'); await p.fill('#fConcepto', 'Maxi'); await p.dispatchEvent('#fConcepto', 'input');
  ok(/sube Q175\.00/.test(await p.locator('#efecto').textContent()) && !/Yulisa/.test(await p.locator('body').textContent()), 'gastos: antes de guardar dice que el saldo sube Q175.00');
  await cap(p, 'celular-gastos-nuevo'); await p.click('#bGuardar'); await p.waitForTimeout(200);
  await p.click('text=＋ Gasto'); await p.waitForTimeout(350); await p.fill('#fMonto', '120'); await p.fill('#fConcepto', 'Claro'); await p.click('#segDiv [data-d="ella"]'); await p.click('#bGuardar'); await p.waitForTimeout(200);
  await p.click('text=Registrar pago'); await p.waitForTimeout(350);
  ok(await p.locator('#hTitulo').textContent() === 'Pago', 'gastos: el abono se llama «Pago»');
  await p.fill('#fMonto', '1000'); await p.click('#bGuardar'); await p.waitForTimeout(200);
  const esperado = 2500 + 175 + 120 - 1000;
  ok((await p.locator('.saldo .monto').textContent()).includes('Q' + esperado.toLocaleString('en-US', { minimumFractionDigits: 2 })), `gastos: el saldo queda en Q${esperado.toFixed(2)}`);
  ok(await p.locator('.rs .r:not(.h)').count() === 4 && (await p.locator('.rs-tot b').textContent()).includes(esperado.toLocaleString('en-US', { minimumFractionDigits: 2 })), 'gastos: «Gastos activos» lista los 4 movimientos con su total');
  await cap(p, 'celular-gastos-inicio');
  await p.click('text=Copiar imagen'); await p.waitForTimeout(400); ok(/copiada/.test(await p.locator('#toast').textContent()), 'gastos: «Copiar imagen» copia la imagen del resumen');
  const png = await p.evaluate(() => dibujarResumen().toDataURL()); if (CAP) fs.writeFileSync(path.join(CAP, 'imagen-compartir.png'), Buffer.from(png.split(',')[1], 'base64'));
  await p.locator('.lista .mov', { hasText: 'Maxi' }).click(); await p.waitForTimeout(350);
  ok(await p.locator('#hTitulo').textContent() === 'Editar gasto' && await p.inputValue('#fMonto') === '350.00', 'gastos: tocar un movimiento lo abre para editar');
  ok(await p.locator('.lista .mov button.ed').count() === await p.locator('.lista .mov').count(), 'gastos: cada movimiento muestra su lápiz de editar');
  await p.fill('#fMonto', '400'); await p.click('#bGuardar'); await p.waitForTimeout(200);
  ok((await p.locator('.saldo .monto').textContent()).includes((esperado + 25).toLocaleString('en-US', { minimumFractionDigits: 2 })), 'gastos: al editar, el saldo se recalcula');
  await p.locator('.lista .mov', { hasText: 'Claro' }).click(); await p.waitForTimeout(350); await p.click('#bBorrar'); ok(await p.locator('#velo.on').count() === 1, 'gastos: borrar pide un segundo toque'); await p.click('#bBorrar'); await p.waitForTimeout(200);
  const tras = esperado + 25 - 120; ok((await p.locator('.saldo .monto').textContent()).includes(tras.toLocaleString('en-US', { minimumFractionDigits: 2 })), 'gastos: al borrar, el saldo se recalcula');
  await p.evaluate(() => ir('movs')); await cap(p, 'celular-gastos-movimientos'); await p.evaluate(() => ir('resumen')); await cap(p, 'celular-gastos-resumen');
  ok(/Súper/.test(await p.locator('main').textContent()), 'gastos: el resumen muestra la categoría Súper');
  await p.reload(); await p.waitForTimeout(400);
  const ll = await p.evaluate(() => window.__LLAM);
  ok(ll.length === 1 && ll[0][0] === 'gastos_listar' && ll[0][1].p_desde, 'gastos: al volver a abrir, una sola llamada y solo pide cambios (incremental)');
  ok((await p.locator('.saldo .monto').textContent()).includes(tras.toLocaleString('en-US', { minimumFractionDigits: 2 })), 'gastos: al volver a abrir conserva todo');
  ok(p.__errs.length === 0, 'gastos: sin errores de JavaScript' + (p.__errs[0] ? ' ' + p.__errs[0] : ''));
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'gastos: no se sale del ancho del celular');
  await p.context().close();
  p = await gastos(browser, port, false); await p.fill('#saldoIni', '100'); await p.click('text=Guardar saldo'); await p.waitForTimeout(200); await cap(p, 'pc-gastos-inicio');
  ok(/Q100\.00/.test(await p.locator('.saldo .monto').textContent()) && p.__errs.length === 0, 'gastos en PC: funciona igual');
  for (const [c, m, d] of [['Maxi', 2305.09, 'mitad'], ['Reparación', 582, 'ella'], ['Pago', 500, 'pago'], ['Campero', 236, 'mitad']]) { await p.click('nav .mas'); await p.waitForTimeout(150); if (d === 'pago') await p.click('#segTipo [data-t="pago"]'); else if (d === 'ella') await p.click('#segDiv [data-d="ella"]'); await p.fill('#fMonto', String(m)); await p.fill('#fConcepto', c); await p.click('#bGuardar'); await p.waitForTimeout(150) }
  const lay = await p.evaluate(() => { const n = document.querySelector('nav').getBoundingClientRect(), mn = document.querySelector('main').getBoundingClientRect(), c1 = document.querySelector('.c1').getBoundingClientRect(), c2 = document.querySelector('.c2').getBoundingClientRect(); return { navArriba: n.bottom <= mn.top + 1, dosColumnas: c2.left >= c1.right, ancho: document.querySelector('.app').getBoundingClientRect().width } });
  ok(lay.navArriba && lay.dosColumnas && lay.ancho > 1000, 'gastos en PC: menú arriba, dos columnas y usa el ancho del monitor (' + Math.round(lay.ancho) + ' px)');
  await cap(p, 'pc-gastos-inicio-2col');
  await p.locator('.lista .mov', { hasText: 'Campero' }).locator('button.ed').click(); await p.waitForTimeout(300);
  const hoja = await p.evaluate(() => { const h = document.querySelector('.hoja').getBoundingClientRect(); return { centro: Math.abs(h.left + h.width / 2 - innerWidth / 2) < 4, arriba: h.top > 20 } });
  ok(await p.locator('#hTitulo').textContent() === 'Editar gasto' && await p.inputValue('#fConcepto') === 'Campero' && hoja.centro && hoja.arriba, 'gastos en PC: el lápiz abre la edición en una ventana centrada');
  await cap(p, 'pc-gastos-editar'); await p.click('text=Cancelar');
  await p.locator('.rs .r', { hasText: 'Reparación' }).click(); await p.waitForTimeout(300);
  ok(await p.inputValue('#fConcepto') === 'Reparación', 'gastos en PC: tocar una fila de «Gastos activos» también la abre para editar'); await p.click('text=Cancelar');
  await p.click('nav [data-v="movs"]'); await cap(p, 'pc-gastos-movimientos'); await p.click('nav [data-v="resumen"]'); await cap(p, 'pc-gastos-resumen');
  ok(p.__errs.length === 0, 'gastos en PC: sin errores de JavaScript' + (p.__errs[0] ? ' ' + p.__errs[0] : '')); await p.context().close();
  p = await gastos(browser, port, true, () => { window.__NOCREADOR = 1 }); ok(/Sin acceso/.test(await p.locator('#app').textContent()), 'gastos: si el servidor dice que no es el creador, muestra «Sin acceso»'); await p.context().close();
  p = await gastos(browser, port, true, () => { window.__SINSESION = 1 }); ok(/Inicia sesión/.test(await p.locator('#app').textContent()), 'gastos: sin sesión pide entrar a Nexa'); await p.context().close();
  p = await gastos(browser, port, true, () => { window.__RED = 1 }); ok(/No se pudo cargar/.test(await p.locator('#app').textContent()) && p.__errs.length === 0, 'gastos: sin conexión y sin copia local avisa sin romperse'); await p.context().close();
  // v570: importar desde enlace privado (datos de prueba con la misma forma que la hoja)
  { const FILAS = [['2026-01-02', 'Gasto de prueba A', 2000, 'ella'], ['2026-01-05', 'Super prueba', 2305.09, 'mitad'], ['2026-01-06', 'Pago prueba', 1000, 'pago'], ['2026-01-07', 'Gasto B', 1000, 'mitad'], ['2026-01-08', 'Gasto C', 500, 'ella'], ['2026-01-09', 'Gasto D', 300, 'mitad'], ['2026-01-10', 'Gasto E', 200, 'mitad'], ['2026-01-11', 'Pago 2', 600, 'pago'], ['2026-01-12', 'Gasto F', 733.87, 'ella']];
    const TOTAL = FILAS.reduce((s, r) => s + (r[3] === 'ella' ? r[2] : r[3] === 'pago' ? -r[2] : Math.round(Math.round(r[2] * 100) / 2) / 100), 0), TT = TOTAL.toLocaleString('en-US', { minimumFractionDigits: 2 });
    const H = '#importar=' + Buffer.from(JSON.stringify(FILAS)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    let q = await gastos(browser, port, true, () => { try { if (!localStorage.getItem('__srv')) localStorage.setItem('__srv', JSON.stringify({ n: 1, t: 0, filas: [{ id: 1, fecha: '2026-12-06', concepto: 'Saldo anterior', monto: 2500, division: 'ella', categoria: 'otro', borrado: false, actualizado_en: '2026-12-06T00:00:00.000Z' }] })) } catch (_) {} }, H);
    ok(!(await q.evaluate(() => location.hash)) && await q.locator('#veloImp .mov').count() === 9, 'importar: el enlace muestra los 9 movimientos y se quita de la dirección');
    ok(await q.locator('#impQuitar').isChecked() && (await q.locator('#impRes').textContent()).includes('Q' + TT), 'importar: ofrece quitar el «Saldo anterior» a mano y el resultado es solo lo de la hoja (Q' + TT + ')');
    await cap(q, 'celular-importar'); await q.click('#veloImp [data-ok]'); await q.waitForTimeout(500);
    ok((await q.locator('.saldo .monto').textContent()).includes('Q' + TT) && await q.locator('#veloImp').count() === 0, 'importar: tras importar, el saldo es el de la hoja (sin duplicar el saldo a mano)');
    ok(await q.evaluate(() => JSON.parse(localStorage.getItem('__srv')).filas.filter(f => !f.borrado).length) === 9, 'importar: en el servidor quedan 9 movimientos activos (el saldo a mano queda marcado como borrado)');
    await q.goto('about:blank'); await q.goto(`http://127.0.0.1:${port}/gastos.html` + H); await q.waitForTimeout(400);
    ok(await q.locator('#veloImp').count() === 0 && /ya estaban/.test(await q.locator('#toast').textContent()), 'importar: abrir el enlace otra vez no duplica nada');
    ok(q.__errs.length === 0, 'importar: sin errores de JavaScript' + (q.__errs[0] ? ' ' + q.__errs[0] : '')); await q.context().close() }
  await browser.close(); srv.close(); console.log(fallos ? 'GASTOS INTERFAZ FALLO ' + fallos : 'GASTOS INTERFAZ OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('ERROR ' + e.stack); process.exit(1) });
