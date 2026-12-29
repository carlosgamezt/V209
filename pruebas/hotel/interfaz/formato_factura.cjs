/* Hotel v727 · catálogo «Formato de factura» en Gestión › Configuración (Carlos 29-dic-2026). Uso: node formato_factura.cjs [carpeta de capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MOCK = fs.readFileSync(path.join(__dirname, 'mock_sb.js'), 'utf8'), CAP = process.argv[2];
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const TIPOS = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', woff2: 'font/woff2', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]), f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': TIPOS[p.split('.').pop()] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch();
  for (const [movil, oscuro, demo] of [[false, false, false], [true, false, false], [false, true, false], [true, true, false], [false, false, true]]) {
    const D = (movil ? 'celular' : 'PC') + (oscuro ? ' oscuro' : '') + (demo ? ' demo' : ''), K = D.replace(/ /g, '-');
    const ctx = await b.newContext({ ...(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 900 } }), deviceScaleFactor: CAP ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light' }), p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.route(/fonts\.|jsdelivr/, r => r.abort());
    if (!demo) { await p.addInitScript(() => { window.__MOCK = {} }); await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: MOCK + ';window.__db.config.push({empresa_id:"E1",datos:{hora_checkin:"15:00"}});' })); await p.route('**/supabase.js', r => r.fulfill({ contentType: 'text/javascript', body: '' })) }
    await p.goto(`http://127.0.0.1:${port}/hotel.html${demo ? '?demo' : ''}`);
    await p.waitForFunction(() => typeof ir === 'function' && typeof S !== 'undefined' && S.hotel && D().habs.length); await p.waitForTimeout(400);
    if (!demo) { const n = () => p.evaluate(() => window.__log.filter(x => x === 'select config').length), a = await n(); await p.evaluate(() => recargar()); await p.waitForTimeout(300); ok(a === 1 && await n() === 1, `${D}: el formato se lee una sola vez por empresa, no en cada recarga (${a})`) }
    await p.evaluate(() => ir('gestion', 'config')); await p.waitForSelector('.ff-tarj [data-act=ffac]');
    ok(/Como siempre/.test(await p.locator('.ff-tarj').innerText()), `${D}: Configuración muestra «Formato de factura» y que hoy sale como siempre`);
    if (CAP) await p.screenshot({ path: `${CAP}/1-configuracion-${K}.png` });
    await p.click('.ff-tarj [data-act=ffac]'); await p.waitForSelector('.nxff .nxff-op[data-c=carta][data-v=A]');
    ok(await p.locator('.nxff .nxff-op[data-c=carta]').count() === 12 && await p.locator('.nxff .nxff-op[data-c=ticket]').count() === 6, `${D}: 12 estilos de carta y 6 de ticket`);
    await p.evaluate(() => document.querySelectorAll('.nxff-mini img').forEach(i => i.loading = 'eager')); await p.waitForFunction(() => [...document.querySelectorAll('.nxff-mini img')].every(i => i.complete)); 
    ok(await p.evaluate(() => [...document.querySelectorAll('.nxff-mini img')].every(i => i.naturalWidth > 0)), `${D}: se ven todas las muestras`);
    await p.click('.nxff [data-c=carta][data-v=C]'); if (CAP) { await p.evaluate(() => document.querySelector('.nxff-cuerpo').scrollTop = 0); await p.waitForTimeout(150); await p.screenshot({ path: `${CAP}/2-catalogo-${K}.png` }) }
    await p.click('.nxff [data-c=ticket][data-v="3"]'); await p.click('.nxff [data-c=papel][data-v=mediacarta]'); await p.click('.nxff [data-c=envio][data-v=ticket]');
    if (CAP) { await p.waitForTimeout(150); await p.screenshot({ path: `${CAP}/3-papel-${K}.png` }) }
    ok(await p.evaluate(() => { const e = document.querySelector('.nxff'), r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && e.querySelector('.nxff-cuerpo').scrollWidth <= e.querySelector('.nxff-cuerpo').clientWidth + 1 }), `${D}: el catálogo cabe en la pantalla`);
    if (oscuro) ok(await p.evaluate(() => getComputedStyle(document.querySelector('.nxff')).backgroundColor) === 'rgb(28, 28, 30)', `${D}: el catálogo respeta el modo oscuro`);
    /* v729 · subir el logo: PNG transparente con márgenes (se recorta), uno blanco (se rechaza) y un archivo que no es imagen */
    const png = (color) => p.evaluate(c => { const v = document.createElement('canvas'); v.width = 1400; v.height = 900; const x = v.getContext('2d'); x.fillStyle = c; x.fillRect(200, 300, 1000, 300); x.fillStyle = c === '#fff' ? c : '#fff'; x.font = 'bold 170px sans-serif'; x.fillText('MI HOTEL', 270, 510); return v.toDataURL('image/png').split(',')[1] }, color).then(t => Buffer.from(t, 'base64'));
    ok(await p.locator('.nxff [data-l=subir]').innerText() === 'Subir logo' && await p.locator('.nxff [data-l=quitar]').count() === 0, `${D}: botón «Subir logo»`);
    await p.setInputFiles('.nxff-fich', { name: 'b.png', mimeType: 'image/png', buffer: await png('#fff') }); await p.waitForFunction(() => /blanco/.test(document.querySelector('.nxff-lerr').textContent)); ok(await p.locator('.nxff-lv img').count() === 0, `${D}: un logo blanco se rechaza con aviso`);
    await p.setInputFiles('.nxff-fich', { name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') }); await p.waitForFunction(() => /Elige una imagen/.test(document.querySelector('.nxff-lerr').textContent)); ok(true, `${D}: un archivo que no es imagen se explica`);
    const [sel] = await Promise.all([p.waitForEvent('filechooser'), p.click('.nxff [data-l=subir]')]); await sel.setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: await png('#0b5f4c') });
    await p.waitForFunction(() => { const i = document.querySelector('.nxff-lv img'); return i && i.naturalWidth }); const dim = await p.evaluate(() => { const i = document.querySelector('.nxff-lv img'); return [i.naturalWidth, i.naturalHeight, i.src.length] });
    ok(dim[0] === 900 && dim[1] === 270 && dim[2] < 160100, `${D}: el logo se ve, sin márgenes y liviano (${dim})`);
    if (CAP) { await p.evaluate(() => document.querySelector('.nxff-logo').scrollIntoView({ block: 'center' })); await p.waitForTimeout(150); await p.screenshot({ path: `${CAP}/4-logo-${K}.png` }) }
    ok(await p.evaluate(() => { const c = document.querySelector('.nxff-cuerpo'); return c.scrollWidth <= c.clientWidth + 1 }), `${D}: con el logo sigue cabiendo`);
    await p.click('.nxff-pie .nxff-btn'); await p.waitForSelector('.nxff', { state: 'detached' });
    ok(/Carta C · Banda · Ticket 3/.test(await p.locator('.ff-tarj').innerText()), `${D}: se guarda y Configuración muestra el elegido`);
    if (!demo) { const d = await p.evaluate(() => window.__db.config[0].datos); ok(/^\/9j\//.test(d.logo_factura.jpeg) && d.logo_factura.w === 900 && d.hora_checkin === '15:00' && d.formato_factura.carta === 'C' && d.formato_factura.envio === 'ticket', `${D}: guardar no toca los demás ajustes`) }
    /* imprimir, enviar y compartir usan lo elegido */
    const t = await p.evaluate(async () => { const v = []; felApi = async b => { v.push(b.tipo); throw new Error('x') }; FEL.id = 1; FEL.e = { documento: { serie: 'A', numero: '1' } }; const bt = document.createElement('button'); bt.dataset.id = 1; ACT.efEnviar(bt); ACT.efImp(Object.assign(document.createElement('button'), {})); await new Promise(r => setTimeout(r, 60)); return { v, c: NXFormato.tipo('carta'), n: NXFormato.nombre('carta') } }).catch(e => ({ v: [String(e)] }));
    ok(t.v[0] === 'ticket' && t.c === 'mediacarta' && t.n === 'Media carta', `${D}: enviar manda ticket y el botón de imprimir dice «Media carta» (${JSON.stringify(t)})`);
    if (!demo) { /* al entrar de nuevo se conserva; otro rol solo lo ve; si no se puede leer, todo sigue */
      await p.evaluate(() => { S.real.ffEmp = null; return recargar() }); ok(await p.evaluate(() => NXFormato.resumen()) === 'Carta C · Banda · Ticket 3', `${D}: al volver a entrar sigue el formato elegido`);
      await p.evaluate(() => { window.__p = puede; S.rol = Object.keys(ROLES).find(r => !ROLES[r].p.includes('gestion')); ACT.ffac() }); await p.waitForSelector('.nxff .nxff-op'); ok(await p.locator('.nxff .nxff-op:not([disabled])').count() === 0 && await p.locator('.nxff-pie .nxff-btn').isDisabled() && await p.locator('.nxff [data-l=subir]').isDisabled() && await p.locator('.nxff-lv img').count() === 1, `${D}: sin permiso de gestión solo se ve`); await p.click('.nxff-x');
      await p.evaluate(() => { S.rol = 'administrador'; ACT.ffac() }); await p.click('.nxff [data-l=quitar]'); await p.click('.nxff-pie .nxff-btn'); await p.waitForSelector('.nxff', { state: 'detached' }); ok(await p.evaluate(() => !('logo_factura' in window.__db.config[0].datos) && !!window.__db.config[0].datos.formato_factura), `${D}: «Quitar» borra el logo y conserva el formato`) }
    ok(!errs.length, `${D}: sin errores (${errs})`); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'TODO OK'); process.exit(fallos ? 1 : 0);
})();
