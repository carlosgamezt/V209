/* Panel maestro: lector de la plantilla de Excel del hotel (sin librerías) y validación previa, en navegador real. Escribe los datos leídos en $SALIDA (por omisión /tmp/datos_plantilla.json) para probarlos contra hot.importar_hotel.
   Uso: node pruebas/hotel/interfaz/plantilla_importar.cjs [archivo_con_errores.xlsx] */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'); let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const MALO = process.argv[2];
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/malo.xlsx' && MALO) { r.writeHead(200); return r.end(fs.readFileSync(MALO)) } if (/config\.js|supabase\.js/.test(p)) { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end('') } const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(fs.readFileSync(f)) });
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch(), p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.route(/fonts\.|jsdelivr/, r => r.abort()); await p.goto(`http://127.0.0.1:${port}/core.html`); await p.waitForTimeout(300);
  const r = await p.evaluate(async () => { const buf = await (await fetch('plantillas/plantilla_hotel.xlsx')).arrayBuffer(); return datosHotel(await leerXlsx(buf)) });
  ok(r.err.length === 0, 'la plantilla de ejemplo se lee sin errores' + (r.err[0] ? ': ' + r.err[0] : ''));
  const d = r.datos || {}; ok(d.hotel && d.hotel.nombre === 'Hotel Ejemplo' && d.hotel.checkin === '15:00' && d.hotel.iva === '12', 'hoja Hotel: nombre, hora y porcentajes');
  ok(d.modulos.length === 2 && d.tipos.length === 3 && d.habitaciones.length === 16 && d.tarifas.length === 3 && d.temporadas.length === 2, `conteos: 2 módulos, 3 tipos, 16 habitaciones, 3 tarifas, 2 temporadas (leído ${d.modulos.length}/${d.tipos.length}/${d.habitaciones.length}/${d.tarifas.length}/${d.temporadas.length})`);
  ok(d.temporadas[0].desde === '2027-03-21' && d.temporadas[1].hasta === '2027-01-01', 'fechas de Excel convertidas a AAAA-MM-DD');
  fs.writeFileSync(process.env.SALIDA || '/tmp/datos_plantilla.json', JSON.stringify(d));
  if (MALO) { const m = await p.evaluate(async () => { const buf = await (await fetch('malo.xlsx')).arrayBuffer(); return datosHotel(await leerXlsx(buf)) });
    const t = m.err.join(' | '); ok(/Habitaciones, fila 3: el módulo «Torre Z»/.test(t) && /fila 4: el tipo «triple x»/.test(t) && /fila 5: la habitación 101 está repetida/.test(t) && /Temporadas, fila 2: el tipo debe ser alta o feriado/.test(t), 'archivo con errores: los avisa con hoja y fila (' + m.err.length + ')');
    ok(m.datos.hotel.checkin === '14:30', 'una hora escrita como hora de Excel se lee como 14:30') }
  const bad = await p.evaluate(async () => { try { await leerXlsx(new TextEncoder().encode('no soy excel').buffer); return 'leyó' } catch (e) { return e.message } }); ok(/no es un Excel/.test(bad), 'un archivo que no es Excel se rechaza con mensaje claro');
  // ventana «Importar hotel desde Excel» con el servidor simulado: revisar → guardar
  await p.evaluate(() => { window.__L = []; S.sb = { schema: () => ({ rpc: async (fn, a) => { window.__L.push([fn, a.p_guardar]); return { data: { hotel: a.p_datos.hotel.nombre, modulos: a.p_datos.modulos.length, tipos: a.p_datos.tipos.length, habitaciones: a.p_datos.habitaciones.length, tarifas: 9, temporadas: a.p_datos.temporadas.length, ok: true, guardado: a.p_guardar }, error: null } } }) }; document.body.insertAdjacentHTML('beforeend', '<div id="modal"></div>'); A.himp({ dataset: { id: 'E1' } }) });
  await p.setInputFiles('#himpf', path.join(ROOT, 'plantillas/plantilla_hotel.xlsx')); await p.waitForFunction(() => !document.querySelector('#himpb').disabled);
  await p.click('#himpb'); await p.waitForSelector('#himpr .msg.ok'); ok(/Todo correcto/.test(await p.textContent('#himpr')) && await p.textContent('#himpb') === 'Guardar hotel', 'ventana: «Revisar archivo» prueba sin guardar y muestra el resumen');
  await p.screenshot({ path: (process.env.CAP || '/tmp') + '/panel-importar-hotel.png' });
  await p.click('#himpb'); await p.waitForFunction(() => /Hotel creado/.test(document.querySelector('#himpr').textContent));
  ok(JSON.stringify(await p.evaluate(() => window.__L)) === JSON.stringify([['importar_hotel', false], ['importar_hotel', true]]), 'ventana: primero prueba (sin guardar) y solo después guarda');
  if (MALO) { await p.evaluate(() => A.himp({ dataset: { id: 'E1' } })); await p.setInputFiles('#himpf', MALO); await p.waitForSelector('#himpr .msg.mal'); ok(await p.evaluate(() => document.querySelector('#himpb').disabled) && /Corrige 4 detalle/.test(await p.textContent('#himpr')), 'ventana: con errores muestra la lista y no deja continuar') }
  // invitar: sugiere personas con cuenta (correo real de acceso)
  await p.evaluate(() => { S.cache.clear(); S.sb = { schema: () => ({ rpc: async (fn, a) => ({ data: fn === 'pla_usuarios_listar' ? [{ id: 'u1', nombre: 'carlosgamez', email: 'carlosgamez@planes.ejemplo.test', activo: true }, { id: 'u2', nombre: 'Inactivo', email: 'x@planes.ejemplo.test', activo: false }] : null, error: null }) }) }; $('#modal').innerHTML = '<input id="iem"><datalist id="iemsug"></datalist>' });
  await p.fill('#iem', 'carlos'); await p.waitForTimeout(500); ok(JSON.stringify(await p.$$eval('#iemsug option', o => o.map(x => x.value))) === JSON.stringify(['carlosgamez@planes.ejemplo.test']), 'invitar: al escribir el nombre sugiere el correo real de acceso (solo cuentas activas)');
  ok(errs.length === 0, 'sin errores de JavaScript' + (errs[0] ? ': ' + errs[0] : ''));
  await b.close(); srv.close(); console.log(fallos ? `FALLOS: ${fallos}` : 'PLANTILLA OK'); process.exit(fallos ? 1 : 0);
})();
