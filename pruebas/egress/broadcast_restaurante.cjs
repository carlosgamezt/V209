/* C4a · NEXA Restaurantes con avisos en vivo por Broadcast: cuatro pestañas reales (mesero, cocina, barra, caja) contra el servidor LOCAL.
   Los avisos los escriben los disparadores reales en realtime.messages (simulada); esta prueba los lee y los entrega a cada pestaña
   en los canales a los que se unió (la regla de cada canal se prueba aparte, persona por persona, en test_consumo_c4.sh).
   El respaldo por sondeo se apaga: si algo llega, llegó por Broadcast. */
const { chromium } = require('playwright'); const { execFileSync } = require('child_process');
const [WEB, API] = process.argv.slice(2); const PG = process.env.PGBIN + '/psql', PORT = process.env.PGPORT, EMP = process.env.EMP;
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = email => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: email, email, role: 'authenticated', exp: 4102444800, aud: 'authenticated' }) + '.x';
let fallos = 0; const ok = (c, m) => { console.log((c ? 'OK    ' : 'FALLO ') + m); if (!c) fallos++ };
const sql = q => execFileSync(PG, ['-h', '/tmp', '-p', PORT, '-U', 'postgres', '-d', 'r', '-At', '-c', q]).toString().trim();
const FAKE_RT = () => { window.__MESA_RESPALDO_MS = 1e9; window.__MESA_PRUEBA = true; window.__temas = []; window.__subs = {};
  let real; Object.defineProperty(window, 'supabase', { configurable: true, get: () => real, set: v => { const cc = v.createClient; real = Object.assign({}, v, { createClient: (...a) => { const c = cc(...a); const ch0 = c.channel.bind(c), rm0 = c.removeChannel.bind(c);
    c.channel = (name, opts) => { if (!(opts && opts.config && opts.config.private)) return ch0(name, opts); const h = { name, cbs: [], on(k, f, cb) { if (k === 'broadcast' && f && f.event === 'cambio') this.cbs.push(cb); return this }, subscribe(st) { window.__temas.push(name); window.__subs[name] = this; setTimeout(() => st && st('SUBSCRIBED'), 0); return this } }; return h };
    c.removeChannel = ch => { if (ch && ch.cbs) { delete window.__subs[ch.name]; window.__temas = window.__temas.filter(t => t !== ch.name); return Promise.resolve('ok') } return rm0(ch) };
    return c } }) } });
  window.__entregar = (t, p) => { const s = window.__subs[t]; if (s) s.cbs.forEach(cb => cb({ event: 'cambio', payload: p })); return !!s } };
