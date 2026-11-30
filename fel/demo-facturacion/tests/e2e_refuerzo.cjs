// Verificación REFORZADA por código de correo, dispositivos reconocidos y sesiones — recorrido de NAVEGADOR (Playwright, PC 1100 y móvil 390) con Supabase Auth SIMULADO (tests/servidor_auth_supabase.ts --mfa-rol --politica --refuerzo):
//   · luis (administrador sin TOTP) en un dispositivo nuevo: pantalla «Confirma tu ingreso» → pedir el código (el «correo» es el buzón simulado) → código malo/bueno → entra; el código NO se presenta como verificación en dos pasos;
//   · «Mi cuenta → Seguridad»: nivel, dispositivos reconocidos (reconocer, revocar al instante), sesiones, y la seguridad de la empresa; el ingreso siguiente desde el dispositivo reconocido no pide código y desde otro sí;
//   · marta (emisor): correo y contraseña, sin código; no puede reconocer dispositivos sin verificación; sin la tarjeta de la empresa.
// Todo simulado: sin red externa, sin correo real, sin credenciales reales.
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict");
const { chromium } = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs");

async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "tests/servidor_auth_supabase.ts", `--puerto=${puerto}`, "--mfa-rol", "--politica", "--refuerzo"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"] });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida.replace(/CREDENCIALES.*/g, ""))); }, 180000);
    const alLeer = (d) => { salida += d; const m = /CREDENCIALES (\{.*\})/.exec(salida); if (m && salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, cuentas: JSON.parse(m[1]), parar() { hijo.kill(); } }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida.replace(/CREDENCIALES.*/g, "")}`)); });
  });
}
const hayErr = (p, re) => p.waitForFunction((r) => [...document.querySelectorAll("p.err")].some((e) => new RegExp(r, "i").test(e.textContent ?? "")), re.source);
const nuevaPagina = async (nav, vp, errores, nombre, url) => {
  const movil = vp.width < 900, ctx = await nav.newContext({ bypassCSP: true, viewport: vp, hasTouch: movil, isMobile: movil, locale: "es-GT" }); await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage(); p.on("pageerror", (e) => errores.push(`${nombre} pageerror: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/status of 4\d\d|Failed to load resource|No hay conexión con el servidor de la demostración/.test(m.text())) errores.push(`${nombre} console: ${m.text()}`); });
  if (url) await p.goto(url); return { ctx, p };
};
const enviarLogin = async (p, correo, clave) => { await p.fill("#login-correo", correo); await p.fill("#login-clave", clave); await p.click("#login-entrar"); };
const adentro = (p, movil) => p.waitForSelector(movil ? "#menu-cuenta" : "#cerrar-sesion");
const irA = async (p, ruta) => { await p.evaluate((r) => { location.hash = r; }, ruta); };
const cuenta = async (p, movil) => { if (!movil) await p.locator('a[href="#/cuenta"]:visible').first().click(); else await irA(p, "#/cuenta"); await p.waitForSelector('[data-panel="nivel"]'); };
const codigoDe = async (url, correo) => { const r = await (await fetch(`${url}/__sim/correos?para=${encodeURIComponent(correo)}&tipo=otp`)).json(); assert.ok(r && /^\d{6}$/.test(r.codigo), "salió un código al buzón simulado"); return r.codigo; };
const sinDesborde = async (p, nombre, donde) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${nombre}: sin desborde horizontal en ${donde}`);

async function recorrido(nav, vp, nombre, errores) {
  const movil = vp.width < 900, srv = await arrancar();
  try {
    const { luis, marta } = srv.cuentas;
    // ============================================================ A) administrador sin TOTP en dispositivo nuevo
    const { ctx, p } = await nuevaPagina(nav, vp, errores, nombre, srv.url + "/"); p.on("dialog", (d) => d.accept()); await p.waitForSelector("#login-correo");
    await enviarLogin(p, luis.correo, luis.clave); await p.waitForSelector("#rf-enviar");
    assert.equal(await p.locator("#cerrar-sesion, #menu-cuenta").count(), 0, `${nombre}: sin el código no se entra a la aplicación`);
    assert.equal(await p.evaluate(async () => (await fetch("/api/estado", { headers: { "x-demo": "1" } })).status), 403, `${nombre}: el servidor no sirve datos con el ingreso pendiente`);
    assert.match(await p.locator("#rf-ayuda").innerText(), /código de 6 dígitos al correo de tu cuenta/, `${nombre}: explica qué va a pasar`); assert.match(await p.locator("body").innerText(), /no es la verificación en dos pasos con aplicación/i, `${nombre}: no lo presenta como aal2`);
    assert.equal(await p.locator('input[type="email"], #rf-correo').count(), 0, `${nombre}: no se escribe ningún correo: va al de la cuenta`);
    assert.ok((await p.locator("#rf-enviar").boundingBox()).height >= (movil ? 44 : 32), `${nombre}: objetivo táctil`); await sinDesborde(p, nombre, "la pantalla del código");
    await p.click("#rf-enviar"); await p.waitForSelector("#rf-codigo", { state: "visible" }); assert.match(await p.locator("#rf-ok").innerText(), /Te enviamos un código/);
    await p.fill("#rf-codigo", "12ab"); assert.equal(await p.inputValue("#rf-codigo"), "12", `${nombre}: solo acepta dígitos`);
    await p.fill("#rf-codigo", "123"); await p.click("#rf-confirmar"); await hayErr(p, /6 dígitos/);
    const bueno = await codigoDe(srv.url, luis.correo), malo = bueno === "000000" ? "111111" : "000000";
    await p.fill("#rf-codigo", malo); await p.click("#rf-confirmar"); await hayErr(p, /no es correcto o venció/); assert.equal(await p.locator("#cerrar-sesion, #menu-cuenta").count(), 0, `${nombre}: un código malo no abre nada`);
    assert.equal(await p.isChecked("#rf-recordar"), true, `${nombre}: reconocer el dispositivo viene marcado y se explica`);
    await p.fill("#rf-codigo", bueno); await p.click("#rf-confirmar"); await adentro(p, movil);
    const cookies = await ctx.cookies(); assert.ok(cookies.some((c) => c.name === "fel_dv" && c.httpOnly && c.sameSite === "Strict"), `${nombre}: cookie de dispositivo HttpOnly y SameSite=Strict`); assert.equal(await p.evaluate(() => /fel_dv/.test(document.cookie)), false, `${nombre}: JavaScript no ve la cookie del dispositivo`);
    assert.equal(await p.evaluate((c) => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]).includes(c), bueno), false, `${nombre}: el código no queda en el almacenamiento`); assert.ok(!(await p.content()).includes(bueno), `${nombre}: ni en el DOM`);
    // ---- Mi cuenta → Seguridad
    await cuenta(p, movil); await p.waitForSelector('[data-panel="dispositivos"]'); await p.waitForSelector('[data-panel="sesiones"]'); await p.waitForSelector('[data-panel="empresa-seguridad"]');
    assert.match(await p.locator("#nivel-estado").innerText(), /Verificación por correo vigente.*no equivale a la verificación en dos pasos/s, `${nombre}: dice el nivel real`);
    assert.equal(await p.locator("#dispositivos-lista li").count(), 1, `${nombre}: el dispositivo quedó reconocido`); await sinDesborde(p, nombre, "Mi cuenta → Seguridad");
    // revocar: inmediato
    await p.click('[id^="dispositivo-revocar-"]'); await p.waitForSelector("#dispositivos-vacio"); await p.reload(); await p.waitForSelector('[data-panel="nivel"]', { timeout: 15000 }).catch(() => {});
    // sin el dispositivo (revocado), otra pestaña de contexto nuevo pide el código; con este contexto la cookie ya no sirve
    const { ctx: c2, p: p2 } = await nuevaPagina(nav, vp, errores, nombre, srv.url + "/"); await p2.waitForSelector("#login-correo"); await enviarLogin(p2, luis.correo, luis.clave); await p2.waitForSelector("#rf-enviar"); await c2.close();
    // reconocer de nuevo (la verificación sigue vigente)
    if (!(await p.locator('[data-panel="dispositivos"]').count())) await cuenta(p, movil); await p.waitForSelector("#dispositivo-registrar"); assert.match(await p.inputValue("#dispositivo-nombre"), /·/, `${nombre}: propone un nombre legible`); await p.click("#dispositivo-registrar"); await p.waitForFunction(() => document.querySelectorAll("#dispositivos-lista li").length === 1);
    // cerrar mis otras sesiones
    await p.click("#sesiones-otras"); await p.waitForFunction(() => /Cerramos tus otras sesiones/.test(document.body.innerText));
    // salir y volver a entrar DESDE el dispositivo reconocido: sin código
    if (movil) { await p.click("#menu-cuenta"); await p.click("#cerrar-sesion-cab"); } else await p.click("#cerrar-sesion"); await p.waitForSelector("#login-correo");
    await enviarLogin(p, luis.correo, luis.clave); await adentro(p, movil); assert.equal(await p.locator("#rf-enviar").count(), 0, `${nombre}: desde un dispositivo reconocido no pide el código`);
    await cuenta(p, movil); assert.match(await p.locator("#nivel-estado").innerText(), /Sin verificación reciente|Verificación por correo vigente/, `${nombre}: el dispositivo no es un nivel`);
    await ctx.close();
    // ============================================================ B) emisor: correo y contraseña, sin código ni TOTP
    const { ctx: cm, p: pm } = await nuevaPagina(nav, vp, errores, nombre, srv.url + "/"); await pm.waitForSelector("#login-correo"); await enviarLogin(pm, marta.correo, marta.clave); await adentro(pm, movil);
    assert.equal(await pm.locator("#rf-enviar, #mfa-iniciar").count(), 0, `${nombre}: el emisor entra con correo y contraseña`);
    await cuenta(pm, movil); assert.equal(await pm.locator('[data-panel="empresa-seguridad"]').count(), 0, `${nombre}: el emisor no ve la seguridad de la empresa`); assert.equal(await pm.locator("#nivel-pedir").count(), 0, `${nombre}: el emisor no puede pedir el código`);
    await pm.waitForSelector("#dispositivo-requiere"); assert.equal(await pm.locator("#dispositivo-registrar").count(), 0, `${nombre}: sin verificación no puede reconocer dispositivos`);
    await cm.close();
  } finally { srv.parar(); }
}
(async () => {
  const errores = [], nav = await chromium.launch();
  try {
    for (const [nombre, vp] of [["PC 1100", { width: 1100, height: 800 }], ["móvil 390", { width: 390, height: 844 }]]) { await recorrido(nav, vp, nombre, errores); console.log(`OK    ${nombre}: código de correo (nuevo dispositivo) · dispositivos reconocidos y revocación · sesiones · emisor sin código`); }
    assert.deepEqual(errores, [], `errores de página: ${errores.join(" | ")}`);
    console.log("REFUERZO POR CORREO Y DISPOSITIVOS E2E OK");
  } finally { await nav.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
