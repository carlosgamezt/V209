/* NEXA Mesa · prueba de interfaz contra el servidor LOCAL (mini PostgREST + PostgreSQL con CORE y R00 reales).
   Cuatro personas en cuatro pestañas: administrador (carga la carta), cajero, mesero y cocina/barra. Todo pasa por la RLS real.
   config.js se sustituye por uno que apunta al servidor local y cualquier petición a *.supabase.co se bloquea. */
const { chromium } = require('playwright');
const [WEB, API] = process.argv.slice(2);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = email => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: email, email, role: 'authenticated', exp: 4102444800, aud: 'authenticated' }) + '.x';
let fallos = 0; const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALLO ') + m); if (!c) fallos++ };
/* v626 · los platos con opciones abren su hoja: se elige la primera opción de cada grupo y se agrega */
const agrega = async (pg, n) => { await carta(pg); /* los productos de la carta de ejemplo usados aquí tienen opciones: siempre abren su hoja */
  for (let k = 0; k < 4; k++) { await pg.click(`[data-add]:has-text("${n}")`);
    /* un toque que cae justo cuando la lista se redibuja puede perderse: se repite como lo haría la persona */
    try { await pg.waitForSelector('.sheet [data-confirm]', { timeout: 1500 }); break } catch (e) { if (k === 3) throw e } }
  for (const g of await pg.locator('.sheet .fld:has([data-mo])').all()) await g.locator('[data-mo]').first().click();
  await pg.click('.sheet [data-confirm]'); await pg.waitForSelector('.sheet', { state: 'detached' }) };