(async () => {
  const br = await chromium.launch(); const pags = [];
  async function persona(email) {
    const ctx = await br.newContext({ viewport: { width: 1280, height: 860 } }); ctx.setDefaultTimeout(12000);
    await ctx.route(/supabase\.co|nexa-fel\.pages\.dev/, r => r.abort());
    await ctx.route(/\/functions\/v1\//, r => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'content-type': 'application/json' }, body: '{"ok":true,"habilitado":false}' }));
    await ctx.route(/\/config\.js(\?|$)/, r => r.fulfill({ contentType: 'application/javascript', body: `window.PA_CONFIG={url:'${API}',key:'clave-local-de-prueba'};` }));
    const s = { access_token: jwt(email), token_type: 'bearer', expires_in: 3600 * 24 * 365 * 50, expires_at: 4102444800, refresh_token: 'r', user: { id: email, email, aud: 'authenticated', role: 'authenticated' } };
    await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-localhost-auth-token', JSON.stringify(s)]); await ctx.addInitScript(FAKE_RT);
    const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.quien = email;
    await p.goto(WEB + '/restaurante.html'); await p.waitForSelector('#main .top, .gate', { timeout: 15000 });
    if (await p.locator('.gate').count()) console.log('PANTALLA DE ACCESO para', email, ':', (await p.locator('.gate').innerText()).replace(/\n+/g, ' / '));
    pags.push(p); return p }
  const mesero = await persona('mesero@t.co'), cocina = await persona('cocina@t.co'), caja = await persona('caja@t.co');
  // el nombre lo pide la primera vez al mesero (v630): se omite con su nombre ya puesto
  for (const p of [mesero, cocina, caja]) await p.waitForFunction(() => window.__MESA_PRUEBA && window.__MESA_PRUEBA.RT && window.__MESA_PRUEBA.RT.ok, null, { timeout: 8000 }).catch(() => { });
  const temas = async p => (await p.evaluate(() => window.__temas.slice())).map(t => t.split(':')[2]).sort().join(',');
  ok(await temas(mesero) === 'carta,comandas,mesas,sala', 'mesero: canales carta, mesas, sala y comandas (' + await temas(mesero) + ')');
  ok(await temas(cocina) === 'carta,cocina', 'cocina: solo carta y cocina (' + await temas(cocina) + ')');
  ok(await temas(caja) === 'carta,comandas,mesas,sala', 'caja: carta, mesas, sala y comandas (' + await temas(caja) + ')');
  ok((await Promise.all([mesero, cocina, caja].map(p => p.evaluate(() => window.__MESA_PRUEBA.RT.ok)))).every(Boolean), 'las tres pestañas quedan «en vivo» (sin respaldo por sondeo)');
  // repartidor: lee lo que escribieron los disparadores y lo entrega a quien se unió a ese canal
  let ult = +sql('select coalesce(max(id),0) from realtime.messages'), entregados = 0, vivo = true;
  const repartir = async () => { while (vivo) { const rows = JSON.parse(sql(`select coalesce(json_agg(json_build_object('id',id,'topic',topic,'payload',payload) order by id),'[]') from realtime.messages where id > ${ult}`));
    for (const m of rows) { ult = Math.max(ult, m.id); for (const p of pags) if (await p.evaluate(([t, pl]) => window.__entregar(t, pl), [m.topic, m.payload])) entregados++ }
    await new Promise(r => setTimeout(r, 250)) } }; const rep = repartir();
  // mesero: abre la mesa, pide pollo (cocina) y horchata (barra) y envía
  const cid = await mesero.evaluate(async () => { const {A,D} = window.__MESA_PRUEBA; const m = D.mesas.find(x => x.codigo === 'B1'); const id = await A.abrirCuenta(m.id, 2); const pc = D.productos.find(x => x.nombre === 'Pollo asado'), pb = D.productos.find(x => x.nombre === 'Horchata');
    await A.agregar(id, pc.id, 1, [], '', 1); await A.agregar(id, pb.id, 2, [], '', 1); await A.enviar(id); return id });
  const espera = (p, f, a) => p.waitForFunction(f, a, { timeout: 6000 }).then(() => true).catch(() => false);
  ok(await espera(cocina, () => window.__MESA_PRUEBA.D.comandas.some(k => k.estacion === 'cocina') && window.__MESA_PRUEBA.D.lineas.some(l => l.estacion === 'cocina' && l.estado === 'enviado')), 'cocina recibe su comanda y el plato en vivo');
  ok(await cocina.evaluate(() => !window.__MESA_PRUEBA.D.comandas.some(k => k.estacion === 'barra') && !window.__MESA_PRUEBA.D.lineas.some(l => l.estacion === 'barra')), 'cocina NO recibe la comanda de barra');
  ok(await espera(caja, c => window.__MESA_PRUEBA.D.cuentas.some(x => x.id === c) && window.__MESA_PRUEBA.D.lineas.filter(l => l.cuenta_id === c).length === 2, cid), 'caja ve la cuenta nueva y sus dos líneas en vivo');
  ok(await espera(caja, () => (window.__MESA_PRUEBA.D.mesas.find(x => x.codigo === 'B1') || {}).estado === 'ocupada'), 'caja ve la mesa ocupada en vivo');
  // cocina despacha: el mesero lo ve listo
  await cocina.evaluate(async () => { const {A,D} = window.__MESA_PRUEBA; const k = D.comandas.find(x => x.estacion === 'cocina'); await A.comandaEstado(k.id, 'lista') });
  ok(await espera(mesero, c => window.__MESA_PRUEBA.D.lineas.some(l => l.cuenta_id === c && l.estacion === 'cocina' && l.estado === 'listo'), cid), 'el mesero ve el plato «listo» en cuanto cocina lo despacha');
  // agotado en cocina: todos lo ven en la carta
  await cocina.evaluate(async () => { const {A,D} = window.__MESA_PRUEBA; const p = D.productos.find(x => x.nombre === 'Pollo asado'); await A.agotado(p.id, true) });
  ok(await espera(mesero, () => (window.__MESA_PRUEBA.D.productos.find(x => x.nombre === 'Pollo asado') || {}).agotado === true), 'el mesero ve el plato agotado en vivo');
  // un plato sin enviar que se quita: la caja deja de verlo
  const lid = await mesero.evaluate(async c => { const {A,D} = window.__MESA_PRUEBA; const pb = D.productos.find(x => x.nombre === 'Horchata'); await A.agregar(c, pb.id, 1, [], '', 1); return D.lineas.filter(l => l.cuenta_id === c && l.estado === 'nuevo').pop().id }, cid);
  ok(await espera(caja, l => window.__MESA_PRUEBA.D.lineas.some(x => x.id === l), lid), 'caja ve el plato nuevo sin enviar');
  await mesero.evaluate(async l => window.__MESA_PRUEBA.A.quitar(l), lid);
  ok(await espera(caja, l => !window.__MESA_PRUEBA.D.lineas.some(x => x.id === l), lid), 'al quitarlo, la caja deja de verlo (aviso de borrado con solo el id)');
  vivo = false; await rep;
  ok(entregados > 0, `avisos entregados por Broadcast: ${entregados}`);
  for (const p of pags) ok(!p.errs.length, 'sin errores en la página de ' + p.quien + (p.errs.length ? ': ' + p.errs.join(' | ') : ''));
  await br.close(); process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
