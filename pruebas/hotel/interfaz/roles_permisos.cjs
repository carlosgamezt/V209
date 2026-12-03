/* Panel maestro (C18): «Roles y permisos» con interruptores y «Dar acceso» con los 5 roles principales de un hotel, en celular (390 px) y PC, con el servidor simulado.
   La autorización real (solo el creador con segundo factor) se prueba en pruebas/core/prueba_panel.sql. Capturas opcionales en $CAPTURAS. */
const http = require('http'), fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '../../../nexa'), MAN = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../hotel/manifiesto.json'), 'utf8'));
let fallos = 0; const ok = (c, m) => { if (!c) { fallos++; console.log('FALLO ' + m) } else console.log('OK    ' + m) };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split('?')[0]); if (/config\.js|supabase\.js/.test(p)) { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end('') } const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); fs.createReadStream(f).pipe(r) });
const SIM = ({ man }) => {
  const roles = man.roles.map(r => ({ codigo: r.codigo, nombre: r.nombre, personalizado: false, fabrica: [...r.permisos].sort(), permisos: [...r.permisos].sort(), personas: r.codigo === 'recepcion_caja' ? 2 : 0 }));
  window.__L = []; S.me = { nombre: 'Carlos', plataforma: true };
  S.sb = { functions: { invoke: async (fn, o) => { window.__L.push([fn, o.body]); return { data: o.body.usuario === 'ya.existe' ? { ok: true, existente: true, usuario: 'ya.existe' } : { ok: true, existente: false, usuario: 'dueno.rio', clave: 'Abc23xyzQ9' }, error: null } } }, schema: () => ({ rpc: async (fn, a) => { window.__L.push([fn, a]); const R = d => ({ data: d, error: null });
    if (fn === 'pla_roles_empresa') return R({ modulo: 'hotel', vigente: true, permisos: man.permisos.map(p => ({ codigo: p.codigo, descripcion: p.descripcion, sensible: false })), roles });
    if (fn === 'pla_rol_personalizar') { const r = roles.find(x => x.codigo === a.p_codigo); r.permisos = [...a.p_permisos].sort(); r.personalizado = true; return R({ personalizado: true }) }
    if (fn === 'pla_rol_restaurar') { const r = roles.find(x => x.codigo === a.p_codigo); r.permisos = [...r.fabrica]; r.personalizado = false; return R({ personalizado: false }) }
    if (fn === 'pla_empresa_ficha') return R({ empresa: { id: 'E1', nombre_comercial: 'Hotel Del Río PR' }, modulos: [{ modulo: 'hotel', vigente: true }] });
    if (fn === 'pla_modulos_estado') return R([{ modulo: 'hotel', nombre: 'NEXA Hotel' }]);
    if (fn === 'pla_roles_listar') return R([{ modulo: 'core', codigo: 'propietario', nombre: 'Propietario' }, { modulo: 'core', codigo: 'administrador', nombre: 'Administrador' }, { modulo: 'core', codigo: 'lector', nombre: 'Lector' }].concat(man.roles.map(r => ({ modulo: 'hotel', codigo: r.codigo, nombre: r.nombre }))));
    if (fn === 'pla_empresas_listar') return R([{ id: 'E1', nombre_comercial: 'Hotel Del Río PR', estado: 'activa', miembros: 0, modulos_activos: 1 }]);
    if (fn === 'pla_invitar_enlace') return R({ id: 'I1', token: 'ab'.repeat(32), expira_en: '2026-12-09T12:00:00Z' });
    return R([]) } }) };
  document.querySelector('#app').innerHTML = marco(); window.addEventListener('hashchange', ruta) };
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port, b = await chromium.launch(), CAP = process.env.CAPTURAS;
  for (const movil of [true, false]) {
    const D = movil ? 'celular' : 'PC', ctx = await b.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: CAP ? 2 : 1 } : { viewport: { width: 1280, height: 900 } }), p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
    p.on('dialog', d => d.accept()); await p.route(/fonts\.|jsdelivr/, r => r.abort()); await p.goto(`http://127.0.0.1:${port}/core.html`); await p.waitForTimeout(300);
    await p.evaluate(SIM, { man: MAN }); await p.evaluate(() => { location.hash = '#/permisos/E1/hotel' }); await p.waitForSelector('[data-act=rprol]');
    ok(await p.locator('[data-act=rprol]').count() === MAN.roles.length && /Hotel Del Río PR/.test(await p.innerText('#vista')), `${D}: Roles y permisos lista los ${MAN.roles.length} roles de Hotel de esa empresa`);
    await p.locator('[data-act=rprol]', { hasText: 'Recepción con caja' }).click(); await p.waitForSelector('.rpp');
    ok(await p.locator('.rpp').count() === MAN.permisos.length && await p.locator('.rpp:checked').count() === 4, `${D}: el rol muestra un interruptor por función, con los de fábrica prendidos`);
    if (movil && CAP) await p.screenshot({ path: CAP + '/roles_permisos.png', fullPage: true });
    await p.locator('label.sw', { hasText: 'Cobrar y emitir recibos internos' }).click(); await p.click('[data-act=rpguardar]'); await p.waitForSelector('[data-act=rprol]');
    const g = await p.evaluate(() => window.__L.filter(x => x[0] === 'pla_rol_personalizar').pop());
    ok(g && g[1].p_codigo === 'recepcion_caja' && !g[1].p_permisos.includes('caja.cobrar') && g[1].p_permisos.length === 3 && g[1].p_empresa === 'E1', `${D}: apagar «Cobrar» y Guardar envía solo los 3 permisos que quedan, para esa empresa`);
    ok(/Personalizado/.test(await p.locator('[data-act=rprol]', { hasText: 'Recepción con caja' }).innerText()), `${D}: el rol queda marcado como Personalizado`);
    await p.locator('[data-act=rprol]', { hasText: 'Recepción con caja' }).click(); await p.click('[data-act=rprest]'); await p.waitForSelector('[data-act=rprol]');
    ok(!/Personalizado/.test(await p.locator('[data-act=rprol]', { hasText: 'Recepción con caja' }).innerText()), `${D}: «Restaurar valores de fábrica» quita lo personalizado`);
    if (movil) ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'celular: Roles y permisos no se sale del ancho');
    // Dar acceso: 5 roles principales del hotel + «Más roles»
    await p.evaluate(() => { location.hash = '#/acceso' }); await p.waitForSelector('[data-act=daemp]'); await p.click('[data-act=daemp]'); await p.waitForSelector('[data-act=darol]');
    const ops = await p.$$eval('[data-act=darol]', x => x.map(e => e.querySelector('span').firstChild.textContent.trim()));
    ok(JSON.stringify(ops) === JSON.stringify(['Propietario', 'Administrador del hotel', 'Recepcionista', 'Cajero', 'Limpieza']), `${D}: Dar acceso muestra los 5 roles principales del hotel (${ops.join(', ')})`);
    ok(await p.locator('a[href="#/permisos/E1/hotel"]').count() === 1, `${D}: desde Dar acceso hay un enlace a editar los permisos de Hotel`);
    ok(await p.locator('a.plant-dl').count() === 1 && await p.locator('[data-act=himp][data-id=E1]').count() === 1, `${D}: Dar acceso trae «Descargar plantilla de Excel» e «Importar hotel (Excel)»`);
    if (!movil) { const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 8000 }).catch(() => null), p.click('a.plant-dl')]); const pth = dl && await dl.path(); ok(dl && dl.suggestedFilename() === 'plantilla_hotel_nexa.xlsx' && pth && fs.statSync(pth).size > 10000, 'PC: la plantilla se descarga como archivo de Excel'); }
    await p.click('[data-act=himp][data-id=E1]'); await p.waitForTimeout(300); ok(/Importar hotel desde Excel/.test(await p.innerText('body')) && await p.locator('#himpf').count() === 1, `${D}: «Importar hotel (Excel)» abre la importación de esa empresa`); await p.click('[data-act=cerrar]'); await p.waitForTimeout(200);
    if (movil && CAP) await p.screenshot({ path: CAP + '/dar_acceso_hotel.png', fullPage: true });
    await p.click('[data-act=damas]'); await p.waitForTimeout(200); ok(await p.locator('[data-act=darol]').count() === 5 + 3 + MAN.roles.length, `${D}: «Más roles» muestra también todos los roles sueltos`);
    await p.fill('#iem', 'Dueno.Rio'); await p.locator('[data-act=darol]', { hasText: 'Dueño' }).click(); await p.click('[data-act=dacrear]'); await p.waitForSelector('.cred');
    const inv = await p.evaluate(() => window.__L.filter(x => x[0] === 'core-accesos').pop()[1]);
    ok(inv.accion === 'crear' && inv.usuario === 'dueno.rio' && JSON.stringify(inv.roles) === JSON.stringify([{ modulo: 'core', codigo: 'propietario' }, { modulo: 'hotel', codigo: 'administrador' }]), `${D}: Propietario crea la cuenta con NEXA Propietario + Hotel Administrador`);
    const tx = await p.inputValue('#invurl'); ok(/Usuario: dueno\.rio/.test(tx) && /Contraseña temporal: Abc23xyzQ9/.test(tx) && /Al entrar te pedirá cambiarla/.test(tx) && /Entra aquí: http/.test(tx) && await p.locator('a[href^="https://wa.me/"]').count() === 1, `${D}: el mensaje para compartir trae usuario, contraseña temporal y el link de NEXA`);
    if (movil && CAP) await p.screenshot({ path: CAP + '/acceso_creado.png', fullPage: true });
    await p.click('[data-act=daotro]'); await p.waitForSelector('[data-act=darol]'); await p.fill('#iem', 'ya.existe'); await p.locator('[data-act=darol]').nth(2).click(); await p.click('[data-act=dacrear]'); await p.waitForSelector('.cred');
    ok(/ya tenía cuenta/.test(await p.innerText('#vista')) && !/Contraseña temporal/.test(await p.inputValue('#invurl')), `${D}: si ya tenía cuenta solo se le suma el acceso, sin contraseña nueva`);
    ok(errs.length === 0, `${D}: sin errores de JavaScript` + (errs[0] ? ' ' + errs[0] : '')); await ctx.close();
  }
  await b.close(); srv.close(); console.log(fallos ? 'ROLES PERMISOS FALLO ' + fallos : 'ROLES PERMISOS OK'); process.exit(fallos ? 1 : 0);
})().catch(e => { console.log('ERROR ' + e.stack); process.exit(1) });
