/* NEXA v613 · interfaz del selector de empresa del creador (nexa/restaurante.html + apple/nx-empresas.js) contra el servidor LOCAL (mini PostgREST + PostgreSQL con CORE, C23 y R00 reales).
   La función core-accesos se SIMULA aquí (su lógica se prueba con core_accesos_nuevo_test.ts); todo lo demás pasa por la RLS y las funciones reales. Nunca toca producción.
   Uso: node selector.cjs WEB API [carpeta_capturas] */
const { chromium } = require('playwright');
const [WEB, API, CAP] = process.argv.slice(2);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = email => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: email, email, role: 'authenticated', exp: 4102444800, aud: 'authenticated' }) + '.x';
let fallos = 0; const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALLO ') + m); if (!c) fallos++ };
(async () => {
  const br = await chromium.launch();
  const llamadas = [], acc = [];
  async function persona(email, w, h, movil) {
    const ctx = await br.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: CAP ? 2 : 1, isMobile: !!movil, hasTouch: !!movil });
    await ctx.route(/supabase\.co|nexa-fel\.pages\.dev/, r => r.abort());
    await ctx.route(/\/functions\/v1\/(restaurante-fel|core-accesos)/, async r => {
      const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: H, body: 'ok' });
      const b = JSON.parse(r.request().postData() || '{}');
      if (/core-accesos/.test(r.request().url())) {
        acc.push(b); const ya = b.usuario === 'trigalbarra1';   // un usuario que «ya existe»: el servidor responde 409 con nuevo = true
        return r.fulfill({ status: ya ? 409 : 200, headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(ya ? { ok: false, error: 'El usuario trigalbarra1 ya existe en Nexa. Usa otro nombre corto.' } : { ok: true, existente: false, usuario: b.usuario, clave: 'Tmp' + acc.length + 'xYz9k' }) });
      }
      return r.fulfill({ status: 200, headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, habilitado: false, motivo: 'prueba' }) });
    });
    await ctx.route(/\/config\.js(\?|$)/, r => r.fulfill({ contentType: 'application/javascript', body: `window.PA_CONFIG={url:'${API}',key:'clave-local-de-prueba'};` }));
    const s = { access_token: jwt(email), token_type: 'bearer', expires_in: 3600 * 24 * 365 * 50, expires_at: 4102444800, refresh_token: 'r', user: { id: email, email, aud: 'authenticated', role: 'authenticated' } };
    await ctx.addInitScript(([k, v]) => { localStorage.setItem(k, v); window.__MESA_RESPALDO_MS = 3000 }, ['sb-localhost-auth-token', JSON.stringify(s)]);
    const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
    p.on('request', q => { if (/rpc\/creador_/.test(q.url())) llamadas.push(email + ' ' + q.url().split('rpc/')[1]) });
    return p;
  }
  const shot = async (p, n) => { if (CAP) await p.screenshot({ path: CAP + '/' + n + '.png' }) };
  // 1) Carlos (creador) en el TELÉFONO, llegando desde Apps
  const cel = await persona('plat@t.co', 390, 844, true);
  await cel.goto(WEB + '/restaurante.html', { referer: WEB + '/' });
  await cel.waitForSelector('.nxe .i', { timeout: 15000 });
  const filas = await cel.locator('.nxe button.i').allInnerTexts();
  ok(filas.length === 2 && /Pizzería El Trigal/.test(filas.join('|')) && /Restaurante El Portal/.test(filas.join('|')), 'creador: al llegar desde Apps ve los 2 restaurantes (' + filas.map(x => x.split('\n')[0]).join(', ') + ')');
  ok(/Como creador/.test(filas.join('|')) && /Aún sin usuarios/.test(filas.join('|')), 'creador: marca «Como creador» y «Aún sin usuarios»');
  ok(llamadas.filter(x => /creador_empresas/.test(x)).length === 1, 'creador: UNA sola consulta del listado');
  await shot(cel, '1-cel-elegir-restaurante');
  await cel.locator('.nxe button.i', { hasText: 'Pizzería El Trigal' }).click();
  await cel.waitForSelector('.nxe h2:has-text("Usuarios de inicio")', { timeout: 15000 });
  ok(llamadas.some(x => /plat@t.co creador_entrar/.test(x)), 'creador: tocar El Trigal llama creador_entrar (entra como creador)');
  ok(await cel.locator('.nxe-chip', { hasText: 'Pizzería El Trigal' }).count() === 1, 'creador: arriba aparece el botón «Pizzería El Trigal ▾»');
  ok(/trigalmesero1/.test(await cel.locator('.nxe').innerText()), 'usuarios de inicio: propone trigalmesero1… (empresa sin usuarios)');
  await cel.waitForSelector('.nxe [data-nxe=lib]:has-text("Libre en Nexa")'); ok(true, 'C29: «trigal» aparece «✓ Libre en Nexa»');
  await cel.fill('.nxe [data-nxe=pre]', 'prueba'); await cel.waitForSelector('.nxe [data-nxe=lib]:has-text("lo usa otra empresa")');
  ok(await cel.locator('.nxe [data-nxe=crear]').isDisabled() && /Elige otro nombre corto/.test(await cel.locator('.nxe [data-nxe=crear]').innerText()) && await cel.locator('.nxe [data-nxe=sug]').count() > 0, 'C29: «prueba» lo usa otra empresa: no deja crear y ofrece otras opciones');
  await shot(cel, '2b-cel-prefijo-ocupado');
  await cel.fill('.nxe [data-nxe=pre]', 'trigal'); await cel.waitForSelector('.nxe [data-nxe=lib]:has-text("Libre en Nexa")');
  ok((await cel.locator('.nxe [data-nxe=crear]').innerText()) === 'Crear 7 usuarios', 'usuarios de inicio: 7 por omisión (meseros ×2, cocina, barra, caja, encargado, gerente)');
  await shot(cel, '2-cel-usuarios-de-inicio');
  await cel.click('.nxe [data-nxe=crear]');
  await cel.waitForSelector('.nxe h2:has-text("usuarios creados")', { timeout: 15000 });
  const fin = await cel.locator('.nxe').innerText();
  ok(acc.length === 8 && acc.every(b => b.nuevo === true && b.accion === 'crear' && b.roles[0].modulo === 'restaurante'), 'usuarios de inicio: 8 llamadas a core-accesos (7 + reintento de barra), todas con nuevo = true');
  ok(acc.map(b => b.usuario + ':' + b.roles[0].codigo).join(',') === 'trigalmesero1:mesero,trigalmesero2:mesero,trigalcocina1:cocina,trigalbarra1:bartender,trigalbarra2:bartender,trigalcaja1:cajero,trigalencargado1:encargado,trigalgerente1:administrador', 'v630 usuarios de inicio: si trigalbarra1 ya existe sigue el correlativo (trigalbarra2); nombres y roles correctos');
  ok(/7 usuarios creados/.test(fin) && /trigalbarra2/.test(fin) && !/ya existe/.test(fin), 'v630 usuarios de inicio: crea los 7 (barra como trigalbarra2) sin detenerse');
  await shot(cel, '3-cel-usuarios-creados');
  await cel.click('.nxe [data-nxe=x]');
  await cel.waitForSelector('#main .top', { timeout: 15000 });
  await shot(cel, '4-cel-dentro-del-restaurante');
  // cambio rápido desde el botón de arriba
  const antes = llamadas.length;
  await cel.click('.nxe-chip'); await cel.waitForSelector('.nxe .i');
  ok(llamadas.length === antes, 'cambio rápido: usa el listado guardado (0 consultas nuevas)');
  ok(/Estás aquí/.test(await cel.locator('.nxe button.i', { hasText: 'El Trigal' }).innerText()), 'cambio rápido: marca «Estás aquí»');
  await Promise.all([cel.waitForNavigation(), cel.locator('.nxe button.i', { hasText: 'El Portal' }).click()]);
  await cel.waitForSelector('.nxe-chip', { timeout: 15000 });
  ok(await cel.locator('.nxe-chip', { hasText: 'Restaurante El Portal' }).count() === 1 && await cel.locator('.nxe .i').count() === 0, 'cambio rápido: entra a El Portal sin volver a preguntar');
  await cel.reload(); await cel.waitForSelector('.nxe-chip', { timeout: 15000 });
  ok(await cel.locator('.nxe .i').count() === 0 && await cel.locator('.nxe-chip', { hasText: 'El Portal' }).count() === 1, 'recargar la app no vuelve a preguntar (sigue en El Portal)');
  ok(cel.errs.length === 0, 'creador teléfono: sin errores de JavaScript ' + cel.errs.join(' | '));
  // 2) Carlos en PC
  const pc = await persona('plat@t.co', 1440, 900);
  await pc.goto(WEB + '/restaurante.html', { referer: WEB + '/index.html' });
  await pc.waitForSelector('.nxe .i', { timeout: 15000 });
  ok(/Tu acceso/.test(await pc.locator('.nxe').innerText()), 'creador PC: después de entrar, El Trigal ya dice «Tu acceso»');
  await shot(pc, '5-pc-elegir-restaurante');
  await pc.locator('.nxe button.i', { hasText: 'El Trigal' }).click(); await pc.waitForSelector('#main .top', { timeout: 15000 });
  ok(await pc.locator('.nxe h2:has-text("Usuarios de inicio")').count() === 0, 'creador PC: a una empresa donde ya tiene acceso no vuelve a ofrecer usuarios de inicio');
  await pc.click('.nxe-chip'); await pc.waitForSelector('.nxe .i'); await shot(pc, '6-pc-cambio-rapido');
  ok(pc.errs.length === 0, 'creador PC: sin errores de JavaScript ' + pc.errs.join(' | '));
  // 3) una persona normal (dueño) entra directo como siempre
  const n0 = llamadas.length;
  const du = await persona('dueno@t.co', 390, 844, true);
  await du.goto(WEB + '/restaurante.html', { referer: WEB + '/' }); await du.waitForSelector('#main .top, .gate', { timeout: 15000 });
  ok(await du.locator('.nxe, .nxe-chip').count() === 0 && llamadas.length === n0, 'dueño (no creador): entra directo, sin selector, sin botón y sin consultas nuevas');
  ok(du.errs.length === 0, 'dueño: sin errores de JavaScript');
  await br.close();
  console.log(fallos ? 'CON FALLOS' : 'TODO OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('FALLO ' + e.message); process.exit(1) });
