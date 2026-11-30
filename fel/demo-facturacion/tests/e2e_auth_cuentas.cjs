// W6 (cuentas) · Recorrido de NAVEGADOR (Playwright, PC 1100 y móvil 390) de la gestión de cuenta con Supabase Auth SIMULADO (tests/servidor_auth_supabase.ts --mfa-rol):
//   A) inscripción de la verificación en dos pasos (primer ingreso sin factor, QR y secreto una sola vez, código malo/bueno, sin secretos en el DOM ni en el almacenamiento), «Mi cuenta», cambio de contraseña, baja y reinscripción;
//   B) «¿Olvidaste tu contraseña?»: respuesta genérica, enlace de un solo uso (el token sale de la barra de direcciones), restablecimiento, reutilización rechazada;
//   C) invitación: el administrador invita desde «Usuarios», la persona acepta el enlace, define su contraseña, inscribe su MFA (rol administrativo) y entra; invitación revocada rechazada.
// Todo simulado: sin red externa, sin credenciales reales; el «correo» es el buzón del simulador de Auth (/__sim/correos, solo en este servidor de pruebas).
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), crypto = require("crypto");
const { chromium } = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs");

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const deBase32 = (s) => { let bits = 0, v = 0; const o = []; for (const c of s) { v = (v << 5) | ALFABETO.indexOf(c); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const totp = (semilla, ms = Date.now()) => { const t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Math.floor(ms / 30000))); const h = crypto.createHmac("sha1", deBase32(semilla)).update(t).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, "0"); };
const CLAVE_NUEVA = "Mi-frase-larga-y-unica-2026", CLAVE_B = "Otra-frase-igual-de-larga-77", CLAVE_INV = "Frase-de-la-persona-invitada-9";

