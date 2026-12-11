/* NEXA v616 · interfaz «＋ Nuevo restaurante», «Unir» / editar grupo y cambio de restaurante del dueño (nexa/restaurante.html + apple/nx-empresas.js)
   contra el servidor LOCAL (mini PostgREST + PostgreSQL con CORE, C23, C24 y R00 reales). core-accesos se SIMULA (su lógica tiene su propia prueba). Nunca toca producción.
   Uso: QQ="psql …" node grupos.cjs WEB API [carpeta_capturas] */
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const [WEB, API, CAP] = process.argv.slice(2);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = email => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: email, email, role: 'authenticated', exp: 4102444800, aud: 'authenticated' }) + '.x';
const sql = q => execSync(process.env.QQ, { input: q, encoding: 'utf8' }).trim();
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
        acc.push(b); const ya = b.usuario === 'dueno@t.co';   // el dueño ya tiene cuenta: el servidor suma el acceso (existente = true, sin clave)
        return r.fulfill({ status: 200, headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(ya ? { ok: true, existente: true, usuario: b.usuario } : { ok: true, existente: false, usuario: b.usuario, clave: 'Tmp' + acc.length + 'xYz9k' }) });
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
  // 1) Carlos en el TELÉFONO: «＋ Nuevo restaurante»
  const cel = await persona('plat@t.co', 390, 844, true);
  await cel.goto(WEB + '/restaurante.html', { referer: WEB + '/' });
  await cel.waitForSelector('.nxe .i', { timeout: 15000 });
  ok(await cel.locator('.nxe [data-nxe=nuevo]').innerText().then(t => /Nuevo restaurante/.test(t)) && await cel.locator('.nxe [data-nxe=unir]').count() === 1, 'creador: arriba del listado están «＋ Nuevo restaurante» y «Unir…»');
  await shot(cel, '1-cel-listado-con-nuevo');
  await cel.click('.nxe [data-nxe=nuevo]'); await cel.waitForSelector('.nxe h2:has-text("Nuevo restaurante")');
  ok(await cel.locator('.nxe [data-nxe=crear]').isDisabled(), 'nuevo: «Crear y entrar» espera el nombre');
  await cel.fill('.nxe [data-nxe=n]', 'Trattoria Fratelli'); await cel.fill('.nxe [data-nxe=nit]', '1000001-1');
  await cel.click('.nxe [data-nxe=crear]'); await cel.waitForSelector('.nxe .err:not([hidden])', { timeout: 15000 });
  const e1 = await cel.locator('.nxe .err').innerText();
  ok(/ya es de Restaurante El Portal/.test(e1) && /sin NIT/.test(e1), 'nuevo: NIT repetido → dice de quién es y sugiere crearla sin NIT (' + e1.slice(0, 70) + '…)');
  await cel.fill('.nxe [data-nxe=nit]', '');
  await cel.click('.nxe [data-gs="+"]'); await cel.fill('.nxe [data-nxe=gn]', 'Grupo Portal'); await cel.fill('.nxe [data-nxe=du]', 'dueno@t.co');
  ok(await cel.locator('.nxe [data-nxe=ui]').isChecked(), 'nuevo: «Crear usuarios de inicio al terminar» viene encendido');
  await shot(cel, '2-cel-nuevo-restaurante');
  const n0 = acc.length;
  await cel.click('.nxe [data-nxe=crear]'); await cel.waitForSelector('.nxe [data-nxe=ok]', { timeout: 15000 });
  const d = acc.slice(n0);
  ok(llamadas.some(x => /creador_empresa_nueva/.test(x)), 'nuevo: llama api.creador_empresa_nueva');
  ok(d.length === 1 && d[0].usuario === 'dueno@t.co' && !d[0].nuevo && JSON.stringify(d[0].roles) === '[{"modulo":"core","codigo":"propietario"},{"modulo":"restaurante","codigo":"administrador"}]', 'nuevo: da al dueño Propietario + Administrador en la empresa nueva (core-accesos)');
  ok(/ya tenía usuario/.test(await cel.locator('.nxe').innerText()), 'nuevo: avisa que el dueño ya tenía usuario y entra con el mismo');
  await shot(cel, '3-cel-creado-duenio');
  await cel.click('.nxe [data-nxe=ok]'); await cel.waitForSelector('.nxe h2:has-text("Usuarios de inicio")', { timeout: 15000 });
  ok(await cel.locator('.nxe-chip', { hasText: 'Trattoria Fratelli' }).count() === 1, 'nuevo: entra a Trattoria Fratelli (botón arriba con su nombre)');
  ok(/trattoria\.mesero1/.test(await cel.locator('.nxe').innerText()), 'nuevo: ofrece los usuarios de inicio (trattoria.mesero1…)');
  await cel.click('.nxe [data-nxe=x]'); await cel.waitForSelector('#main .top', { timeout: 15000 });
  // 2) Editar el grupo: sumar El Portal
  await cel.click('.nxe-chip'); await cel.waitForSelector('.nxe .i');
  const t1 = await cel.locator('.nxe').innerText();
  ok(/GRUPO PORTAL · 1/i.test(t1) && /SIN GRUPO · 2/i.test(t1), 'listado por grupos: «Grupo Portal · 1» y «Sin grupo · 2»');
  await cel.click('.nxe [data-nxe=gr]'); await cel.waitForSelector('.nxe h2:has-text("Grupo Portal")');
  await cel.locator('.nxe label.i', { hasText: 'Restaurante El Portal' }).click();
  ok((await cel.locator('.nxe [data-nxe=ok]').innerText()) === 'Guardar grupo · 2', 'editar grupo: marcar El Portal → «Guardar grupo · 2»');
  await shot(cel, '4-cel-editar-grupo');
  await cel.click('.nxe [data-nxe=ok]'); await cel.waitForSelector('.nxe [data-nxe=nuevo]', { timeout: 15000 });
  const t2 = await cel.locator('.nxe').innerText();
  ok(/GRUPO PORTAL · 2/i.test(t2) && /SIN GRUPO · 1/i.test(t2), 'editar grupo: vuelve al listado con «Grupo Portal · 2»');
  ok(llamadas.filter(x => /creador_grupo_guardar/.test(x)).length === 1 && llamadas.filter(x => /creador_empresas/.test(x)).length === 2, 'editar grupo: 1 guardado + 1 sola recarga del listado');
  await shot(cel, '5-cel-listado-por-grupos');
  // 3) Unir nuevo: pide al menos 2
  await cel.click('.nxe [data-nxe=unir]'); await cel.waitForSelector('.nxe h2:has-text("Unir restaurantes")');
  await cel.fill('.nxe [data-nxe=gn]', 'Grupo Sur'); await cel.locator('.nxe label.i', { hasText: 'El Trigal' }).click();
  ok(await cel.locator('.nxe [data-nxe=ok]').isDisabled() && (await cel.locator('.nxe [data-nxe=ok]').innerText()) === 'Elige al menos 2', 'unir: con 1 marcado pide «Elige al menos 2»');
  await cel.click('.nxe [data-nxe=volver]'); await cel.waitForSelector('.nxe [data-nxe=nuevo]');
  ok(cel.errs.length === 0, 'creador teléfono: sin errores de JavaScript ' + cel.errs.join(' | '));
  // 4) PC: formulario «Nuevo»
  const pc = await persona('plat@t.co', 1440, 900);
  await pc.goto(WEB + '/restaurante.html', { referer: WEB + '/' }); await pc.waitForSelector('.nxe .i', { timeout: 15000 });
  await shot(pc, '6-pc-listado-por-grupos');
  await pc.click('.nxe [data-nxe=nuevo]'); await pc.waitForSelector('.nxe h2:has-text("Nuevo restaurante")');
  ok(await pc.locator('.nxe [data-gs]', { hasText: 'Grupo Portal' }).count() === 1, 'PC nuevo: ofrece el grupo existente «Grupo Portal»');
  await shot(pc, '7-pc-nuevo');
  ok(pc.errs.length === 0, 'creador PC: sin errores de JavaScript ' + pc.errs.join(' | '));
  // 5) El dueño con 2 restaurantes (acceso dado en la base, como lo haría core-accesos): cambia entre los suyos sin consultas nuevas
  sql(`insert into core.membresias (empresa_id, user_id) select id, '00000000-0000-0000-0000-0000000000b1' from core.empresas where nombre_comercial = 'Trattoria Fratelli' on conflict do nothing;
       insert into core.membresia_roles (empresa_id, user_id, rol_id) select e.id, '00000000-0000-0000-0000-0000000000b1', r.id from core.empresas e, core.roles r where e.nombre_comercial = 'Trattoria Fratelli' and r.modulo = 'restaurante' and r.codigo = 'administrador' and r.empresa_id is null on conflict do nothing`);
  const n1 = llamadas.length;
  const du = await persona('dueno@t.co', 390, 844, true);
  await du.goto(WEB + '/restaurante.html', { referer: WEB + '/' }); await du.waitForSelector('.nxe-chip', { timeout: 15000 });
  const c0 = await du.locator('.nxe-chip').innerText();
  await du.click('.nxe-chip'); await du.waitForSelector('.nxe .i');
  const tl = await du.locator('.nxe').innerText();
  ok(/Tus restaurantes/.test(tl) && /Trattoria Fratelli/.test(tl) && /Restaurante El Portal/.test(tl) && !/El Trigal/.test(tl) && !/Nuevo restaurante/.test(tl), 'dueño: «Tus restaurantes» muestra solo sus 2 (ni El Trigal ni crear/unir)');
  await shot(du, '8-cel-duenio-sus-restaurantes');
  const otro = /Trattoria/.test(c0) ? 'Restaurante El Portal' : 'Trattoria Fratelli';
  await Promise.all([du.waitForNavigation(), du.locator('.nxe button.i', { hasText: otro }).click()]);
  await du.waitForSelector('.nxe-chip', { timeout: 15000 });
  ok(await du.locator('.nxe-chip', { hasText: otro }).count() === 1, 'dueño: cambia a ' + otro + ' con el mismo usuario');
  ok(llamadas.length === n1, 'dueño: 0 consultas de creador (todo sale de mi_contexto)');
  ok(du.errs.length === 0, 'dueño: sin errores de JavaScript ' + du.errs.join(' | '));
  await br.close();
  console.log(fallos ? 'CON FALLOS' : 'TODO OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('FALLO ' + e.message); process.exit(1) });
