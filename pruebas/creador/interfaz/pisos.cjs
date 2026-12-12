/* NEXA v613 · selector del creador en NEXA Pisos (tema oscuro, teléfono y PC) contra el servidor LOCAL. Nunca toca producción. Uso: node pisos.cjs WEB API [capturas] */
const { chromium } = require('playwright');
const [WEB, API, CAP] = process.argv.slice(2);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = email => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: email, email, role: 'authenticated', exp: 4102444800, aud: 'authenticated' }) + '.x';
let fallos = 0; const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALLO ') + m); if (!c) fallos++ };
(async () => {
  const br = await chromium.launch();
  async function persona(email, w, h, movil) {
    const ctx = await br.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: CAP ? 2 : 1, isMobile: !!movil, hasTouch: !!movil, colorScheme: 'dark' });
    await ctx.route(/supabase\.co|nexa-fel\.pages\.dev|\/functions\/v1\//, r => r.request().method() === 'OPTIONS' ? r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: 'ok' }) : r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'content-type': 'application/json' }, body: '{"ok":true,"habilitado":false}' }));
    await ctx.route(/\/config\.js(\?|$)/, r => r.fulfill({ contentType: 'application/javascript', body: `window.PA_CONFIG={url:'${API}',key:'clave-local-de-prueba'};` }));
    const s = { access_token: jwt(email), token_type: 'bearer', expires_in: 3600 * 24 * 365 * 50, expires_at: 4102444800, refresh_token: 'r', user: { id: email, email, aud: 'authenticated', role: 'authenticated' } };
    await ctx.addInitScript(([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('nexa_tema', 'oscuro') }, ['sb-localhost-auth-token', JSON.stringify(s)]);
    const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); return p;
  }
  const shot = async (p, n) => { if (CAP) await p.screenshot({ path: CAP + '/' + n + '.png' }) };
  const cel = await persona('plat@t.co', 390, 844, true);
  await cel.goto(WEB + '/pisos.html', { referer: WEB + '/' }); await cel.waitForSelector('.nxe .i', { timeout: 15000 });
  ok(await cel.locator('.nxe.dk').count() === 1, 'Pisos: la hoja sale en tema oscuro');
  ok(/Cerámicas del Valle/.test(await cel.locator('.nxe').innerText()) && /El Punto de la Cerámica/.test(await cel.locator('.nxe').innerText()), 'Pisos: el creador ve las 2 empresas');
  await shot(cel, 'p1-cel-oscuro-pisos');
  await cel.locator('.nxe button.i', { hasText: 'Cerámicas del Valle' }).click();
  await cel.waitForSelector('.nxe h2:has-text("Usuarios de inicio")', { timeout: 20000 });
  ok(/vallevendedor1/.test(await cel.locator('.nxe').innerText()) && (await cel.locator('.nxe [data-nxe=crear]').innerText()) === 'Crear 4 usuarios', 'Pisos: propone vallevendedor1, vendedor2, bodega1 y gerente1');
  await cel.click('.nxe [data-nxe=x]');
  ok(await cel.locator('.nxe-chip', { hasText: 'Cerámicas del Valle' }).count() === 1, 'Pisos: botón con el nombre de la empresa arriba');
  await shot(cel, 'p2-cel-oscuro-dentro');
  ok(cel.errs.length === 0, 'Pisos teléfono: sin errores de JavaScript ' + cel.errs.join(' | '));
  const pc = await persona('plat@t.co', 1440, 900);
  await pc.goto(WEB + '/pisos.html', { referer: WEB + '/' }); await pc.waitForSelector('.nxe .i', { timeout: 15000 });
  await pc.locator('.nxe button.i', { hasText: 'Cerámicas del Valle' }).click(); await pc.waitForSelector('.nxe-chip', { timeout: 20000 });
  await pc.waitForTimeout(500); await pc.click('.nxe-chip'); await pc.waitForSelector('.nxe .i'); await pc.waitForTimeout(400);
  await shot(pc, 'p3-pc-oscuro-cambio');
  ok(pc.errs.length === 0, 'Pisos PC: sin errores de JavaScript ' + pc.errs.join(' | '));
  const du = await persona('vende@t.co', 390, 844, true);
  await du.goto(WEB + '/pisos.html', { referer: WEB + '/' }); await du.waitForSelector('#main .top, .gate, .mtop', { timeout: 15000 });
  ok(await du.locator('.nxe, .nxe-chip').count() === 0, 'vendedor (no creador): entra directo como antes');
  await br.close(); console.log(fallos ? 'CON FALLOS' : 'TODO OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('FALLO ' + e.message); process.exit(1) });
