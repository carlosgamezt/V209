/* Nexa · pantalla «Demos» (nexa/demos.html, H22): el creador ve las visitas del enlace de demostración (tiempo, pantallas, acciones, recorrido) y copia el enlace de un cliente;
   quien no es creador ve «Sin acceso»; sin H22 dice que aún no está activado. Supabase simulado; celular y PC. Uso: node pruebas/hotel/interfaz/demos_monitor.cjs [carpeta-capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), CAP = process.argv[2];
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const ahora = Date.now(), iso = m => new Date(ahora - m * 60000).toISOString();
const VIS = [{ id: 'a1', enlace: 'hotel-del-rio', dispositivo: 'celular', inicio: iso(50), ultimo: iso(20), segundos: 1365, eventos: 9, pantallas: { 'entrada:celular': 1, inicio: 3, reservaciones: 2, caja: 1, 'caja/movimientos': 1, 'ventana:Check-in': 1, 'ventana:Recibo': 1 }, acciones: { 'bienvenida:empezar': 1, 'paso:in': 1, 'guardar:fIn': 1, 'recibo:whatsapp': 1, 'rol:recepcion': 1 },
  recorrido: [{ t: 'v', n: 'entrada:celular', m: 0 }, { t: 'v', n: 'inicio', m: 0 }, { t: 'a', n: 'paso:in', m: 2 }, { t: 'a', n: 'guardar:fIn', m: 3 }, { t: 'v', n: 'caja', m: 9 }, { t: 'a', n: 'recibo:whatsapp', m: 10 }, { t: 'a', n: 'rol:recepcion', m: 14 }] },
  { id: 'a2', enlace: 'otro-hotel', dispositivo: 'pc', inicio: iso(600), ultimo: iso(590), segundos: 240, eventos: 3, pantallas: { inicio: 1, reportes: 1 }, acciones: {}, recorrido: [{ t: 'v', n: 'inicio', m: 0 }, { t: 'v', n: 'reportes', m: 2 }] }];
const FAKE = modo => `window.PA_CONFIG={url:'https://simulado.invalid',key:'k'};window.__llam=[];window.supabase={createClient(){return{auth:{getSession:async()=>({data:{session:{user:{id:'u1'}}}})},schema(){return{rpc:async(fn,a)=>{window.__llam.push([fn,a]);${modo === 'normal' ? "return{data:null,error:{message:'HOTEL_DEMO_SOLO_CREADOR'}}" : modo === 'sinH22' ? "return{data:null,error:{code:'PGRST202',message:'Could not find the function api.hotel_demo_visitas'}}" : 'return{data:' + JSON.stringify(VIS) + ',error:null}'}}}}}}};`;
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const movil of [true, false]) for (const modo of ['creador', 'normal', 'sinH22']) {
    const D = (movil ? 'celular' : 'PC') + ' ' + modo, ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAP ? 2 : 1 } : { viewport: { width: 1100, height: 900 }, deviceScaleFactor: CAP ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'] }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: FAKE(modo) })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await p.goto(`http://127.0.0.1:${port}/demos.html`); await p.waitForTimeout(500); const t = await p.innerText('#app');
    if (modo === 'normal') ok(/Sin acceso/.test(t), `${D}: quien no es creador ve «Sin acceso»`);
    else if (modo === 'sinH22') ok(/Aún no está activado/.test(t), `${D}: sin H22 avisa que no está activado`);
    else {
      ok(/Visitas\s*2/.test(t) && /26 min/.test(t) && /hotel-del-rio/.test(t) && /Celular/.test(t), `${D}: resumen con visitas, tiempo total y equipo`);
      await p.click('.vis[data-v=a1]'); const d = await p.innerText('.vis[data-v=a1]');
      ok(/Caja › Movimientos/.test(d) && /Ventana · Check-in/.test(d) && /Hizo un check-in/.test(d) && /Envió un recibo por WhatsApp/.test(d) && /Probó el puesto Recepción/.test(d) && /min 14/.test(d), `${D}: el detalle muestra pantallas, acciones y recorrido en palabras`);
      if (CAP) await p.screenshot({ path: path.join(CAP, `demos-${movil ? 'celular' : 'pc'}.png`), fullPage: true });
      await p.click('[data-f="otro-hotel"]'); ok(/Visitas\s*1/.test(await p.innerText('#app')), `${D}: filtra por cliente`);
      await p.click('[data-d="30"]'); await p.waitForTimeout(200); ok(await p.evaluate(() => window.__llam.at(-1)[1].p_dias === 30), `${D}: cambia el periodo (una consulta)`);
      await p.fill('#cli', 'Hotel Del Río'); ok((await p.innerText('#enl')).endsWith('?c=hotel-del-rio'), `${D}: arma el enlace del cliente`);
      ok(await p.evaluate(() => window.__llam.length) === 2, `${D}: solo consulta al abrir y al cambiar periodo`);
    }
    ok(!errs.length, `${D}: sin errores de JavaScript ${errs.join(' | ')}`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `FALLOS: ${fallos}` : 'DEMOS OK'); process.exit(fallos ? 1 : 0)
})();
