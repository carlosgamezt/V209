// Entrada por PASE DE CORE · Recorrido de NAVEGADOR (Playwright, PC 1100 y móvil 390) contra el servidor local con GoTrue y NEXA CORE SIMULADOS (tests/servidor_core.ts): CORE entrega al navegador un pase y el verificador en el FRAGMENTO de la dirección,
// FEL los quita de la barra, los canjea y deja las cookies HttpOnly+Secure+Strict de una sesión REAL de Auth (sin contraseña). Comprueba además: que el pase no se reutiliza, que una persona sin vínculo solicita acceso y NO entra, que un administrador de
// FEL con verificación en dos pasos aprueba (y sin ella no), que la persona entra tras el trabajador, que revocar en CORE corta la sesión y que no hay tokens en el almacenamiento ni contraseñas en la base. Todo simulado: sin red externa ni credenciales reales.
// Uso: node e2e_core.cjs
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), crypto = require("crypto");
const { chromium } = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs");

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";   // TOTP (RFC 6238; SHA-1, 6 dígitos, 30 s) para la semilla ficticia de la propietaria nativa
const deBase32 = (s) => { let bits = 0, v = 0; const o = []; for (const c of s) { v = (v << 5) | ALFABETO.indexOf(c); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const totp = (semilla, ms = Date.now()) => { const t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Math.floor(ms / 30000))); const h = crypto.createHmac("sha1", deBase32(semilla)).update(t).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, "0"); };

async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "tests/servidor_core.ts", `--puerto=${puerto}`, "--ttl-ms=3000"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"] });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida.replace(/CORE_ESCENARIO.*/g, ""))); }, 180000);
    const alLeer = (d) => { salida += d; const m = /CORE_ESCENARIO (\{.*\})/.exec(salida); if (m && salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, esc: JSON.parse(m[1]), parar() { hijo.kill(); }, salida: () => salida }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida.replace(/CORE_ESCENARIO.*/g, "")}`)); });
  });
}
const J = async (url) => (await fetch(url)).json();
const nuevoContexto = async (nav, vp, errores, nombre) => {
  const movil = vp.width < 900, ctx = await nav.newContext({ bypassCSP: true, viewport: vp, hasTouch: movil, isMobile: movil, locale: "es-GT" }); await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage(); p.on("pageerror", (e) => errores.push(`${nombre} pageerror: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/status of 40[1-9]|Failed to load resource|No hay conexión con el servidor de la demostración/.test(m.text())) errores.push(`${nombre} console: ${m.text()}`); });
  return { ctx, p, movil };
};
const sinDesborde = async (p, que) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${que}: sin desborde horizontal`);
const entrarPorPase = async (srv, p, user) => { const x = await J(`${srv.url}/__sim/core/pase?user=${user}`); assert.ok(x.pase && x.verificador, JSON.stringify(x)); await p.goto("about:blank"); await p.goto(`${srv.url}/#/core?p=${encodeURIComponent(x.pase)}&v=${encodeURIComponent(x.verificador)}`); return x; };   // como la redirección real desde el sitio de CORE: una carga NUEVA de la página (no un cambio de fragmento)