async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "tests/servidor_auth_supabase.ts", `--puerto=${puerto}`, "--mfa-rol"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"] });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida.replace(/CREDENCIALES.*/g, ""))); }, 180000);
    const alLeer = (d) => { salida += d; const m = /CREDENCIALES (\{.*\})/.exec(salida); if (m && salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, cuentas: JSON.parse(m[1]), parar() { hijo.kill(); }, salida: () => salida }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida.replace(/CREDENCIALES.*/g, "")}`)); });
  });
}
const textoErr = (p) => p.locator("p.err").first().innerText();
const hayErr = (p, re) => p.waitForFunction((r) => [...document.querySelectorAll("p.err")].some((e) => new RegExp(r, "i").test(e.textContent ?? "")), re.source);
const nuevaPagina = async (nav, vp, errores, nombre, url) => {
  const movil = vp.width < 900, ctx = await nav.newContext({ bypassCSP: true, viewport: vp, hasTouch: movil, isMobile: movil, locale: "es-GT" }); await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage(); p.on("pageerror", (e) => errores.push(`${nombre} pageerror: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/status of 4\d\d|Failed to load resource|No hay conexión con el servidor de la demostración/.test(m.text())) errores.push(`${nombre} console: ${m.text()}`); });
  if (url) { await p.goto(url); } return { ctx, p };
};
const enviarLogin = async (p, correo, clave) => { await p.fill("#login-correo", correo); await p.fill("#login-clave", clave); await p.click("#login-entrar"); };
const adentro = (p, movil) => p.waitForSelector(movil ? "#menu-cuenta" : "#cerrar-sesion");
const salir = async (p, movil) => { if (movil) { await p.click("#menu-cuenta"); await p.click("#cerrar-sesion-cab"); } else await p.click("#cerrar-sesion"); await p.waitForSelector("#login-correo"); };
const irA = async (p, ruta) => { await p.evaluate((r) => { location.hash = r; }, ruta); };
/** inscribe un factor desde la pantalla (primer ingreso o «Mi cuenta»): devuelve la semilla leída del DOM (como si la escribiera a mano en su aplicación) */
async function inscribir(p, nombre, { codigoMalo = false } = {}) {
  await p.click("#mfa-iniciar"); await p.waitForSelector("#mfa-secreto"); await p.waitForSelector("#mfa-qr");
  const semilla = (await p.locator("#mfa-secreto").innerText()).replace(/\s/g, ""); assert.match(semilla, /^[A-Z2-7]{16,64}$/, `${nombre}: secreto legible`);
  const qr = await p.locator("#mfa-qr"); assert.ok((await qr.getAttribute("src")).startsWith("data:image/svg+xml"), `${nombre}: el QR es una imagen`); assert.equal(await qr.evaluate((i) => i.naturalWidth > 0), true, `${nombre}: el QR se pinta`);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${nombre}: sin desborde horizontal en la inscripción`);
  if (codigoMalo) { // (solo en la primera inscripción de cada recorrido: el servidor limita a 5 inscripciones por minuto) regenerar y cancelar una inscripción NO activada: «otra clave» da un secreto distinto; «cancelar» vuelve al inicio y se puede empezar de nuevo; el texto guía a quien nunca lo usó
    assert.match(await p.locator("#mfa-ayuda").innerText(), /Google Authenticator|Microsoft Authenticator/, `${nombre}: explica qué aplicación hace falta`);
    await p.click("#mfa-otra"); await p.waitForFunction((s) => { const e = document.querySelector("#mfa-secreto"); return e && e.textContent.replace(/\s/g, "") !== s; }, semilla); const otra = (await p.locator("#mfa-secreto").innerText()).replace(/\s/g, ""); assert.notEqual(otra, semilla, `${nombre}: otra clave distinta`);
    await p.click("#mfa-cancelar"); await p.waitForSelector("#mfa-iniciar"); assert.equal(await p.locator("#mfa-secreto").count(), 0, `${nombre}: tras cancelar no queda el secreto en pantalla`);
    await p.click("#mfa-iniciar"); await p.waitForSelector("#mfa-secreto"); await p.waitForSelector("#mfa-qr"); }
  const semilla2 = (await p.locator("#mfa-secreto").innerText()).replace(/\s/g, "");
  if (codigoMalo) { const bueno = totp(semilla2), malo = bueno === "000000" ? "111111" : "000000"; await p.fill("#mfa-codigo", malo); await p.click("#mfa-activar"); await hayErr(p, /no es correcto/); assert.equal(await p.locator("#mfa-secreto").count(), 1, `${nombre}: tras un código malo sigue el mismo intento`); }
  await p.fill("#mfa-codigo", totp(semilla2)); await p.click("#mfa-activar");
  return semilla2;
}
async function sinSecretos(p, ctx, secretos, nombre) {
  const cuerpo = await p.locator("body").innerText(), html = await p.content(), alm = await p.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  for (const s of secretos) { assert.ok(!cuerpo.replace(/\s/g, "").includes(s) && !html.includes(s) && !alm.includes(s), `${nombre}: un secreto sigue en el DOM o en el almacenamiento`); }
  assert.equal(await p.evaluate(() => document.cookie), "", `${nombre}: JavaScript no ve ninguna cookie`);
  for (const c of (await ctx.cookies()).filter((c) => /^fel_/.test(c.name))) { assert.equal(c.httpOnly, true); assert.equal(c.secure, true); assert.equal(c.sameSite, "Strict"); }
}
const correo = async (srv, para, tipo) => { const r = await (await fetch(`${srv.url}/__sim/correos?para=${encodeURIComponent(para)}&tipo=${tipo}`)).json(); assert.ok(r && r.enlace, `no hay correo ${tipo} para ${para}`); return r; };

async function recorrido(nav, vp, nombre, errores) {
  const movil = vp.width < 900, srv = await arrancar(); const secretos = [];
  try {
    const { luis, ana, pedro } = srv.cuentas;
    // ======================================================================= A) MFA, «Mi cuenta», contraseña, baja y reinscripción (luis: administrador sin factor)
    { const { ctx, p } = await nuevaPagina(nav, vp, errores, nombre, srv.url + "/"); p.on("dialog", (d) => d.accept()); await p.waitForSelector("#login-correo");
      await enviarLogin(p, luis.correo, luis.clave); await p.waitForSelector("#mfa-iniciar");
      assert.equal(await p.locator("#cerrar-sesion, #menu-cuenta").count(), 0, `${nombre}: sin factor no se entra a la aplicación`);
      assert.equal(await p.evaluate(async () => (await fetch("/api/estado", { headers: { "x-demo": "1" } })).status), 403, `${nombre}: el servidor no sirve datos hasta activar el factor`);
      assert.ok((await p.locator("#mfa-iniciar").boundingBox()).height >= (movil ? 44 : 32), `${nombre}: objetivo táctil`);
      const s1 = await inscribir(p, nombre, { codigoMalo: true }); secretos.push(s1); await adentro(p, movil);
      assert.equal((await p.locator(".avatar").first().innerText()).trim(), "LM", `${nombre}: la persona es Luis Méndez`);
      await sinSecretos(p, ctx, secretos, `${nombre} tras activar`);
      // «Mi cuenta»: ahora SÍ existe con Supabase Auth
      if (!movil) { assert.ok(await p.locator('a[href="#/cuenta"]:visible').count() >= 1, `${nombre}: «Mi cuenta» existe`); await p.locator('a[href="#/cuenta"]:visible').first().click(); } else await irA(p, "#/cuenta");
      await p.waitForSelector("#mfa-estado"); assert.match(await p.locator("#mfa-estado").innerText(), /Activada/); assert.equal(await p.locator("#mfa-secreto").count(), 0, `${nombre}: el secreto no se vuelve a mostrar`);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${nombre}: sin desborde horizontal en Mi cuenta`);
      // cambio de contraseña: cliente (12) y servidor (política)
      const rell = async (a, n, r) => { await p.fill("#clave-actual", a); await p.fill("#clave-nueva", n); await p.fill("#clave-repetir", r); await p.click("#cambiar-clave"); };
      await rell(luis.clave, "corta1", "corta1"); await hayErr(p, /12 caracteres/); await rell(luis.clave, "password1234", "password1234"); await hayErr(p, /fácil de adivinar/);
      await rell("no-es-la-actual-0123", CLAVE_NUEVA, CLAVE_NUEVA); await hayErr(p, /contraseña actual no es correcta/);
      await rell(luis.clave, CLAVE_NUEVA, CLAVE_NUEVA); await p.waitForSelector("#toasts >> text=/Contraseña cambiada/");
      assert.equal(await p.evaluate(async () => (await fetch("/api/estado", { headers: { "x-demo": "1" } })).status), 200, `${nombre}: la sesión actual sigue`);
      // salir y volver a entrar: la contraseña vieja no sirve, la nueva pide el código
      await salir(p, movil); await enviarLogin(p, luis.correo, luis.clave); await p.waitForFunction(() => /incorrectos/i.test(document.querySelector("p.err")?.textContent ?? ""));
      await enviarLogin(p, luis.correo, CLAVE_NUEVA); await p.waitForSelector("#login-codigo", { state: "visible" }); await p.fill("#login-codigo", totp(s1)); await p.click("#login-entrar"); await adentro(p, movil);
      // baja (exige aal2: esta sesión ya pasó el código) → el rol exige MFA → vuelve la inscripción → reinscripción con otro secreto
      if (!movil) await p.locator('a[href="#/cuenta"]:visible').first().click(); else await irA(p, "#/cuenta"); await p.waitForSelector("#mfa-baja"); await p.click("#mfa-baja");
      await p.waitForSelector("#mfa-iniciar"); assert.equal(await p.locator("#cerrar-sesion, #menu-cuenta").count(), 0, `${nombre}: tras quitar el factor, el rol lo vuelve a exigir`);
      const s2 = await inscribir(p, nombre); assert.notEqual(s2, s1, `${nombre}: secreto nuevo`); secretos.push(s2); await adentro(p, movil); await sinSecretos(p, ctx, secretos, `${nombre} tras reinscribir`);
      await ctx.close(); }
    // ======================================================================= B) recuperación de contraseña (pedro)
    { const { ctx, p } = await nuevaPagina(nav, vp, errores, nombre, srv.url + "/"); await p.waitForSelector("#login-correo"); await p.click("#login-olvide"); await p.waitForSelector("#rec-correo");
      await p.fill("#rec-correo", pedro.correo); await p.click("#rec-enviar"); await p.waitForSelector("#rec-ok:not([hidden])"); const t1 = await p.locator("#rec-ok").innerText();
      await p.fill("#rec-correo", "nadie@demo.example"); await p.click("#rec-enviar"); await p.waitForFunction((t) => { const e = document.querySelector("#rec-ok"); return e && !e.hidden && e.textContent.length > 10; }, t1); const t2 = await p.locator("#rec-ok").innerText();
      assert.equal(t1, t2, `${nombre}: la respuesta es la MISMA exista o no la cuenta`); assert.ok(!/pedro|nadie@/.test(t1), "el mensaje no repite el correo");
      const mail = await correo(srv, pedro.correo, "recovery"); assert.ok(mail.enlace.startsWith(`${srv.url}#/recuperar?token_hash=`), `${nombre}: el token va en el fragmento`);
      const { ctx: c2, p: p2 } = await nuevaPagina(nav, vp, errores, nombre, mail.enlace); await p2.waitForSelector("#rst-clave");
      assert.equal(await p2.evaluate(() => location.hash), "#/recuperar", `${nombre}: el token se quitó de la barra de direcciones`); assert.ok(!(await p2.content()).includes(mail.token), "el token no está en el DOM");
      assert.equal(await p2.evaluate((t) => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]).includes(t), mail.token), false, "ni en el almacenamiento");
      await p2.fill("#rst-clave", "corta1"); await p2.fill("#rst-repetir", "corta1"); await p2.click("#rst-enviar"); await hayErr(p2, /12 caracteres/);
      await p2.fill("#rst-clave", "password1234"); await p2.fill("#rst-repetir", "password1234"); await p2.click("#rst-enviar"); await hayErr(p2, /fácil de adivinar/);
      await p2.fill("#rst-clave", CLAVE_NUEVA); await p2.fill("#rst-repetir", CLAVE_B); await p2.click("#rst-enviar"); await hayErr(p2, /no coinciden/);
      await p2.fill("#rst-repetir", CLAVE_NUEVA); await p2.click("#rst-enviar"); await p2.waitForSelector("#rst-ok"); assert.match(await p2.locator("#rst-ok").innerText(), /Contraseña cambiada/);
      assert.deepEqual((await c2.cookies()).filter((c) => /^fel_/.test(c.name)), [], `${nombre}: restablecer NO abre sesión`);
      await p2.click("#pub-volver"); await p2.waitForSelector("#login-correo"); await enviarLogin(p2, pedro.correo, pedro.clave); await p2.waitForFunction(() => /incorrectos/i.test(document.querySelector("p.err")?.textContent ?? ""));
      await enviarLogin(p2, pedro.correo, CLAVE_NUEVA); await adentro(p2, movil);
      // reutilizar el mismo enlace: «no es válido o ya venció» (el mismo texto que un enlace inventado)
      const { ctx: c3, p: p3 } = await nuevaPagina(nav, vp, errores, nombre, mail.enlace); await p3.waitForSelector("#rst-clave"); await p3.fill("#rst-clave", CLAVE_B); await p3.fill("#rst-repetir", CLAVE_B); await p3.click("#rst-enviar"); await hayErr(p3, /no es válido o ya venció/);
      const { ctx: c4, p: p4 } = await nuevaPagina(nav, vp, errores, nombre, `${srv.url}/#/recuperar?token_hash=inventado-0123456789abcdef`); await p4.waitForSelector("#rst-clave"); await p4.fill("#rst-clave", CLAVE_B); await p4.fill("#rst-repetir", CLAVE_B); await p4.click("#rst-enviar"); await hayErr(p4, /no es válido o ya venció/);
      for (const c of [ctx, c2, c3, c4]) await c.close(); }
    // ======================================================================= B2) enlace PREDETERMINADO de Supabase (#access_token=…&type=recovery) y enlace vencido (#error_code=otp_expired)
    { const CLAVE_ACC = "Acceso-Directo-Zq9-2026!";
      const { ctx: c1, p: p1 } = await nuevaPagina(nav, vp, errores, nombre, srv.url + "/"); await p1.waitForSelector("#login-correo"); await enviarLogin(p1, pedro.correo, CLAVE_NUEVA); await adentro(p1, movil);
      const at = (await c1.cookies()).find((c) => c.name === "fel_at"); assert.ok(at && at.value, `${nombre}: hay un access token para simular el regreso de Supabase`);
      const { ctx: c2, p: p2 } = await nuevaPagina(nav, vp, errores, nombre, `${srv.url}/#access_token=${at.value}&refresh_token=x&expires_in=3600&token_type=bearer&type=recovery`); await p2.waitForSelector("#rst-clave");
      assert.equal(await p2.evaluate(() => location.hash), "#/recuperar", `${nombre}: el token se quitó de la barra de direcciones`); assert.ok(!(await p2.content()).includes(at.value), "el token no está en el DOM");
      await p2.fill("#rst-clave", CLAVE_ACC); await p2.fill("#rst-repetir", CLAVE_B); await p2.click("#rst-enviar"); await hayErr(p2, /no coinciden/);
      await p2.fill("#rst-repetir", CLAVE_ACC); await p2.click("#rst-enviar"); await p2.waitForSelector("#rst-ok"); assert.match(await p2.locator("#rst-ok").innerText(), /Contraseña cambiada/);
      await p2.click("#pub-volver"); await p2.waitForSelector("#login-correo"); await enviarLogin(p2, pedro.correo, CLAVE_NUEVA); await p2.waitForFunction(() => /incorrectos/i.test(document.querySelector("p.err")?.textContent ?? ""));
      await enviarLogin(p2, pedro.correo, CLAVE_ACC); await adentro(p2, movil);
      const { ctx: c3, p: p3 } = await nuevaPagina(nav, vp, errores, nombre, `${srv.url}/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`); await p3.waitForSelector("#pub-volver");
      assert.match(await p3.locator("body").innerText(), /no es válido|ya se usó/i, `${nombre}: el enlace vencido muestra un mensaje claro`); assert.equal(await p3.evaluate(() => location.hash), "#/recuperar");
      for (const c of [c1, c2, c3]) await c.close(); }
    // ======================================================================= C) invitación (ana, propietaria con factor, invita a un administrador)
    { const { ctx, p } = await nuevaPagina(nav, vp, errores, nombre, srv.url + "/"); await p.waitForSelector("#login-correo");
      await enviarLogin(p, ana.correo, ana.clave); await p.waitForSelector("#login-codigo", { state: "visible" }); await p.fill("#login-codigo", totp(ana.semilla)); await p.click("#login-entrar"); await adentro(p, movil);
      if (!movil) { await p.locator('a[href="#/usuarios"]:visible').first().click(); } else await irA(p, "#/usuarios"); await p.waitForSelector("#invitar-persona"); assert.equal(await p.locator("#nuevo-usuario").count(), 0, `${nombre}: con Supabase Auth no se crean cuentas con contraseña desde aquí`);
      const invitar = async (mail, rol, conEst = false) => { await p.click("#invitar-persona"); await p.fill("#inv-correo", mail); await p.selectOption("#inv-rol", rol); if (conEst) { await p.waitForSelector("#inv-est"); assert.ok((await p.locator("#inv-est option").count()) >= 2, `${nombre}: el formulario ofrece los establecimientos de la empresa`); await p.selectOption("#inv-est", { index: 1 }); } await p.click("#guardar-formulario"); await p.waitForSelector("#toasts >> text=/Invitación registrada|Invitación/"); await p.waitForSelector(`[data-invitacion="${mail}"]`); };
      await invitar("nuevo.admin@invitado.example", "administrador"); await invitar("revocable@invitado.example", "lector"); await invitar("emisor.est@invitado.example", "emisor", true);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${nombre}: sin desborde horizontal en Usuarios`);
      const mA = await correo(srv, "nuevo.admin@invitado.example", "invite"), mR = await correo(srv, "revocable@invitado.example", "invite");
      // la persona invitada acepta: nombre + contraseña → su rol (administrador) exige MFA → inscribe → entra
      const { ctx: c2, p: p2 } = await nuevaPagina(nav, vp, errores, nombre, mA.enlace); await p2.waitForSelector("#inv-clave"); assert.equal(await p2.evaluate(() => location.hash), "#/invitacion", `${nombre}: el token se quitó de la barra`);
      await p2.fill("#inv-nombre", "Nuevo Administrador"); await p2.fill("#inv-clave", "corta1"); await p2.fill("#inv-repetir", "corta1"); await p2.click("#inv-aceptar"); await hayErr(p2, /12 caracteres/);
      await p2.fill("#inv-clave", CLAVE_INV); await p2.fill("#inv-repetir", CLAVE_B); await p2.click("#inv-aceptar"); await hayErr(p2, /no coinciden/);
      await p2.fill("#inv-repetir", CLAVE_INV); await p2.click("#inv-aceptar"); await p2.waitForSelector("#mfa-iniciar");
      assert.equal(await p2.locator("#cerrar-sesion, #menu-cuenta").count(), 0, `${nombre}: el rol administrativo debe inscribir el MFA antes de entrar`);
      const s3 = await inscribir(p2, nombre); secretos.push(s3); await adentro(p2, movil); assert.equal((await p2.locator(".avatar").first().innerText()).trim(), "NA", `${nombre}: Nuevo Administrador`);
      await sinSecretos(p2, c2, [...secretos, CLAVE_INV], `${nombre} invitado`);
      const est = await p2.evaluate(async () => (await (await fetch("/api/estado", { headers: { "x-demo": "1" } })).json())); assert.equal(est.usuario.rol, "administrador", `${nombre}: el rol es el de la invitación`); assert.match(est.empresa.nombre, /^Empresa Demo/);
      // enlace ya usado: rechazado
      const { ctx: c3, p: p3 } = await nuevaPagina(nav, vp, errores, nombre, mA.enlace); await p3.waitForSelector("#inv-clave"); await p3.fill("#inv-nombre", "Intruso Reuso"); await p3.fill("#inv-clave", CLAVE_B); await p3.fill("#inv-repetir", CLAVE_B); await p3.click("#inv-aceptar"); await hayErr(p3, /no es válido o ya venció/);
      // invitación REVOCADA desde «Usuarios»: el enlace del correo ya no sirve
      await p.click(`[data-invitacion="revocable@invitado.example"]`); await p.waitForSelector("#toasts >> text=/revocada/i"); await p.waitForSelector(`[data-invitacion="revocable@invitado.example"]`, { state: "detached" });
      const { ctx: c4, p: p4 } = await nuevaPagina(nav, vp, errores, nombre, mR.enlace); await p4.waitForSelector("#inv-clave"); await p4.fill("#inv-nombre", "Persona Revocada"); await p4.fill("#inv-clave", CLAVE_B); await p4.fill("#inv-repetir", CLAVE_B); await p4.click("#inv-aceptar"); await hayErr(p4, /ya no está vigente/);
      assert.deepEqual((await c4.cookies()).filter((c) => /^fel_/.test(c.name)), [], `${nombre}: una invitación revocada no abre sesión`);
      for (const c of [ctx, c2, c3, c4]) await c.close(); }
    const reg = srv.salida().replace(/CREDENCIALES.*/g, ""); for (const s of [...secretos, CLAVE_NUEVA, CLAVE_B, CLAVE_INV]) assert.ok(!reg.includes(s), `${nombre}: un secreto apareció en el registro del servidor`);
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\./.test(reg), "un token apareció en el registro del servidor");
  } finally { srv.parar(); }
}

(async () => {
  const errores = [], nav = await chromium.launch();
  try {
    for (const [nombre, vp] of [["PC 1100", { width: 1100, height: 800 }], ["móvil 390", { width: 390, height: 844 }]]) { await recorrido(nav, vp, nombre, errores); console.log(`OK    ${nombre}: MFA (inscribir, contraseña, baja, reinscribir) · recuperación · invitación`); }
    assert.deepEqual(errores, [], `errores de página: ${errores.join(" | ")}`);
    console.log("CUENTAS CON SUPABASE AUTH E2E OK");
  } finally { await nav.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
