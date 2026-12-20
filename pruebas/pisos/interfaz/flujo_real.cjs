/* NEXA Pisos · prueba de interfaz contra el servidor LOCAL (mini PostgREST + PostgreSQL con CORE, PI00 y PI01 reales).
   Gerente (PC), vendedor (teléfono) y bodega (PC): todo pasa por la RLS real. config.js apunta al servidor local; *.supabase.co se bloquea.
   La función pisos-fel se SIMULA (su lógica se prueba aparte con PostgreSQL real: test_pisos_fel.sh). Opcional: 3.er argumento = carpeta para capturas. */
const { chromium } = require('playwright');
const [WEB, API, CAP] = process.argv.slice(2);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = email => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: email, email, role: 'authenticated', exp: 4102444800, aud: 'authenticated' }) + '.x';
let fallos = 0; const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALLO ') + m); if (!c) fallos++ };
const FN = [];
(async () => {
  const br = await chromium.launch();
  async function persona(email, w, h) {
    const ctx = await br.newContext({ viewport: { width: w, height: h } });
    await ctx.route(/supabase\.co|fonts\.googleapis/, r => r.abort());
    await ctx.route(/\/functions\/v1\/pisos-fel/, async r => {
      const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: H, body: 'ok' });
      const b = JSON.parse(r.request().postData() || '{}'); FN.push(b);
      const doc = { estadoFiscal: 'certificado', total: '1000.00', receptor: { tipoId: 'NIT', id: '1234567', nombre: 'CLIENTE DE PRUEBA, S.A.' }, serie: 'A1B2C3D4', numero: '1001', autorizacion: 'X' };
      const j = b.accion === 'estado' ? { ok: true, habilitado: true, whatsapp: true, puedeCertificar: true, ambiente: 'test', documento: null } : b.accion === 'nit' ? { ok: true, nit: b.nit, nombre: 'CLIENTE DE PRUEBA, S.A.' } : b.accion === 'cui' ? { ok: true, encontrado: true, nombre: 'JUAN PEREZ DE PRUEBA' }
        : b.accion === 'emitir' ? { ok: true, operacion: 'certificada', documento: doc } : b.accion === 'whatsapp' ? { ok: true, enviado: true, telefono: '…' + String(b.telefono).slice(-4) }
        : b.accion === 'descargar' ? { ok: true, nombre: 'FACTURA-PRUEBAS-A1B2C3D4-1001.pdf', mime: 'application/pdf', base64: Buffer.from('%PDF-1.4 prueba').toString('base64') } : { ok: false, error: 'no simulado' };
      return r.fulfill({ status: 200, headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(j) });
    });
    await ctx.route(/\/config\.js(\?|$)/, r => r.fulfill({ contentType: 'application/javascript', body: `window.PA_CONFIG={url:'${API}',key:'clave-local-de-prueba'};` }));
    const s = { access_token: jwt(email), token_type: 'bearer', expires_in: 3600 * 24 * 365 * 50, expires_at: 4102444800, refresh_token: 'r', user: { id: email, email, aud: 'authenticated', role: 'authenticated' } };
    await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-localhost-auth-token', JSON.stringify(s)]);
    const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
    await p.goto(WEB + '/pisos.html#inicio'); await p.waitForSelector('#main .top, .gate', { timeout: 20000 });
    if (await p.locator('.gate').count()) console.log('PANTALLA DE ACCESO para', email, ':', (await p.locator('.gate').innerText()).replace(/\n+/g, ' / '));
    return p;
  }
  const vis = (p, s) => p.locator(s).locator('visible=true').first();
  const toast = (p, t) => p.waitForSelector(`.toast:has-text("${t}")`, { timeout: 30000 });
  const foto = async (p, n) => { if (CAP) await p.screenshot({ path: `${CAP}/${n}.png` }) };

  // 1) gerente: empresa nueva → carga los datos de ejemplo
  const ger = await persona('dueno@t.co', 1400, 900);
  ok(await ger.locator('text=Empecemos').count() === 1, 'gerente: empresa sin datos muestra «Empecemos»');
  await ger.click('[data-act="ejemplo"]'); await toast(ger, 'Datos de ejemplo cargados');
  const nav = (await ger.locator('#nav .nav').allInnerTexts()).map(x => x.replace(/\d+$/, '').trim()).join(',');
  ok(nav === 'Inicio,Vender,Catálogo,Existencias,Despachos,Ventas,Cierre del día,Ajustes', 'gerente: 8 secciones sin «Cómo funciona» (' + nav + ')');
  ok(await ger.locator('#rolbox').isHidden() && await ger.locator('#reset').isHidden(), 'gerente: sin selector «Ver como (prototipo)» ni datos de ejemplo del navegador');
  await vis(ger, '[data-act="go"][data-k="existencias"]').click(); await ger.waitForSelector('text=Porcelanato Carrara Blanco');
  ok(await ger.locator('.ex-d th').count() === 11, 'existencias: Sucursal 1–5 y Bodega 1–4 en columnas (más producto y total)');
  const cols = (await ger.locator('.ex-d th').allInnerTexts()).map(x => x.split('\n')[0]).slice(1, 10).join(',');
  ok(cols === 'Sucursal 1,Sucursal 2,Sucursal 3,Sucursal 4,Sucursal 5,Bodega 1,Bodega 2,Bodega 3,Bodega 4', 'orden fijo: sucursales y luego bodegas');
  await foto(ger, 'r1-existencias');

  // 2) vendedor (teléfono): factura FEL integrada con NIT que trae el nombre solo, luego WhatsApp
  const ven = await persona('vende@t.co', 390, 844);
  const tabs = (await ven.locator('#tabbar button').allInnerTexts()).map(x => x.trim()).filter(Boolean).join(',');
  ok(/Inicio/.test(tabs) && /Ventas/.test(tabs), 'vendedor (teléfono): barra inferior (' + tabs + ')');
  await ven.evaluate(() => { location.hash = 'vender' }); await ven.waitForSelector('#uu');
  await ven.fill('#pq', 'Carrara'); await vis(ven, '[data-act="pickQ"]:has-text("Carrara")').click(); await ven.waitForSelector('#uu');
  await ven.fill('#uu', '60'); await vis(ven, '[data-act="addCart"]').click(); await toast(ven, '60 unidades agregadas');
  await vis(ven, '[data-act="cobroSheet"]').click(); await ven.waitForSelector('#cobro');
  await ven.waitForFunction(() => window.R_ && window.R_.felT && window.R_.felT.habilitado, null, { timeout: 10000 });
  await ven.fill('#cnit', '1234567'); await ven.waitForSelector('#cnit-st:has-text("CLIENTE DE PRUEBA")', { timeout: 10000 });
  ok(await ven.inputValue('#cn') === 'CLIENTE DE PRUEBA, S.A.', 'cobro: al escribir el NIT aparece el nombre solo');
  ok(await ven.locator('[data-act="doc"][data-k="F"].on').count() === 1, 'cobro: con NIT se elige Factura FEL');
  await foto(ven, 'r2-cobro-nit');
  await ven.click('[data-act="cobrar"]'); await ven.waitForSelector('#felbox:has-text("Factura certificada")', { timeout: 30000 });
  const em = FN.find(b => b.accion === 'emitir');
  ok(em && em.venta > 0 && em.receptor.tipoId === 'NIT' && em.receptor.id === '1234567' && em.receptor.nombre === 'CLIENTE DE PRUEBA, S.A.' && em.confirmacion === 'CERTIFICAR-TEST', 'al cobrar se certifica en el mismo momento (sin abrir NEXA FEL)');
  ok(await ven.locator('.sheet:has-text("Traslado T-0001")').count() === 1, 'la venta que no alcanza en la sucursal genera el traslado desde la bodega');
  await foto(ven, 'r3-factura');
  await ven.fill('#fwa', '5555 1234'); await ven.click('[data-act="felWa"]'); await ven.waitForSelector('#fwa-st:has-text("Enviada al …1234")');
  ok(FN.some(b => b.accion === 'whatsapp' && b.telefono === '55551234' && b.venta === em.venta), 'la factura se envía por WhatsApp desde el mismo cobro');
  await ven.click('[data-act="felPdf"][data-k="ticket"]'); await ven.waitForTimeout(400);
  ok(FN.some(b => b.accion === 'descargar' && b.tipo === 'ticket'), 'ticket PDF de la factura');
  await ven.click('.sheet [data-act="close"]:has-text("Nueva venta")');
  // venta con recibo (CF)
  await ven.fill('#uu', '4'); await vis(ven, '[data-act="addCart"]').click(); await vis(ven, '[data-act="cobroSheet"]').click(); await ven.waitForSelector('#cobro');
  await ven.click('[data-act="doc"][data-k="R"]'); await ven.click('[data-act="cobrar"]'); await ven.waitForSelector('.sheet:has-text("Recibo R-0001")', { timeout: 20000 });
  ok(true, 'venta con recibo: Recibo R-0001');
  await ven.click('.sheet [data-act="close"]:has-text("Nueva venta")');
  // cliente guardado: al volver a escribir el mismo NIT aparecen nombre y teléfono sin consultar a SAT
  const nitAntes = FN.filter(b => b.accion === 'nit').length;
  await ven.fill('#uu', '2'); await vis(ven, '[data-act="addCart"]').click(); await vis(ven, '[data-act="cobroSheet"]').click(); await ven.waitForSelector('#cobro');
  await ven.fill('#cnit', '1234567'); await ven.waitForSelector('#cnit-st:has-text("cliente guardado")', { timeout: 10000 });
  ok(await ven.inputValue('#cn') === 'CLIENTE DE PRUEBA, S.A.' && (await ven.inputValue('#ctel')).replace(/\D/g, '') === '55551234', 'cliente guardado: nombre y teléfono (el del WhatsApp) aparecen solos');
  ok(FN.filter(b => b.accion === 'nit').length === nitAntes, 'cliente guardado: no se consulta a SAT otra vez');
  await ven.click('#cobro [data-act="close"], .sheet [data-act="close"]').catch(() => {});
  await ven.keyboard.press('Escape').catch(() => {});

  // 3) bodega: prepara y carga el traslado; el vendedor lo recibe y entrega
  const bod = await persona('bodega@t.co', 1400, 900);
  await vis(bod, '[data-act="go"][data-k="despachos"]').click(); await bod.waitForSelector('.mvc:has-text("T-0001")');
  await bod.click('.mvc:has-text("T-0001") [data-e="cam"]'); await toast(bod, 'En camino');
  ok(true, 'bodega: traslado preparado y cargado');
  await ven.evaluate(() => { location.hash = 'despachos' }); await ven.click('[data-act="mas"]'); await ven.click('.sheet [data-act="actualizar"]'); await toast(ven, 'Actualizado');
  await ven.waitForSelector('[data-act="dt"][data-k="cam"]'); await ven.click('[data-act="dt"][data-k="cam"]');
  await ven.click('.mvc:has-text("T-0001") [data-e="rec"]'); await toast(ven, 'Recibido');
  await ven.click('[data-act="dt"][data-k="cam"]'); await ven.click('.mvc:has-text("T-0001") [data-e="ent"]'); await toast(ven, 'Entregado');
  ok(true, 'vendedor: recibe el traslado y lo entrega al cliente');

  // 4) gerente: inicio con filtros (datos del servidor) y cierre del día
  await vis(ger, '[data-act="actualizar"]').click(); await toast(ger, 'Actualizado');
  await vis(ger, '[data-act="go"][data-k="inicio"]').click(); await ger.waitForSelector('.kpi:has-text("Vendido")');
  await ger.waitForFunction(() => window.R_ && window.R_.RS.rows.length >= 2, null, { timeout: 10000 });
  const v = await ger.locator('.kpi:has-text("Ventas") .v').first().innerText();
  ok(v.trim() === '2', 'inicio del gerente: 2 ventas del período desde pis.resumen (' + v + ')');
  await foto(ger, 'r4-inicio');
  await vis(ger, '[data-act="go"][data-k="cierre"]').click(); await ger.waitForSelector('#cjc');
  const esp = await ger.locator('.res div[style*="font-size:30px"]').innerText(); const n = esp.replace(/[^0-9.]/g, '');
  await ger.fill('#cjc', n); await ger.waitForSelector('[data-act="cjCerrar"]:not([disabled])'); await ger.click('[data-act="cjCerrar"]'); await toast(ger, 'Día cerrado');
  ok(await ger.locator('text=Día cerrado a las').count() === 1, 'cierre del día guardado en el servidor (' + esp + ')');
  await foto(ger, 'r5-cierre');
  for (const [nm, p] of [['gerente', ger], ['vendedor', ven], ['bodega', bod]]) ok(p.errs.length === 0, nm + ': sin errores de JavaScript ' + p.errs.join(' | '));
  await br.close(); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('FALLO', e.message); process.exit(1) });