async function recorrido(nav, srv, vp, nombre, errores) {
  const { admin, lectora, nativa } = srv.esc; const movil = vp.width < 900;
  // ---------------------------------------------------------------- 1) el administrador inicial entra por pase, SIN contraseña
  const A = await nuevoContexto(nav, vp, errores, nombre + "/admin"), p = A.p;
  await p.goto(srv.url + "/"); await p.waitForSelector("#login-correo");   // sin sesión: pantalla de acceso normal
  const x = await entrarPorPase(srv, p, admin);
  await p.waitForSelector(".banda-simulado:not(.login-banda)", { timeout: 60000 }); await p.waitForSelector(movil ? "#menu-cuenta" : "#cerrar-sesion");
  assert.equal((await p.locator(".avatar").first().innerText()).trim(), "AI", `${nombre}: la persona de la sesión es el Administrador Inicial`);
  assert.ok(!p.url().includes(x.pase) && !p.url().includes(x.verificador) && !p.url().includes("p="), `${nombre}: el pase y el verificador ya no están en la barra de direcciones`);
  assert.equal(await p.evaluate(() => history.length > 0 && !location.href.includes("verificador")), true);
  const ck = await A.ctx.cookies(), at = ck.find((c) => c.name === "fel_at"), rt = ck.find((c) => c.name === "fel_rt");
  assert.ok(at && rt && !ck.some((c) => c.name === "fel_sid"), `${nombre}: cookies de Auth (las del inicio de sesión), sin cookie propia`);
  for (const c of [at, rt]) { assert.equal(c.httpOnly, true); assert.equal(c.secure, true); assert.equal(c.sameSite, "Strict"); }
  assert.equal(await p.evaluate(() => document.cookie), "", `${nombre}: JavaScript no ve ninguna cookie`);
  const alm = await p.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])); assert.ok(!alm.includes("eyJ") && !alm.includes(x.pase) && !alm.includes(x.verificador) && !alm.includes(at.value) && !alm.includes(rt.value), `${nombre}: ni tokens ni pase ni verificador en el almacenamiento`);
  const cont = await p.content(); assert.ok(!cont.includes(x.pase) && !cont.includes(x.verificador) && !cont.includes(rt.value), `${nombre}: ni el pase ni el refresh token están en el DOM`);
  assert.equal(await p.evaluate(async () => (await fetch("/api/estado", { headers: { "x-demo": "1" } })).status), 200); await sinDesborde(p, `${nombre}: aplicación tras el pase`);
  // la cuenta de CORE no tiene contraseña: ni en reposo ni por el formulario de acceso
  assert.equal((await J(`${srv.url}/__sim/core/estado`)).contrasenas, 0, `${nombre}: ninguna contraseña en reposo`);
  // ---------------------------------------------------------------- 2) un enlace roto da un mensaje claro y ofrece volver (el reuso de un pase se prueba al final: CORE además revoca la sesión ya abierta con ese pase)
  const R2 = await nuevoContexto(nav, vp, errores, nombre + "/roto"); await R2.p.goto("about:blank"); await R2.p.goto(`${srv.url}/#/core?p=corto&v=x`); await R2.p.waitForSelector("#core-pase p.err"); assert.match(await R2.p.locator("#core-pase p.err").innerText(), /enlace de NEXA no es válido/); await R2.ctx.close();
  // ---------------------------------------------------------------- 3) una persona sin vínculo NO entra: queda una solicitud
  const L = await nuevoContexto(nav, vp, errores, nombre + "/lectora"); await entrarPorPase(srv, L.p, lectora);
  await L.p.waitForSelector("#core-pase p.err"); assert.match(await L.p.locator("#core-pase p.err").innerText(), /no está vinculada.*administrador/i); assert.equal((await L.ctx.cookies()).filter((c) => /^fel_/.test(c.name)).length, 0, `${nombre}: sin vínculo no hay cookies`);
  await L.p.click("#core-volver"); await L.p.waitForSelector("#login-correo");
  // ---------------------------------------------------------------- 4) el administrador de CORE (aal1) ve la solicitud pero NO puede aprobar (dar acceso exige verificación en dos pasos)
  await p.goto(srv.url + "/#/core"); await p.waitForSelector('[data-panel="core-solicitudes"]'); assert.ok(await p.locator('a[href="#/core"]').count() >= 1, `${nombre}: la pantalla de vínculos está en el menú de quien tiene core.vincular`);
  await p.waitForSelector('[data-panel="core-solicitudes"] >> text=Lectora de NEXA'); await sinDesborde(p, `${nombre}: pantalla de vínculos`);
  await p.locator('[data-panel="core-solicitudes"] button', { hasText: "Aprobar" }).first().click(); await p.waitForSelector("#toasts .toast-error"); assert.match(await p.locator("#toasts .toast-error").first().innerText(), /verificación reciente|dos pasos/i, `${nombre}: sin aal2 no se aprueba (mensaje de la aplicación para aal2)`);
  // ---------------------------------------------------------------- 5) la propietaria NATIVA (contraseña + TOTP, aal2) aprueba; el trabajador crea la cuenta; la persona entra
  const N = await nuevoContexto(nav, vp, errores, nombre + "/nativa"), q = N.p;
  await q.goto(srv.url + "/"); await q.fill("#login-correo", nativa.correo); await q.fill("#login-clave", nativa.clave); await q.click("#login-entrar"); await q.waitForSelector("#login-codigo", { state: "visible" });
  await q.fill("#login-codigo", totp(nativa.semilla)); await q.click("#login-entrar"); await q.waitForSelector(".banda-simulado:not(.login-banda)");
  await q.goto(srv.url + "/#/core"); await q.waitForSelector('[data-panel="core-solicitudes"] >> text=Lectora de NEXA');
  await q.locator('[data-panel="core-solicitudes"] button', { hasText: "Aprobar" }).first().click(); await q.waitForSelector("#toasts .toast-ok >> text=/Aprobada/");
  const tk = await J(`${srv.url}/__sim/core/tick`); assert.equal(tk.vinculados, 1, `${nombre}: el trabajador creó la cuenta y vinculó a la persona`); assert.equal(tk.estado, "ok");
  await L.p.goto(srv.url + "/"); await entrarPorPase(srv, L.p, lectora); await L.p.waitForSelector(".banda-simulado:not(.login-banda)", { timeout: 60000 });
  assert.equal((await L.p.locator(".avatar").first().innerText()).trim(), "LD", `${nombre}: la persona aprobada entra por pase`);
  assert.equal(await L.p.locator('a[href="#/core"]').count(), 0, `${nombre}: sin core.vincular no hay pantalla de vínculos`);
  assert.equal(await L.p.evaluate(async () => (await fetch("/api/core/vinculos", { headers: { "x-demo": "1" } })).status), 403, `${nombre}: y la base niega la administración de vínculos`);
  assert.equal((await J(`${srv.url}/__sim/core/estado`)).contrasenas, 0, `${nombre}: sigue sin haber contraseñas`);
  // ---------------------------------------------------------------- 6) revocar en CORE (permiso quitado): pasado el TTL, la sesión de la persona se corta; la del administrador sigue
  await J(`${srv.url}/__sim/core/quitar?user=${lectora}&permiso=documentos.ver`); await J(`${srv.url}/__sim/core/avanzar?ms=4000`);
  await L.p.waitForFunction(async () => (await fetch("/api/estado", { headers: { "x-demo": "1" } })).status === 401, null, { timeout: 15000 }); await L.p.reload(); await L.p.waitForSelector("#login-correo", { timeout: 30000 });
  { const [st, tx] = await p.evaluate(async () => { const r = await fetch("/api/estado", { headers: { "x-demo": "1" } }); return [r.status, (await r.text()).slice(0, 200)]; }); assert.equal(st, 200, `${nombre}: la sesión del administrador sigue: ${tx}`); }
  // el administrador revoca el vínculo de la persona desde la pantalla (la propietaria nativa; no exige aal2): ya no puede volver
  await q.reload(); await q.waitForSelector('[data-panel="core-vinculos"] >> text=Lectora de NEXA'); await q.locator('[data-panel="core-vinculos"] tr', { hasText: "Lectora de NEXA" }).locator("button", { hasText: "Revocar" }).click(); await q.waitForSelector("#toasts .toast-ok >> text=/revocado/i");
  // ---------------------------------------------------------------- 7) reutilizar el pase del administrador (p. ej. un pase robado): no abre nada y CORE corta la sesión que ya estaba abierta
  const R = await nuevoContexto(nav, vp, errores, nombre + "/reuso"); await R.p.goto("about:blank"); await R.p.goto(`${srv.url}/#/core?p=${encodeURIComponent(x.pase)}&v=${encodeURIComponent(x.verificador)}`);
  await R.p.waitForSelector("#core-pase p.err"); assert.match(await R.p.locator("#core-pase p.err").innerText(), /No se pudo abrir la sesión desde NEXA/); assert.equal((await R.ctx.cookies()).filter((c) => /^fel_/.test(c.name)).length, 0, `${nombre}: sin cookies tras un pase reutilizado`);
  assert.ok(!R.p.url().includes("p="), `${nombre}: el pase usado tampoco se queda en la barra`); await sinDesborde(R.p, `${nombre}: pantalla de error del pase`);
  await R.p.click("#core-volver"); await R.p.waitForSelector("#login-correo"); await R.ctx.close();
  await J(`${srv.url}/__sim/core/avanzar?ms=4000`);
  await p.waitForFunction(async () => (await fetch("/api/estado", { headers: { "x-demo": "1" } })).status === 401, null, { timeout: 15000 }); assert.equal((await J(`${srv.url}/__sim/core/estado`)).contrasenas, 0, `${nombre}: al terminar, ninguna contraseña en reposo`);
  await L.ctx.close(); await A.ctx.close(); await N.ctx.close();
}

(async () => {
  const srv = await arrancar(), nav = await chromium.launch(), errores = [];
  try {
    await recorrido(nav, srv, { width: 1100, height: 800 }, "PC", errores);
    // segundo recorrido en móvil con otro servidor (estado limpio: los vínculos y solicitudes cambian en el primero)
  } finally { await nav.close(); srv.parar(); }
  const srv2 = await arrancar(), nav2 = await chromium.launch();
  try { await recorrido(nav2, srv2, { width: 390, height: 800 }, "móvil", errores); } finally { await nav2.close(); srv2.parar(); }
  assert.deepEqual(errores, [], "sin errores de consola ni de página:\n" + errores.join("\n"));
  console.log("E2E DE LA ENTRADA POR PASE DE CORE OK (PC 1100 y móvil 390)");
})().catch((e) => { console.error(e); process.exit(1); });
