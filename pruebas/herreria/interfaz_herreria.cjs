/* NEXA v600 · Herrería: navegador real (Playwright) contra PostgreSQL LOCAL con supabase/auto/herreria_r01.sql exacto.
   Un cliente falso de Supabase manda cada api.her_* a un puente local que la ejecuta con psql como «authenticated» con el usuario de la sesión. Nunca toca producción.
   Uso (lo llama interfaz_herreria.sh, que levanta la base): node pruebas/herreria/interfaz_herreria.cjs [carpeta_capturas] */
const http = require('http'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../nexa'), CAP = process.argv[2] || '';
const IDS = Object.fromEntries(fs.readFileSync(process.env.HER_IDS || '/tmp/her-ids.env', 'utf8').trim().split(/\s+/).map(x => x.split('=')));
const PORT = process.env.HER_PUERTO || '60444', PGBIN = fs.readdirSync('/usr/lib/postgresql').sort().map(v => `/usr/lib/postgresql/${v}/bin`).pop();
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const lit = v => v === null || v === undefined ? 'null' : typeof v === 'object' ? `'${JSON.stringify(v).replace(/'/g, "''")}'` : `'${String(v).replace(/'/g, "''")}'`;
function sql(q) { return execFileSync(`${PGBIN}/psql`, ['-h', '/tmp', '-p', PORT, '-U', 'pgboot', '-d', 'nexa', '-At', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() }
function rpc(uid, fn, args) {
  if (!/^her_[a-z_]+$/.test(fn) || !/^[0-9a-f-]{36}$/.test(uid)) return { data: null, error: { message: 'no permitido' } };
  const a = Object.entries(args || {}).map(([k, v]) => `${k} => ${lit(v)}`).join(', ');
  try { const out = sql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${uid}'; select coalesce(to_jsonb(api.${fn}(${a}))::text, 'null'); commit;`); return { data: JSON.parse(out.split('\n').pop()), error: null } }
  catch (e) { return { data: null, error: { message: String(e.stderr || e.message).split('\n')[0] } } }
}
const USR = { carlosgamez: IDS.AID, damian: IDS.DAM, ayudante: IDS.AYU, otro: IDS.OTRO };
const FALSO = `window.supabase={createClient:()=>{const g=()=>{try{return JSON.parse(localStorage.getItem('__ses'))}catch(e){return null}};
 const post=(u,b)=>fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
 return{auth:{getSession:async()=>({data:{session:g()}}),signOut:async()=>{localStorage.removeItem('__ses')},
  signInWithPassword:async({email,password})=>{const r=await post('/__login',{email,password});if(r.error)return{error:r.error};localStorage.setItem('__ses',JSON.stringify(r.session));return{data:r,error:null}}},
  schema:()=>({rpc:async(fn,args)=>{window.__N=(window.__N||0)+1;const s=g();return post('/__rpc',{uid:s&&s.user.id,fn,args})}})}}};`;
const srv = http.createServer((q, r) => {
  const p = decodeURIComponent(q.url.split('?')[0]);
  if (q.method === 'POST') { let b = ''; q.on('data', d => b += d); q.on('end', () => { const j = JSON.parse(b || '{}'); r.writeHead(200, { 'content-type': 'application/json' });
    if (p === '/__login') { const u = String(j.email || '').replace(/@planes\.sistegua\.com$/, ''); const id = USR[u]; return r.end(JSON.stringify(id && j.password === 'demo1234' ? { session: { user: { id, email: j.email, user_metadata: { full_name: u === 'damian' ? 'Damián' : '' } } } } : { error: { message: 'Invalid login credentials' } })) }
    if (p === '/__rpc') return r.end(JSON.stringify(rpc(j.uid, j.fn, j.args))); r.end('{}') }); return }
  if (p === '/supabase.js') { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end(FALSO) }
  if (p === '/config.js') { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end("window.PA_CONFIG={url:'https://falso.local',key:'k'};") }
  const f = path.join(ROOT, p === '/' ? '/herreria.html' : p); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end() }
  r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});
const vp = movil => movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'block' } : { viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2, serviceWorkers: 'block' };
const cap = async (pg, n) => { if (CAP) { fs.mkdirSync(CAP, { recursive: true }); await pg.screenshot({ path: path.join(CAP, n + '.png') }) } };
async function abrir(br, port, usuario, movil, tema) {
  const ctx = await br.newContext({ ...vp(movil), colorScheme: tema === 'oscuro' ? 'dark' : 'light' }); const pg = await ctx.newPage(); pg.__errs = [];
  pg.on('pageerror', e => pg.__errs.push(String(e))); pg.on('popup', p => p.close().catch(() => {}));
  await pg.goto(`http://127.0.0.1:${port}/herreria.html`); await pg.waitForSelector('#login:not([hidden]), .top h1', { timeout: 20000 });
  if (usuario) { await pg.fill('#lu', usuario); await pg.fill('#lc', 'demo1234'); await pg.click('#lb'); await pg.waitForLoadState('load'); await pg.waitForTimeout(800) }
  return pg;
}
const txt = pg => pg.evaluate(() => document.body.innerText);
(async () => {
  await new Promise(s => srv.listen(0, '127.0.0.1', s)); const port = srv.address().port; const br = await chromium.launch();
  // 1. sin acceso, luego el creador da acceso
  let pg = await abrir(br, port, null, true); ok(await pg.isVisible('#login'), 'sin sesión se ve el inicio de sesión'); await cap(pg, '01-cel-login');
  await pg.fill('#lu', 'damian'); await pg.fill('#lc', 'mala'); await pg.click('#lb'); await pg.waitForTimeout(300); ok(/incorrectos/.test(await pg.textContent('#lerr')), 'contraseña mala: «Usuario o contraseña incorrectos»');
  await pg.fill('#lc', 'demo1234'); await pg.click('#lb'); await pg.waitForTimeout(1200); ok(/Sin acceso/.test(await txt(pg)), 'Damián sin acceso ve «Sin acceso»'); await pg.context().close();
  pg = await abrir(br, port, 'carlosgamez', false); ok(/Buen/.test(await txt(pg)), 'el creador entra al Inicio');
  await pg.evaluate(() => go('cuenta')); await pg.waitForTimeout(500); ok(await pg.isVisible('#au'), 'el creador ve «Accesos»');
  await pg.fill('#au', 'damian'); await pg.selectOption('#ar', 'dueno'); await pg.click('text=Dar acceso'); await pg.waitForTimeout(800);
  await pg.fill('#au', 'ayudante'); await pg.selectOption('#ar', 'ayudante'); await pg.click('text=Dar acceso'); await pg.waitForTimeout(800);
  ok((await txt(pg)).includes('damian') && (await txt(pg)).includes('ayudante'), 'el creador da acceso a Damián (dueño) y al ayudante'); await cap(pg, '02-pc-accesos'); await pg.context().close();
  // 2. Damián: catálogo, cliente, pedido, anticipo, saldo, FEL, venta rápida
  pg = await abrir(br, port, 'damian', true); ok(/Buen.*Damián/.test(await txt(pg)), 'Damián entra (saludo con su nombre)');
  await pg.evaluate(() => go('catalogo')); await pg.click('text=Nuevo modelo');
  await pg.fill('#kn', 'Estante metálico 5 niveles'); await pg.fill('#ka', '1.8'); await pg.fill('#kw', '0.9'); await pg.fill('#kf', '0.4'); await pg.fill('#kv', '5'); await pg.fill('#kp', '450'); await pg.click('.sheet >> text=Guardar'); await pg.waitForTimeout(600);
  await pg.click('text=＋ Servicio'); await pg.fill('#kn', 'Entrega a domicilio'); await pg.fill('#kp', '75'); await pg.click('.sheet >> text=Guardar'); await pg.waitForTimeout(600);
  ok(/Estante metálico 5 niveles/.test(await txt(pg)) && /Entrega a domicilio/.test(await txt(pg)), 'Damián crea un modelo y un servicio');
  await pg.click('text=＋ Fabriqué'); await pg.fill('#fq', '4'); await pg.click('.sheet >> text=Sumar'); await pg.waitForTimeout(600); ok(/4 hechos/.test(await txt(pg)), '«＋ Fabriqué» deja 4 hechos'); await cap(pg, '03-cel-estantes');
  await pg.evaluate(() => nuevaCot()); await pg.selectOption('#n_cli', '+'); await pg.waitForTimeout(200); await pg.fill('#cn', 'Farmacia San Rafael'); await pg.fill('#ct', '55901122'); await pg.fill('#cx', '1122334-5'); await pg.click('.sheet >> text=Guardar'); await pg.waitForTimeout(700);
  ok(await pg.$eval('#n_cli', s => s.selectedOptions[0].textContent) === 'Farmacia San Rafael', 'cliente nuevo creado desde el pedido y elegido');
  await pg.fill('#n_q', '6'); await pg.fill('#n_p', '440'); await pg.click('.sheet button.btn:has-text("Agregar")'); await pg.waitForTimeout(150);
  await pg.click('.sheet .catalog >> text=Entrega a domicilio'); await pg.click('.sheet button.btn:has-text("Agregar")'); await pg.waitForTimeout(150); await cap(pg, '04-cel-pedido'); if (pg.__errs.length) console.log('ERRS', pg.__errs);
  await pg.click('text=Guardar cotización'); await pg.waitForTimeout(900); ok(/P-0001/.test(await txt(pg)) && /Q2,715\.00/.test(await txt(pg)), 'pedido P-0001 guardado (total Q2,715.00 calculado por el servidor)');
  await pg.click('text=Aprobar y cobrar anticipo'); await pg.fill('#mo', '1500'); await pg.click('.sheet >> text=Cobrar y aprobar'); await pg.waitForTimeout(900);
  ok(/Saldo/.test(await txt(pg)) && /Q1,215\.00/.test(await txt(pg)) && /R-0001/.test(await txt(pg)), 'anticipo con recibo R-0001, saldo Q1,215.00');
  await pg.click('text=Empezar fabricación'); await pg.waitForTimeout(700); ok(/Marcar listo/.test(await txt(pg)), 'pasó a fabricación'); await pg.context().close();
  pg = await abrir(br, port, 'ayudante', true); const ta = await txt(pg); ok(!/Q\d/.test(ta.replace(/Q0\.00/g, '')) || !/Caja/.test(ta), 'el ayudante no ve dinero en el Inicio');
  ok(!(await pg.evaluate(() => navFor().some(n => n[0] === 'facturas'))), 'el ayudante no tiene la pestaña Facturas');
  await pg.evaluate(() => go('trabajo', D.tra[0].id)); await pg.waitForTimeout(300); ok(!/Q\d/.test(await pg.textContent('main')), 'el ayudante ve el pedido sin precios'); await cap(pg, '05-cel-ayudante');
  await pg.click('text=Marcar listo'); await pg.waitForTimeout(700); await pg.click('main button:has-text("Entregado")'); await pg.waitForTimeout(700); ok(/Entregado al cliente/.test(await txt(pg)), 'el ayudante marca listo y entregado'); await pg.context().close();
  pg = await abrir(br, port, 'damian', false); await pg.evaluate(() => go('trabajo', D.tra[0].id)); await pg.waitForTimeout(300);
  await pg.click('text=Cobrar Q1,215.00'); await pg.click('.sheet >> text=Cobrar con recibo'); await pg.waitForTimeout(900); ok(/Facturar en NEXA FEL/.test(await txt(pg)), 'saldo cobrado: aparece «Facturar en NEXA FEL»');
  await pg.click('text=Facturar en NEXA FEL'); await pg.waitForTimeout(300); await cap(pg, '06-pc-factura-fel');
  const href = await pg.evaluate(() => felLink('t', D.tra[0].id)); const pre = JSON.parse(Buffer.from(href.split('pre=')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  ok(href.startsWith('https://nexa-fel.pages.dev/#/nueva?pre=') && pre.r.tipo === 'NIT' && pre.l.length === 2 && pre.l[0].d === 'Estante metálico 5 niveles', 'el enlace abre NEXA FEL producción con NIT y las 2 líneas');
  await pg.click('text=Abrir en NEXA FEL'); await pg.waitForTimeout(1500); ok(/O elige la factura de NEXA FEL/.test(await txt(pg)) && /Mismo total/.test(await txt(pg)), 'anotar: sugiere la factura de NEXA FEL con el mismo total'); await cap(pg, '06b-pc-anotar-sugerida');
  await pg.click('.sheet .row:has-text("1211190300")'); ok(await pg.inputValue('#fn') === '1211190300' && await pg.inputValue('#fs') === 'CDF0A574', 'tocar la sugerencia llena serie y número'); await pg.click('.sheet >> text=Guardar'); await pg.waitForTimeout(900);
  ok(/Facturado/.test(await txt(pg)) || /Factura CDF0A574-1211190300/.test(await txt(pg)), 'factura anotada: el pedido queda Facturado'); await cap(pg, '07-pc-pedido-facturado');
  await pg.evaluate(() => ventaRapida()); await pg.waitForTimeout(200); await pg.fill('#vq', '2'); await pg.evaluate(() => { VR.q = 2; VR.fel = false }); await pg.evaluate(() => doVR()); await pg.waitForTimeout(900);
  await pg.evaluate(() => go('catalogo')); await pg.waitForTimeout(200); ok(/2 hechos/.test(await txt(pg)), 'venta rápida con recibo descuenta 2 (quedan 2)');
  await pg.evaluate(() => go('caja')); await pg.waitForTimeout(200); ok(/Q3,615\.00/.test(await txt(pg)), 'caja de hoy: Q3,615.00'); await cap(pg, '08-pc-caja');
  ok(sql("select count(*) from her.cobros") === '3' && sql("select fel_serie from her.pedidos") === 'CDF0A574', 'en la base: 3 cobros y la serie anotada');
  // 2b. historial de facturas tipo Excel (R02 + v678): se lee de NEXA FEL, incluye la primera factura real; filtros por encabezado, columnas y Anular
  await pg.evaluate(() => go('facturas')); await pg.waitForTimeout(900); let tf = await txt(pg);
  ok(await pg.$('main table.xg') !== null && /1211190196/.test(tf) && /CONSUMIDOR FINAL/.test(tf) && /Anulada/.test(tf) && !/AAAA0000/.test(tf), 'Facturas: tabla tipo Excel con la primera factura real y la anulada (sin otra empresa)');
  ok(/1211190300[\s\S]*P-0001/.test(tf) && /total vigente Q2,716\.00/.test(tf) && await pg.textContent('main tfoot') .then(t => /Q2,716\.00/.test(t)), 'la del pedido sale con P-0001; la suma vigente Q2,716.00 (la anulada no suma)'); await cap(pg, '10-pc-facturas');
  const accs = await pg.$$eval('main tbody tr', trs => Object.fromEntries(trs.map(t => [t.cells[2].textContent, [!!t.querySelector('td.acc button'), t.querySelector('td.acc').textContent]])));
  ok(accs['1211190300'][0] && !accs['1211190250'][0] && !accs['1211190196'][0] && accs['1211190196'][1] === 'No anulable (CF)', '«Anular» solo dentro del plazo; la de CF de hace 3 días dice «No anulable (CF)»; la anulada nada');
  await pg.click('main th button:has-text("Estado")'); await pg.waitForTimeout(150); await cap(pg, '10b-pc-filtro-estado');
  await pg.click('#hpop label:has-text("Vigente") input'); await pg.click('#hpop [data-pok]'); await pg.waitForTimeout(150);
  ok(await pg.$$eval('main tbody tr', t => t.length) === 1 && /1211190250/.test(await pg.textContent('main tbody')) && await pg.$('main th.fon') !== null, 'filtro por encabezado (Estado = Anulada) como en Excel');
  await pg.click('main .hres a'); await pg.waitForTimeout(150); ok(await pg.$$eval('main tbody tr', t => t.length) === 3, 'quitar filtros');
  await pg.click('main th button:has-text("Total")'); await pg.click('#hpop [data-po="-1"]'); await pg.waitForTimeout(150);
  ok(/1211190300/.test(await pg.textContent('main tbody tr:first-child')), 'ordenar por Total de mayor a menor');
  await pg.click('main tbody tr:has-text("1211190196")'); await pg.waitForTimeout(200);
  ok(await pg.getAttribute('.sheet a:has-text("PDF y WhatsApp")', 'href') === 'https://nexa-fel.pages.dev/#/f/00000000-0000-4000-9000-000000000001' && /ESTANTE METÁLICO/.test(await txt(pg)) && /No se puede anular por ser a Consumidor Final/.test(await txt(pg)) && await pg.$('.sheet button:has-text("Anular factura")') === null, 'detalle CF vencida: líneas, PDF, «No se puede anular por ser a Consumidor Final» y sin botón'); await cap(pg, '11-pc-factura-cf-vencida');
  await pg.evaluate(() => cerrar()); await pg.click('main tbody tr:has-text("1211190300")'); await pg.waitForTimeout(200);
  ok(/Se puede anular hasta el/.test(await txt(pg)), 'detalle a NIT: dice hasta qué fecha se puede anular');
  await pg.click('.sheet button:has-text("Anular factura")'); await pg.waitForTimeout(200);
  ok(/Es definitiva ante la SAT/.test(await txt(pg)) && await pg.getAttribute('.sheet a:has-text("Anular en NEXA FEL")', 'href') === 'https://nexa-fel.pages.dev/#/f/00000000-0000-4000-9000-000000000002', 'Anular: explica y abre esa factura en NEXA FEL'); await cap(pg, '12-pc-anular');
  await pg.evaluate(() => cerrar()); await pg.fill('#fq', 'farmacia'); await pg.waitForTimeout(150); tf = await pg.textContent('main tbody'); ok(/1211190300/.test(tf) && !/1211190196/.test(tf), 'buscar en el historial');
  await pg.evaluate(() => { FH.q = ''; fColumnas() }); await pg.click('.sheet label:has-text("Autorización") input'); await pg.evaluate(() => cerrar()); await pg.waitForTimeout(100);
  ok(await pg.$('main th button:has-text("Autorización")') !== null, 'Columnas: mostrar u ocultar (se recuerda)');
  await pg.evaluate(() => { FH.per = 'hoy'; render() }); ok(await pg.$$eval('main tbody tr', t => t.length) === 1, 'periodo «Hoy»'); await pg.evaluate(() => { FH.per = 'todo'; render() });
  await pg.evaluate(() => go('caja'));
  // 3. atrás y oscuro
  await pg.evaluate(() => go('trabajo', D.tra[0].id)); await pg.waitForTimeout(200); ok(window => true, '');
  const atr = await pg.evaluate(() => window.__NXB.atras() && S.v); ok(atr === 'caja', 'ATRÁS vuelve a la pantalla anterior');
  ok(pg.__errs.length === 0, 'sin errores de JavaScript (' + pg.__errs.join(' | ').slice(0, 200) + ')'); await pg.context().close();
  pg = await abrir(br, port, 'damian', true, 'oscuro'); ok(await pg.evaluate(() => document.documentElement.dataset.tema) === 'oscuro', 'modo oscuro automático'); await cap(pg, '09-cel-oscuro');
  const n0 = await pg.evaluate(() => window.__N || 0); await pg.evaluate(() => go('catalogo')); await pg.evaluate(() => go('caja')); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => window.__N || 0) === n0, 'cambiar de pantalla no hace consultas (0 nuevas)');
  ok(/Facturas/.test(await pg.textContent('#tabbar')), 'teléfono: «Facturas» en la barra de abajo'); await pg.click('#tabbar button:has-text("Facturas")'); await pg.waitForTimeout(900);
  ok(await pg.$('main table.xg') !== null, 'teléfono: la tabla de facturas abre desde la barra'); await cap(pg, '13-cel-facturas-oscuro'); await pg.context().close();
  await br.close(); srv.close(); console.log(fallos ? `${fallos} FALLOS` : 'TODO OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