/* v737 · en el teléfono el pedido se abre desde abajo («Ver pedido») y se cierra para volver a la carta; en PC siguen los dos a la vista */
const ped = async p => { if (await p.locator('.ped-b').isVisible() && !(await p.evaluate(() => document.body.classList.contains('ped')))) { await p.click(".ped-b", { timeout: 5000 }).catch(async e => { await p.screenshot({ path: "/tmp/ped.png" }); throw e }); await p.waitForTimeout(320) } };
const carta = async p => { if (await p.evaluate(() => document.body.classList.contains('ped'))) { await p.locator('.ped-x').click(); await p.waitForFunction(() => !document.body.classList.contains('ped')) } };
(async () => {
  const br = await chromium.launch();
  async function persona(email, w, h) {
    const ctx = await br.newContext({ viewport: { width: w, height: h } });  ctx.setDefaultTimeout(12000);
    await ctx.route(/supabase\.co|nexa-fel\.pages\.dev/, r => r.abort());
    // función restaurante-fel (factura de PRUEBAS, NIT, WhatsApp) SIMULADA: su lógica se prueba aparte con PostgreSQL real (test_restaurante_fel.sh)
    await ctx.route(/\/functions\/v1\/restaurante-fel/, async r => {
      const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: H, body: 'ok' });
      const b = JSON.parse(r.request().postData() || '{}'); (global.__FN = global.__FN || []).push(b);
      const doc = { estadoFiscal: 'certificado', total: '95.00', receptor: { tipoId: 'NIT', id: '12345678', nombre: 'CLIENTE DE PRUEBA, S.A.' }, serie: 'A1B2C3D4', numero: '1001', autorizacion: 'X' };
      const j = b.accion === 'estado' ? { ok: true, habilitado: true, whatsapp: true, puedeCertificar: true, ambiente: 'test', documento: null } : b.accion === 'nit' ? { ok: true, nit: b.nit, nombre: 'CLIENTE DE PRUEBA, S.A.' } : b.accion === 'cui' ? { ok: true, encontrado: true, nombre: 'JUAN PEREZ DE PRUEBA' }
        : b.accion === 'emitir' ? { ok: true, operacion: 'certificada', documento: doc, ...(b.telefono ? { whatsapp: { ok: true, enviado: true, telefono: '+502 ' + String(b.telefono).slice(-8, -4) + ' ' + String(b.telefono).slice(-4), enviados: 1, maximo: 5 } } : {}) } : b.accion === 'whatsapp' ? { ok: true, enviado: true, telefono: '+502 ' + String(b.telefono).replace(/\D/g, '').slice(-8, -4) + ' ' + String(b.telefono).replace(/\D/g, '').slice(-4), enviados: global.__FN.filter(x => x.accion === 'whatsapp').length, maximo: 5 } : b.accion === 'descargar' ? { ok: true, nombre: 'FACTURA.pdf', mime: 'application/pdf', base64: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') } : { ok: false, error: 'no simulado' };
      return r.fulfill({ status: 200, headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(j) });
    });
    await ctx.route(/\/config\.js(\?|$)/, r => r.fulfill({ contentType: 'application/javascript', body: `window.PA_CONFIG={url:'${API}',key:'clave-local-de-prueba'};` }));
    const s = { access_token: jwt(email), token_type: 'bearer', expires_in: 3600 * 24 * 365 * 50, expires_at: 4102444800, refresh_token: 'r', user: { id: email, email, aud: 'authenticated', role: 'authenticated' } };
    await ctx.addInitScript(([k, v]) => { localStorage.setItem(k, v); window.__MESA_RESPALDO_MS = 3000 /* aquí no hay Realtime: se prueba el respaldo */ }, ['sb-localhost-auth-token', JSON.stringify(s)]);
    const p = await ctx.newPage(); (global.__P = global.__P || []).push(p); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => { if (/NEXA Mesa/.test(m.text())) p.errs.push(m.text()) });
    await p.goto(WEB + '/restaurante.html'); await p.waitForSelector('#main .top, .gate', { timeout: 15000 });
    if (await p.locator('.gate').count()) console.log('PANTALLA DE ACCESO para', email, ':', (await p.locator('.gate').innerText()).replace(/\n+/g,' / '));
    return p;
  }
  const vis = (p, s) => p.locator(s).locator('visible=true').first();
  const admin = await persona('dueno@t.co', 1400, 900);
  ok(await admin.locator('#nav .nav').count() === 9, 'administrador: ve las 9 secciones (v623: + Historial y Dashboard; v670: + Inventario)');
  await vis(admin, '[data-go="gestion"]').click(); await admin.click('[data-act="ejemplo"]');
  await admin.waitForSelector('text=Carta y mesas de ejemplo cargadas', { timeout: 30000 });
  ok(await admin.locator('tr[data-pid]').count() === 22, 'administrador: carga la carta de ejemplo (21 productos + fila nueva)');
  await admin.click('[data-gtab="ajustes"]'); ok(await admin.locator('#cf-lim').count() === 1 && await admin.locator('#cf-wa').count() === 1 && !(await admin.isChecked('#cf-lim')) && !(await admin.isChecked('#cf-wa')) && await admin.isChecked('#cf-fel') && await admin.isChecked('#cf-pf'), 'Opciones: FEL y propina en la factura encendidas; «Por limpiar» y WhatsApp vienen apagados');
  /* C26: el dueño/gerente (no creador) ve «Usuarios del restaurante» en Ajustes y la lista de su restaurante, sin la fila Gerente */
  await admin.click('[data-act="gusuarios"]'); await admin.waitForSelector('.nxe [data-nxe=ya] .i .t.mono', { timeout: 10000 });
  { const t = await admin.locator('.nxe').innerText(); ok(/Usuarios de inicio/i.test(t) && /Ya creados/i.test(t) && /mesero/.test(t) && !/Gerente\n/.test(await admin.locator('.nxe [data-nxe=pl]').innerText()) && /6 números al azar/.test(t), 'C26: el dueño abre «Usuarios: crear y ver» de su restaurante (lista real, sin crear gerentes, claves de 6 números)'); }
  /* v635: «Nueva contraseña» a varios (core-accesos se SIMULA aquí; su lógica y C28 tienen sus pruebas) */
  { const pedidos = []; await admin.route(/\/functions\/v1\/core-accesos/, async r => { const b = r.request().postDataJSON(); pedidos.push(b); await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, clave: '35261' + pedidos.length }) }) });
    const cs = admin.locator('.nxe [data-nxe=sel]'); const n = await cs.count();
    ok(n >= 2 && await admin.locator('.nxe [data-nxe=ya] .i:has-text("dueno") [data-nxe=sel]').count() === 0, 'v635: casillas para restablecer varios (' + n + '), nunca en el dueño');
    await admin.click('.nxe [data-nxe=todos]'); ok(/Nueva contraseña a \d+/.test(await admin.locator('.nxe [data-nxe=ncv]').innerText()), 'v635: «Seleccionar todos» marca a todos');
    await admin.click('.nxe [data-nxe=ncv]'); await admin.click('.nxe [data-nxe=ncv]'); await admin.waitForSelector('.nxe h2:has-text("Nuevas contraseñas")', { timeout: 10000 });
    const t = await admin.locator('.nxe').innerText();
    ok(pedidos.length === n && pedidos.every(b => b.accion === 'restablecer' && b.gerente === true) && /Copiar todo/i.test(t) && /352611/.test(t), 'v635: una nueva contraseña por persona y «Copiar todo» con todas (' + pedidos.length + ')');
    await admin.unroute(/\/functions\/v1\/core-accesos/); await admin.click('.nxe [data-nxe=x]'); await admin.waitForTimeout(300);
    await admin.click('[data-act="gusuarios"]'); await admin.waitForSelector('.nxe [data-nxe=ya] .i .t.mono', { timeout: 10000 }); }
  { const mas = admin.locator('.nxe [data-nxe=p]').first(); for (let i = 0; i < 15; i++) await mas.click(); const n = +(await admin.locator('.nxe [data-nxe=pl] .st b').first().innerText()); ok(n >= 15 && /Crear \d+/.test(await admin.locator('.nxe [data-nxe=crear]').innerText()), 'v634: sin tope, 15 meseros de una vez (' + n + ')'); }
  await admin.click('.nxe [data-nxe=x]'); await admin.waitForTimeout(300);
  await admin.check('#cf-lim'); await admin.check('#cf-wa'); await admin.click('[data-act="cfg"]'); await admin.waitForSelector('text=Ajustes guardados'); ok(true, 'el administrador activa «Por limpiar» y WhatsApp');
  /* v669: «Formato de factura» en Ajustes (catálogo de NEXA FEL), se guarda en res.config.datos.formato_factura */
  await admin.click('[data-act="ffac"]'); await admin.waitForSelector('.nxff .nxff-op[data-c="carta"][data-v="A"]', { timeout: 10000 });
  ok(await admin.locator('.nxff .nxff-op[data-c="carta"]').count() === 12 && await admin.locator('.nxff .nxff-op[data-c="ticket"]').count() === 6, 'v669: el catálogo trae 12 cartas y 6 tickets');
  await admin.click('.nxff .nxff-op[data-c="carta"][data-v="F"]'); await admin.click('.nxff .nxff-op[data-c="ticket"][data-v="3"]'); await admin.click('.nxff-btn'); await admin.waitForSelector('text=Formato de factura guardado', { timeout: 8000 }).catch(async e => { console.log('DBG nxff', await admin.locator('.nxff-err').innerText().catch(()=>'-'), await admin.locator('.nxff-btn').innerText().catch(()=>'-')); throw e });
  ok(/Carta F/.test(await admin.locator('[data-act="ffac"]').locator('xpath=..').innerText()), 'v669: se guarda y Ajustes muestra «Carta F»');
  await admin.locator('[data-yo]:visible').first().click(); await admin.waitForSelector('#modal [data-salir]'); ok(await admin.locator('#modal [data-act=gusuarios]').count() === 1, 'v634: el dueño/gerente/encargado tiene «Usuarios del restaurante» también en su perfil 👤'); await admin.click('#modal [data-x]'); await admin.waitForTimeout(200);
  await admin.reload(); await admin.waitForSelector('#main .top');
  ok(await admin.locator('#emplogo').isVisible() && (await admin.getAttribute('#emplogo', 'src')) === 'logos/la-casa-del-marisco.png' && await admin.evaluate(() => document.querySelector('#emplogo').naturalWidth > 0), 'el logo del restaurante se ve y sigue ahí después de guardar Ajustes');
  const caja = await persona('caja@t.co', 1400, 900);
  ok((await caja.locator('#nav .nav').allInnerTexts()).map(x => x.replace(/\d+$/, '').trim()).join(',') === 'Mesas,Caja,Historial,Dashboard,Inventario', 'cajero: Mesas, Caja, Historial, Dashboard e Inventario de solo consulta (reportes.ver del manifiesto)');
  await vis(caja, '[data-go="caja"]').click(); await caja.fill('#fondo', '500'); await caja.click('[data-act="turno"]'); await caja.waitForSelector('text=Turno abierto');
  const mesero = await persona('mesero@t.co', 390, 844);
  /* v630: la primera vez el usuario de inicio escribe su nombre (sale en «Atendió») */
  ok(await mesero.locator('#minom').count() === 1, 'v630: el mesero sin nombre ve «¿Cómo te llamas?» al entrar');
  await mesero.fill('#minom', ' x '); await mesero.click('#minomok'); await mesero.waitForSelector('#minomerr:has-text("Escribe tu nombre")');
  await mesero.fill('#minom', '  Luis   Pérez '); await mesero.click('#minomok'); await mesero.waitForSelector('#main .top', { timeout: 15000 });
  ok((await mesero.locator('#yo').innerText()).includes('Luis Pérez'), 'v630: arriba se ve «👤 Luis Pérez»');
  await mesero.click('#yo'); await mesero.waitForSelector('#minom2'); ok(await mesero.inputValue('#minom2') === 'Luis Pérez', 'v630: tocar el nombre abre «Tu nombre» con el actual');
  await mesero.fill('#minom2', 'Luis Pérez G.'); await mesero.click('#minomok2'); await mesero.waitForSelector('#yo:has-text("Luis Pérez G.")'); await mesero.waitForSelector('text=ahora apareces como Luis Pérez G.');
  await mesero.reload(); await mesero.waitForSelector('#main .top'); ok((await mesero.locator('#yo').innerText()).includes('Luis Pérez G.'), 'v630: el mesero cambia su nombre después y queda guardado');
  ok((await mesero.locator('#tabbar button').allInnerTexts()).map(x => x.replace(/\d+$/, '').trim()).join(',') === 'Mesas,Pedido', 'mesero (celular): solo Mesas y Pedido');
  await mesero.click('[data-mesa]:has-text("M1")'); await mesero.click('[data-ok]'); await mesero.waitForSelector('text=Pedido · Mesa M1');
  ok((await mesero.locator('#main .top').innerText()).includes('mesero Luis Pérez G.'), 'v630: el nombre del mesero sale en su cuenta');
  await carta(mesero); await mesero.click('[data-cat="Platos fuertes"]'); await mesero.click('[data-add]:has-text("Churrasco")'); await mesero.waitForSelector('.sheet [data-confirm]:disabled');
  ok(await mesero.locator('.sheet [data-mo].on').count() === 0 && !(await mesero.locator('.sheet .nrap').innerText()).includes('hielo'), 'v626: plato con opciones abre su hoja sin opción marcada (Agregar bloqueado) y notas de cocina');
  await mesero.click('.sheet [data-close]', { position: { x: 5, y: 5 } }).catch(() => {}); await mesero.evaluate(() => { document.querySelector('#modal').innerHTML = '' });
  await agrega(mesero, 'Churrasco');
  await ped(mesero); await mesero.waitForSelector('.line:has-text("Churrasco") [data-edit]'); ok(true, 'elegidas las opciones, el plato se agrega');
  await ped(mesero); await mesero.click('.line:has-text("Churrasco") [data-edit]'); await mesero.fill('#note', 'Sin chirmol'); await mesero.click('[data-esave]');
  await ped(mesero); await mesero.waitForSelector('.line:has-text("Sin chirmol")'); ok(true, '«Editar» en la línea cambia la nota del plato');
  await carta(mesero); await mesero.click('[data-cat="Bebidas"]'); await agrega(mesero, 'Limonada'); await ped(mesero); await mesero.waitForSelector('.line:has-text("Limonada")');
  await carta(mesero); await vis(mesero, '#sendbar [data-act="send"]').click(); await mesero.waitForSelector('text=Comanda enviada a Cocina y Barra');
  // «Para llevar» a la cuenta de una mesa: por omisión es cuenta nueva; «A una mesa» suma a M1 y lo agregado sale con la nota «Para llevar»
  await carta(mesero); await vis(mesero, '[data-go="salon"]').click(); await carta(mesero); await mesero.click('[data-act="llevar"]');
  ok(await mesero.locator('.sheet [data-lmodo="nueva"].on').count() === 1 && await mesero.locator('.sheet #etq').count() === 1, 'Para llevar: por omisión es una cuenta nueva');
  await mesero.click('[data-lmodo="mesa"]'); await mesero.click('.sheet [data-lcta]:has-text("M1")'); await mesero.click('[data-lok]');
  await mesero.waitForSelector('text=Pedido · Mesa M1'); await mesero.waitForSelector('text=lo que agregues ahora sale con la nota');
  await carta(mesero); await mesero.click('[data-cat="Bebidas"]'); await agrega(mesero, 'Limonada');
  await ped(mesero); await mesero.waitForSelector('.line:has-text("Para llevar") [data-del]'); ok(true, 'Para llevar a una mesa: la nota viene puesta');
  await ped(mesero); await mesero.click('.line:has-text("Para llevar") [data-del]'); await mesero.waitForFunction(() => !document.querySelector('.line .s span') || ![...document.querySelectorAll('.line')].some(l => l.textContent.includes('Para llevar')));
  await carta(mesero); await mesero.click('[data-act="llevarfin"]'); ok(await mesero.locator('text=lo que agregues ahora sale con la nota').count() === 0, 'Para llevar: «Listo» vuelve al pedido normal');
  const cocina = await persona('cocina@t.co', 1400, 900);
  ok((await cocina.locator('#nav .nav').allInnerTexts()).map(x => x.replace(/\d+$/, '').trim()).join(',') === 'Cocina', 'cocina: solo su pantalla');
  await cocina.waitForSelector('.tk:has(b:text-is("M1"))');
  ok(await cocina.locator('.tk:has-text("Limonada")').count() === 0, 'cocina no ve las bebidas');
  ok(await cocina.locator('.tk:has-text("Sin chirmol")').count() === 1, 'la nota llega a cocina');
  // fluidez: con el servidor lento (1.5 s), el toque se ve al instante y no bloquea otros toques
  await cocina.route('**/rest/v1/rpc/comanda_estado', async r => { await new Promise(x => setTimeout(x, 1500)); await r.continue() });
  const t0 = Date.now(); await cocina.click('.tk:has(b:text-is("M1")) [data-bump]'); await cocina.waitForSelector('.tk:has(b:text-is("M1")) .tag:text("Preparando")', { timeout: 1200 });
  ok(Date.now() - t0 < 1000, 'cocina: «Preparando» aparece al instante aunque el servidor tarde 1.5 s (' + (Date.now() - t0) + ' ms)');
  await cocina.waitForTimeout(1700); await cocina.unroute('**/rest/v1/rpc/comanda_estado');
  await cocina.click('.tk:has(b:text-is("M1")) [data-bump]'); await cocina.waitForSelector('.tk:has(b:text-is("M1")) .tag:text("Lista")');
  ok(await cocina.locator('#main [data-agot]').count() === 0 && await cocina.locator('[data-act="agotados"]').count() === 1, 'cocina: los agotados ya no ocupan la pantalla (botón «Agotados»)');
  await cocina.click('[data-act="agotados"]'); await cocina.fill('#agq', 'pepian');
  ok(await cocina.locator('#agl [data-agot]:visible').count() === 1, 'Agotados: el buscador filtra (sin tildes)');
  await cocina.click('#agl [data-agot]:visible'); await cocina.waitForSelector('text=Pepián de pollo marcado agotado'); await cocina.click('.sheet [data-x]');
  await cocina.waitForSelector('[data-act="agotados"]:has-text("Agotados · 1")'); ok(true, 'el botón muestra cuántos hay agotados');
  // el mesero recibe «listo» por la sincronización incremental (≤ 4 s)
  await ped(mesero); await mesero.waitForSelector('.line:has-text("Churrasco") .tag:text("Listo para servir")', { timeout: 12000 });
  ok(true, 'el mesero ve el churrasco listo sin recargar');
  await carta(mesero); await mesero.click('[data-cat="Platos fuertes"]'); await mesero.waitForSelector('.prod.off:has-text("Pepián")', { timeout: 12000 }); ok(true, 'el mesero ve el pepián agotado');
  await ped(mesero); await mesero.click('[data-serve]'); await ped(mesero); await mesero.waitForSelector('.line:has-text("Churrasco") .tag:text("Servido")');
  await ped(mesero); await vis(mesero, '[data-void]').click(); await mesero.waitForSelector('text=Anularlo requiere al cajero o al encargado'); await mesero.click('[data-x]');
  await carta(mesero); await vis(mesero, '#sendbar [data-act="cuenta"]').click(); await mesero.waitForSelector('text=La caja ya tiene la cuenta lista');
  await mesero.waitForSelector('[data-act="reabrir"]'); ok(true, 'pidió la cuenta: el mesero ve «Agregar más»');
  await mesero.evaluate(() => { window.__imp = 0; window.print = () => { window.__imp++ } }); await carta(mesero); await mesero.click('[data-act="precuenta"]');
  { const t = await mesero.evaluate(() => document.querySelector('#prn').innerText);
    ok(await mesero.evaluate(() => window.__imp) === 1 && /PRECUENTA/.test(t) && /OPCIONAL/.test(t) && /Total sin propina/.test(t) && /Total con propina/.test(t) && /No es factura/.test(t), 'precuenta: se imprime con total sin propina y propina OPCIONAL'); }
  // caja: cobra la limonada pendiente (aún en barra) por producto y luego el resto
  await caja.reload(); await caja.waitForSelector('#main .top'); /* aquí no hay Realtime: el borrado del plato de prueba se ve al recargar */
  if (!(await caja.locator('[data-caja]').count())) await vis(caja, '[data-go="caja"]').click();
  await caja.waitForSelector('[data-caja]:has-text("M1") .tag:text("Pidió la cuenta")', { timeout: 15000 }); await caja.click('[data-caja]:has-text("M1")');
  await caja.click('[data-split="producto"]'); await caja.locator('.cl:has-text("Limonada") [data-sel]').check(); await caja.click('[data-tip="0"]'); await caja.click('[data-pay="tarjeta"]');
  await caja.click('[data-act="cobrar"]'); await caja.waitForSelector('text=Saldo Q95.00');
  ok(true, 'caja cobra por producto y queda el saldo correcto');
  await caja.waitForSelector('.sheet:has-text("¿Emitimos la factura FEL")'); ok(true, 'al cobrar ofrece la factura FEL'); await caja.click('.sheet [data-x]');
  await caja.fill('#nit', '1234567-8'); await caja.waitForSelector('#nit-st .pbar'); await caja.waitForFunction(() => document.querySelector('#nitn') && document.querySelector('#nitn').value === 'CLIENTE DE PRUEBA, S.A.');
  await caja.waitForSelector('#nitn.nmok'); ok(!(await caja.locator('#nit-st').innerText()).includes('CLIENTE DE PRUEBA'), 'NIT: aparece la barra y el nombre sale UNA vez, en la casilla Nombre con ✓ (sin botón)');
  await caja.fill('#nit', '1234567890101'); await caja.waitForFunction(() => /JUAN PEREZ/.test(document.querySelector('#nitn').value));
  ok(global.__FN.some(x => x.accion === 'cui' && x.cui === '1234567890101') && (await caja.inputValue('#nitn')) === 'JUAN PEREZ DE PRUEBA', '13 dígitos = DPI: busca por CUI');
  await caja.fill('#nit', '1234567-8'); await caja.waitForFunction(() => /CLIENTE DE PRUEBA/.test(document.querySelector('#nitn').value));
  await caja.click('[data-split="una"]'); await caja.click('[data-tip="10"]'); await caja.click('[data-pay="efectivo"]'); await caja.fill('#recv', '200');
  ok((await caja.locator('#chg').innerText()) === 'Q95.50', 'el cambio se calcula (200 − 104.50)');
  ok(await caja.locator('#cwa').count() === 1, 'v667: «WhatsApp del cliente» está en el cobro, junto al NIT'); await caja.fill('#cwa', '4226 5795');
  await caja.click('[data-act="cobrar"]'); await caja.waitForSelector('text=Cuenta cerrada');
  // factura FEL: abre NEXA FEL con la precarga (sin la propina) y luego se anota serie y número
  await caja.waitForSelector('.sheet:has-text("¿Emitimos la factura FEL")'); await caja.fill('#fnit', '1234567-8'); await caja.fill('#fnom', 'Distribuidora La Ceiba');
  await caja.evaluate(() => document.addEventListener('click', e => { const a = e.target.closest('[data-abre]'); if (a) { window.__felHref = a.href; e.preventDefault(); } }));
  await caja.click('.sheet [data-abre]'); const href = await caja.evaluate(() => window.__felHref); const pop = { url: () => href };
  const pre = JSON.parse(Buffer.from(href.split('pre=')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  const totPre = pre.l.reduce((a, l) => a + Number(l.c) * Number(l.p), 0);
  ok(pop.url().startsWith('https://nexa-fel.pages.dev/#/nueva?pre=') && pre.r.tipo === 'NIT' && pre.r.numero === '12345678' && Math.abs(totPre - 104.5) < 0.01 && pre.l.some(l => /Churrasco/.test(l.d)) && pre.l.some(l => /Propina/.test(l.d) && Number(l.p) === 9.5), 'NEXA FEL se abre con NIT y productos (Q95.00 + propina Q9.50, que va en la factura por omisión): ' + JSON.stringify(pre));
  await caja.waitForSelector('.sheet:has-text("Anotar la factura")'); await caja.fill('#fse', 'cdf0a574'); await caja.fill('#fnu', '1211190196'); await caja.click('[data-fok]');
  await caja.waitForSelector('.tag:text("Factura CDF0A574-1211190196")'); ok(true, 'el cobro queda con su factura anotada');
  ok((await caja.locator('[data-fel]').count()) === 1, 'el otro cobro sigue disponible para facturar');
  // factura de PRUEBAS (Digifact TEST) desde la caja: buscar NIT → certificar → ticket / WhatsApp
  await caja.click('[data-fel]'); await caja.waitForSelector('.sheet:has-text("Factura de prueba")'); await caja.fill('#fnom', ''); await caja.fill('#fnit', '1234567-8');
  await caja.waitForFunction(() => document.querySelector('#fnom').value === 'CLIENTE DE PRUEBA, S.A.'); ok(true, 'en la factura, el nombre del NIT aparece solo');
  ok(await caja.inputValue('#fwa0') === '4226 5795', 'v667: el WhatsApp escrito en el cobro ya viene en la factura');
  await caja.fill('#fwa0', '5555 1234'); await caja.click('[data-fprueba]'); await caja.waitForSelector('.sheet:has-text("Factura de prueba certificada")');
  const em = global.__FN.find(x => x.accion === 'emitir');
  ok(em && em.confirmacion === 'CERTIFICAR-TEST' && em.receptor.tipoId === 'NIT' && em.receptor.id === '12345678' && em.receptor.nombre === 'CLIENTE DE PRUEBA, S.A.' && Number.isInteger(em.pago), 'certifica la factura de prueba con el NIT y el nombre confirmados: ' + JSON.stringify(em));
  ok((await caja.locator('.sheet').innerText()).includes('A1B2C3D4'), 'muestra serie y número');
  await caja.waitForSelector('#fwa-auto:has-text("Enviada al +502 5555 1234")'); await caja.waitForSelector('#fwa-cnt:has-text("1 de 5")');
  ok(true, 'WhatsApp: se ve el número completo y el consumo de envíos (1 de 5)');
  await caja.click('.sheet [data-pdf="ticket"]'); await caja.waitForSelector('iframe#prnpdf', { state: 'attached' }); ok(true, 'Ticket abre directo la impresión (marco de impresión, sin descargar)');
  ok(global.__FN.filter(x => x.accion === 'whatsapp').every(x => x.tipo === 'carta'), 'WhatsApp: por omisión se envía en tamaño carta');
  ok(em.telefono === '55551234' && global.__FN.filter(x => x.accion === 'whatsapp' && x.pago === em.pago).length === 0, 'v668: al certificar, el WhatsApp va en la MISMA llamada (sin segunda llamada) al número del cobro');
  await caja.click('.sheet [data-x]');
  await vis(caja, '[data-go="salon"]').click(); ok(/limpiar/.test(await caja.locator('[data-mesa]:has-text("M1")').getAttribute('class')), 'la mesa M1 queda por limpiar');
  await caja.click('[data-mesa]:has-text("M1")'); await caja.waitForSelector('text=M1 lista para nuevos clientes');
  await vis(caja, '[data-go="caja"]').click(); await caja.click('[data-act="cierre"]'); await caja.waitForSelector('h1:has-text("Cierre de caja")');
  await caja.fill('[data-cz="200"]', '3'); await caja.fill('[data-cz="1"]', '4'); await caja.fill('[data-cz="0.5"]', '1');
  ok((await caja.locator('#cz-cuadre tr').first().innerText()).includes('Cuadrado'), 'cierre (v623): el arqueo por denominaciones cuadra en pantalla (fondo 500 + efectivo 104.50 = 604.50)');
  await caja.click('[data-hx="czcerrar"]'); await caja.waitForSelector('.sheet:has-text("Caja cerrada")');
  ok((await caja.locator('.sheet .tot.big').innerText()).includes('Cuadrado'), 'cierre de caja guardado en el servidor: esperado 604.50, contado 604.50, cuadrado');
  await caja.click('.sheet [data-czt="c"]'); ok((await caja.locator('#prn').innerText()).includes('CORTE DE CAJA') && await caja.locator('#prn.carta').count() === 1, 'corte de caja imprimible en carta');
  await caja.click('.sheet [data-x]');
  await vis(caja, '[data-go="historial"]').click(); await caja.waitForSelector('table.xg tbody tr[data-hr]');
  ok((await caja.locator('table.xg tbody tr[data-hr]').count()) >= 1 && (await caja.locator('table.xg tfoot').innerText()).includes('Q'), 'Historial (v623): cobros del día con recibo y suma');
  /* la tabla se redibuja al terminar de cargar: si el toque cae justo en ese momento, se repite como lo haría la persona */
  for (let k = 0; k < 3; k++) { await caja.click('table.xg tbody tr[data-hr]'); try { await caja.waitForSelector('.sheet:has-text("R-0000")', { timeout: 4000 }); break } catch (e) { if (k === 2) throw e } } await caja.click('.sheet [data-x]');
  // distintivo «PARA LLEVAR» (Carlos, 11-dic): cocina y barra saben qué va para llevar
  await carta(mesero); await vis(mesero, '[data-go="salon"]').click(); await carta(mesero); await mesero.click('[data-act="llevar"]'); await mesero.click('.sheet [data-ok]'); await mesero.waitForSelector('h1:has-text("PARA LLEVAR")', { timeout: 8000 }).catch(async e => { await mesero.screenshot({ path: '/tmp/fallo-llevar.png' }); console.log('DBG', (await mesero.locator('#main').innerText()).slice(0, 300), '| modal:', (await mesero.locator('#modal').innerText()).slice(0, 200)); throw e });
  await carta(mesero); await mesero.click('[data-cat="Platos fuertes"]');
  for (let i = 0; i < 4; i++) await agrega(mesero, 'Churrasco');
  await ped(mesero); await mesero.waitForSelector('.line:has-text("4 × Churrasco") [data-edit]', { timeout: 10000 }).catch(async e => { console.log('DBG', JSON.stringify(await mesero.locator('.line').allInnerTexts()), JSON.stringify(await mesero.evaluate(()=>window.__ag))); throw e }); await mesero.waitForFunction(() => !document.body.innerText.includes('Guardando'));
  await ped(mesero); await mesero.click('.line:has-text("4 × Churrasco") [data-edit]'); await mesero.waitForSelector('.sheet:has-text("¿A cuántos aplica?")'); await mesero.fill('#note', 'sin cebolla'); await mesero.click('[data-esave]');
  /* la pantalla se pone al día con lo que confirmó el servidor (puede llegar una actualización intermedia antes de la final) */
  await mesero.waitForFunction(() => { const t = [...document.querySelectorAll('.line')].filter(l => l.textContent.includes('Churrasco')).map(l => l.innerText); return t.length === 2 && t.some(x => /3 ×/.test(x)) && t.some(x => /1 ×/.test(x) && /sin cebolla/.test(x)) }, null, { timeout: 12000 }).catch(() => {});
  const lns = await mesero.locator('.line:has-text("Churrasco")').allInnerTexts();
  ok(lns.length === 2 && lns.some(t => /3 ×/.test(t) && !/cebolla/.test(t)) && lns.some(t => /1 ×/.test(t) && /sin cebolla/.test(t)), '4 toques = una línea (4 ×); «Editar» a 1 con «sin cebolla» la separa (3 × y 1 ×): ' + JSON.stringify(lns));
  // − y + corrigen la cantidad antes de enviar; el servidor guarda la cantidad final
  { await ped(mesero); await mesero.waitForSelector('.line:has-text("3 × Churrasco") [data-qp]'); await mesero.waitForFunction(() => !document.body.innerText.includes('Guardando'));
    /* un toque justo cuando la lista se redibuja (sincronización cada 3 s aquí) puede perderse: se reintenta como lo haría la persona */
    await ped(mesero); const toca = async (de, btn, a) => { for (let k = 0; k < 4; k++) { await mesero.locator(`.line:has-text("${de} × Churrasco"):not(:has-text("cebolla")) [${btn}]`).click(); try { await ped(mesero); await mesero.waitForSelector(`.line:has-text("${a} × Churrasco"):not(:has-text("cebolla"))`, { timeout: 2500 }); return } catch (_) {} } throw new Error('cantidad: no cambió de ' + de + ' a ' + a) };
    await toca(3, 'data-qp', 4); await toca(4, 'data-qm', 3); await toca(3, 'data-qm', 2); await toca(2, 'data-qp', 3);
    ok(true, 'cantidad: + y − cambian al instante (3 → 4 → 2 → 3)'); }
  await carta(mesero); await vis(mesero, '#sendbar [data-act="send"]').click(); await mesero.waitForSelector('text=Comanda enviada a Cocina');
  await cocina.waitForFunction(() => { const t = [...document.querySelectorAll('.tk')].find(x => x.querySelector('.llvbar')); return t && [...t.querySelectorAll('li')].some(li => li.querySelector('.q').textContent === '3') });
  ok(true, 'cocina recibe 3 churrascos en una línea (el servidor guardó la cantidad final)');
  // después de pedir la cuenta se puede agregar más: la cuenta se reabre sola
  await carta(mesero); await vis(mesero, '#sendbar [data-act="cuenta"]').click(); await mesero.waitForSelector('[data-act="reabrir"]');
  await carta(mesero); await mesero.click('[data-cat="Bebidas"]'); await agrega(mesero, 'Limonada');
  await mesero.waitForFunction(() => !document.querySelector('[data-act="reabrir"]')); await ped(mesero); await mesero.waitForSelector('.line:has-text("Limonada") [data-del]');
  await mesero.reload(); await mesero.waitForSelector('#main .top'); await carta(mesero); await vis(mesero, '[data-go="salon"]').click(); await mesero.click('[data-cta]:has-text("Para llevar")');
  await ped(mesero); await mesero.waitForSelector('.line:has-text("Limonada")'); ok(await mesero.locator('[data-act="reabrir"]').count() === 0, 'tras pedir la cuenta, agregar un producto la reabre (queda guardado)');
  await cocina.waitForSelector('.tk .llvbar', { timeout: 12000 });
  ok(/^Para llevar/.test(await cocina.locator('.tk:has(.llvbar) .hd b').innerText()) && /PARA LLEVAR/.test(await cocina.locator('.llvbar').innerText()) && await cocina.locator('.tk:has(b:text-is("M1")) .llvbar, .tk:has(b:text-is("M1")) .llv').count() === 0, 'cocina: lo para llevar sale con la etiqueta naranja «PARA LLEVAR» (y M1 no)');
  // teléfono bloqueado y desbloqueado (Carlos, 11-dic): al volver se pide al instante lo pendiente y se rehace el canal, sin esperar ni recargar
  { let reqs = 0; cocina.on('request', r => { if (/\/rest\/v1\//.test(r.url())) reqs++ });
    await cocina.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); ocultoDesde = Date.now() - 60000; });
    await cocina.waitForTimeout(300); reqs = 0;
    await cocina.evaluate(() => { ultimo = Date.now(); Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await cocina.waitForTimeout(1200);
    ok(reqs > 0, 'al desbloquear, la pantalla se pone al día sola en menos de 1.2 s (' + reqs + ' consultas)'); }
  // v670 · Inventario (R12): insumo con presentación, compra en cajas, receta, ranking, conteo con nota y merma desde Cocina; todo por la RLS real
  { await vis(admin, '[data-go="inventario"]').click(); await admin.waitForSelector('[data-ivt="insumos"]'); await admin.click('[data-ivt="insumos"]');
    await admin.click('[data-iv="nuevo"]'); await admin.fill('#ivn', 'Carne de res'); await admin.fill('#ivcat', 'Carnes'); await admin.selectOption('#ivu', 'lb'); await admin.fill('#ivpr', 'caja');
    await admin.fill('#ivfa', '20'); await admin.fill('#ivmi', '5'); await admin.fill('#ivco', '45'); await admin.click('#modal [data-ivsave]'); await admin.waitForSelector('tr[data-ivi]:has-text("Carne de res")');
    ok(/0 lb/.test(await admin.locator('tr[data-ivi]:has-text("Carne de res")').innerText()), 'v670: insumo nuevo «Carne de res» (se cuenta en lb, se compra en caja de 20) empieza en 0');
    await admin.click('[data-ivt="movs"]'); await admin.click('[data-iv="compra"]'); await admin.selectOption('[data-mfi="0"]', { label: 'Carne de res' });
    await admin.selectOption('[data-mfm="0"]', '20'); await admin.fill('[data-mfc="0"]', '1'); await admin.fill('[data-mfp="0"]', '900'); await admin.click('#modal [data-msave]'); await admin.waitForSelector('text=Compra registrada');
    await admin.waitForSelector('.xg td:has-text("+20 lb")'); ok(true, 'v670: compra de 1 caja = +20 lb (costo por lb Q45) en «Entradas y mermas»');
    await admin.click('[data-ivt="recetas"]'); await admin.click('tr[data-ivr]:has-text("Churrasco")'); await admin.selectOption('#modal [data-rfi="0"]', { label: 'Carne de res (lb)' });
    await admin.fill('#modal [data-rfc="0"]', '0.5'); await admin.click('#modal [data-rsave]'); await admin.waitForSelector('text=Receta guardada');
    await admin.waitForFunction(() => [...document.querySelectorAll('tr[data-ivr]')].some(r => /Churrasco/.test(r.textContent) && /Q22\.50/.test(r.textContent)));
    ok(true, 'v670: receta del Churrasco (0.5 lb) → costo Q22.50 y food cost en «Recetas y costo»');
    await admin.click('[data-ivt="ventas"]'); await admin.click('[data-hper="i:hoy"]'); await admin.waitForSelector('.xg tbody tr:has-text("Churrasco")');
    ok(true, 'v670: «Ventas por plato» muestra el ranking de hoy con los churrascos enviados');
    await admin.click('[data-ivt="conteo"]'); await admin.fill('tr:has-text("Carne de res") [data-ivc]', '18'); await admin.click('[data-iv="conteo"]'); await admin.waitForSelector('text=escribe una nota');
    await admin.fill('#iv-cnota', 'Conteo de prueba'); await admin.click('[data-iv="conteo"]'); await admin.waitForSelector('text=Conteo guardado');
    ok(true, 'v670: el conteo que difiere más de 5 % pide nota y luego se guarda');
    await cocina.click('[data-iv="merma"]'); await cocina.selectOption('#modal [data-mfi="0"]', { label: 'Carne de res' }); await cocina.fill('#modal [data-mfc="0"]', '0.5');
    await cocina.fill('#ivdet', 'Se quemó'); await cocina.click('#modal [data-msave]'); await cocina.waitForSelector('text=Merma registrada');
    ok(await cocina.locator('[data-go="inventario"]').count() === 0, 'v670: Cocina anota una merma desde su pantalla sin ver el Inventario');
    ok(await mesero.locator('[data-go="inventario"]').count() === 0, 'v670: el mesero no ve Inventario'); }
  /* v737 (Carlos, 31-dic: «mantener presionado para eliminar»): − n + en la tarjeta, «Deshacer» y anular manteniendo presionado, contra la base real */
  { await carta(mesero); await vis(mesero, '[data-go="salon"]').click(); await mesero.click('[data-mesa]:has-text("M2")'); await mesero.click('[data-ok]'); await mesero.waitForSelector('text=Pedido · Mesa M2');
    await mesero.click('[data-cat="Bebidas"]'); const tj = mesero.locator('[data-tj]:has-text("Horchata")'), cuenta = () => tj.locator('.nxp b').innerText().catch(() => '0');
    const mandados = []; mesero.on('request', r => { if (/\/rest\/v1\/lineas/.test(r.url()) && ['POST', 'PATCH', 'DELETE'].includes(r.method())) mandados.push(r.method()) });
    await mesero.route('**/rest/v1/lineas*', async r => { if (r.request().method() !== 'GET') await new Promise(x => setTimeout(x, 500)); await r.continue() });   /* servidor lento: los toques seguidos no se pierden ni se cruzan */
    const toque = async s => { await tj.locator(s).evaluate(b => b.click()); await mesero.waitForTimeout(40) };
    for (let i = 0; i < 5; i++) await toque('.nxp [data-add]'); for (let i = 0; i < 2; i++) await toque('[data-menos]'); ok(await cuenta() === '3', 'v737: 5 toques en + y 2 en − con el servidor lento: la tarjeta dice 3 al instante');
    ok(/^3/.test(await mesero.locator('.ped-b').innerText()), 'v737: la barra dice «3 por enviar»');
    await mesero.waitForTimeout(2600); await toque('[data-menos]'); await toque('.nxp [data-add]'); await toque('.nxp [data-add]'); await mesero.waitForTimeout(2200);
    const base = async () => { await mesero.reload(); await mesero.waitForSelector('#main .top'); await vis(mesero, '[data-go="salon"]').click(); await mesero.click('[data-mesa]:has-text("M2")'); await mesero.waitForSelector('text=Pedido · Mesa M2'); await mesero.click('[data-cat="Bebidas"]'); return cuenta() };
    const n1 = await base(); ok(n1 === '4', 'v737: la base guardó 4 (3 − 1 + 2): ' + n1); ok(mandados.length <= 6, 'v737: 10 toques = ' + mandados.length + ' guardados (se juntan)');
    await ped(mesero); await mesero.click('.line:has-text("Horchata") [data-del]'); await mesero.waitForSelector('.nxt:has-text("4 × Horchata quitado")'); ok(await mesero.locator('.line').count() === 0, 'v737: «Quitar» saca la línea y ofrece «Deshacer»');
    await mesero.click('.nxt [data-deshacer]'); await mesero.waitForSelector('.line:has-text("4 × Horchata")'); await mesero.waitForTimeout(2200); await mesero.unroute('**/rest/v1/lineas*'); const n2 = await base(); ok(n2 === '4', 'v737: «Deshacer» la devuelve igual y queda en la base: ' + n2);
    await mesero.click('#sendbar [data-act="send"]'); await mesero.waitForSelector('text=Comanda enviada a Barra');
    await admin.reload(); await admin.waitForSelector('#main .top'); await vis(admin, '[data-go="salon"]').click(); await admin.click('[data-mesa]:has-text("M2")'); await admin.click('.line:has-text("Horchata") [data-void]');
    const g = admin.locator('#modal [data-gesto]'); ok(await g.getAttribute('aria-disabled') === 'true' && await admin.locator('.nxg-mot [aria-pressed=true]').count() === 0, 'v737: anular un plato pide elegir el motivo (ninguno viene puesto)');
    await admin.click('.nxg-mot button:has-text("Error del mesero")'); await g.click(); await admin.waitForTimeout(500); ok(await admin.locator('.line.anul').count() === 0 && await g.isVisible(), 'v737: un toque corto no anula');
    await g.click({ delay: 1200 }); await admin.waitForSelector('.line.anul:has-text("Error del mesero")'); ok(true, 'v737: mantener presionado 1 s anula con el motivo elegido');
    await carta(mesero) }
  for (const [n, p] of [['admin', admin], ['caja', caja], ['mesero', mesero], ['cocina', cocina]]) ok(!p.errs.length, n + ': sin errores de JavaScript ' + p.errs.join(' | '));
  // v633 (Carlos, 12-dic): «Cerrar sesión» en el perfil (👤): borra la sesión guardada y vuelve a NEXA
  await carta(mesero); await mesero.click('#yo'); await mesero.waitForSelector('#modal [data-salir]'); ok(await mesero.locator('#modal [data-act=gusuarios]').count() === 0, 'v634: el mesero NO tiene «Usuarios del restaurante» en su perfil'); ok(/Cerrar sesión/.test(await mesero.locator('#modal [data-salir]').innerText()), 'v633: el perfil 👤 tiene «Cerrar sesión»');
  mesero.once('dialog', d => d.accept()); await Promise.all([mesero.waitForURL(u => !/restaurante\.html/.test(String(u)), { timeout: 8000 }), mesero.click('#modal [data-salir]')]);
  ok(await mesero.evaluate(() => !Object.keys(localStorage).some(k => /^sb-.*-auth-token/.test(k))), 'v633: al cerrar sesión no queda la sesión guardada y sale de Restaurantes');
  await br.close(); process.exit(fallos ? 1 : 0);
})().catch(async e => { console.log('FALLO', e.message.split('\n')[0], (e.stack||'').split('\n').find(l=>l.includes('flujo_real'))||''); try{for(const p of (global.__P||[])){console.log('TOAST:', await p.locator('.toast').allInnerTexts(), 'ERR:', p.errs);await p.screenshot({path:'/tmp/claude-0/-home-user/4830596a-3f77-583a-b29a-1bd17fb8bf24/scratchpad/ui/falla-'+(global.__P.indexOf(p))+'.png'})}}catch(_){} process.exit(1) });
