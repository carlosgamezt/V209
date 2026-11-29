// W6 · Recorrido de NAVEGADOR (Playwright, PC 1100 y móvil 390) del acceso por Supabase Auth: login → MFA TOTP → factura mínima → logout, contra el servidor local con el GoTrue SIMULADO (tests/servidor_auth_supabase.ts).
// Comprueba además: mensaje genérico de contraseña mala (existe o no la cuenta), cookies HttpOnly+Secure+SameSite=Strict que JavaScript no ve, ningún token en el almacenamiento del navegador, el estado «código pendiente»
// tras recargar, aislamiento entre empresas, y que tras cerrar sesión el access token (aún vigente) y el refresh token ya no sirven. Todo simulado: sin red externa, sin credenciales reales.
// Uso: node e2e_auth_supabase.cjs   (FEL_DEMO_URL no aplica: este e2e necesita las credenciales ficticias que imprime su propio servidor)
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), crypto = require("crypto");
const { chromium } = require("playwright");
const { esperarNueva, elegirReceptor } = require("./ayudas_nueva.cjs");
const { puertoLibre } = require("./puerto_libre.cjs");

// TOTP (RFC 6238; SHA-1, 6 dígitos, 30 s) para la semilla ficticia del servidor de pruebas
const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const deBase32 = (s) => { let bits = 0, v = 0; const o = []; for (const c of s) { v = (v << 5) | ALFABETO.indexOf(c); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const totp = (semilla, ms = Date.now()) => { const t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Math.floor(ms / 30000))); const h = crypto.createHmac("sha1", deBase32(semilla)).update(t).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, "0"); };

async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "tests/servidor_auth_supabase.ts", `--puerto=${puerto}`, ...(process.env.FEL_E2E_HTTP ? ["--http"] : [])], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"] });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida.replace(/CREDENCIALES.*/g, ""))); }, 180000);
    const alLeer = (d) => { salida += d; const m = /CREDENCIALES (\{.*\})/.exec(salida); if (m && salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, cuentas: JSON.parse(m[1]), parar() { hijo.kill(); }, salida: () => salida }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida.replace(/CREDENCIALES.*/g, "")}`)); });
  });
}
const textoErr = (p) => p.locator("p.err").first().innerText();

async function recorrido(nav, srv, vp, nombre, errores) {
  const ana = srv.cuentas.ana, sofia = srv.cuentas.sofia, movil = vp.width < 900;
  const ctx = await nav.newContext({ bypassCSP: true, viewport: vp, hasTouch: movil, isMobile: movil, locale: "es-GT" }); await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage(); p.on("pageerror", (e) => errores.push(`${nombre} pageerror: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/status of 40[13]|Failed to load resource|No hay conexión con el servidor de la demostración/.test(m.text())) errores.push(`${nombre} console: ${m.text()}`); });
  const enviar = async (correo, clave) => { await p.fill("#login-correo", correo); await p.fill("#login-clave", clave); await p.click("#login-entrar"); };

  // ---- pantalla de acceso: correo + contraseña (sin selector de personas ni contraseña pública de la demostración)
  await p.goto(srv.url + "/"); await p.waitForSelector("#login-correo");
  assert.equal(await p.locator("#login-usuario").count(), 0, `${nombre}: sin selector de personas`); assert.equal(await p.locator(".login-demo").count(), 0, `${nombre}: sin la nota de contraseñas de la demostración`); assert.equal(await p.locator("#login-recordar").count(), 0);
  assert.doesNotMatch(await p.locator("body").innerText(), /demo1234|Actuar como/);
  assert.equal(await p.locator("#login-codigo").isVisible(), false, `${nombre}: el código no se pide antes de la contraseña`);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${nombre}: sin desborde horizontal en el acceso`);
  assert.ok((await p.locator("#login-entrar").boundingBox()).height >= (movil ? 44 : 32), `${nombre}: objetivo táctil del botón`);
  // contraseña mala y cuenta inexistente: el MISMO mensaje genérico
  await enviar(ana.correo, "contrasena-mala-0123"); await p.waitForFunction(() => document.querySelector("p.err")?.textContent.trim().length > 0); const m1 = await textoErr(p);
  await enviar("nadie@demo.example", "contrasena-mala-0123"); await p.waitForFunction((t) => document.querySelector("p.err").textContent.trim() === t, m1); const m2 = await textoErr(p);
  assert.equal(m1, "Correo o contraseña incorrectos."); assert.equal(m1, m2, `${nombre}: no revela si la cuenta existe`);
  assert.deepEqual((await ctx.cookies()).filter((c) => /^fel_/.test(c.name)), [], `${nombre}: ninguna cookie tras un fallo`);
  // contraseña correcta → paso del código (la cuenta de Ana tiene TOTP)
  await enviar(ana.correo, ana.clave); await p.waitForSelector("#login-codigo", { state: "visible" });
  assert.equal(await p.locator("#login-clave").isVisible(), false, `${nombre}: la contraseña ya no se pide`);
  assert.equal(await p.locator("#login-entrar").isVisible(), true);
  // código incorrecto
  const bueno = totp(ana.semilla), malo = bueno === "123456" ? "654321" : "123456";
  await p.fill("#login-codigo", malo); await p.click("#login-entrar"); await p.waitForFunction(() => /código no es correcto/i.test(document.querySelector("p.err")?.textContent ?? "")); assert.equal(await p.locator("#login-codigo").isVisible(), true);
  // recargar con el código pendiente: la pantalla vuelve al paso del código (el servidor lo sabe, no el navegador)
  await p.reload(); await p.waitForSelector("#login-codigo", { state: "visible" }); assert.equal(await p.locator("#login-clave").isVisible(), false);
  assert.equal((await p.evaluate(async () => (await fetch("/api/estado", { headers: { "x-demo": "1" } })).status)), 401, `${nombre}: con aal1 la aplicación no sirve datos`);
  // código correcto → dentro
  await p.fill("#login-codigo", totp(ana.semilla)); await p.click("#login-entrar"); await p.waitForSelector("#login-correo", { state: "hidden", timeout: 30000 }); await p.waitForSelector(".banda-simulado"); await p.waitForSelector(movil ? "#menu-cuenta" : "#cerrar-sesion");
  assert.equal((await p.locator(".avatar").first().innerText()).trim(), "AT", `${nombre}: la persona de la sesión es Ana Torres (iniciales en el avatar)`);

  // ---- cookies y almacenamiento: tokens solo en cookies HttpOnly+Secure+SameSite=Strict
  const ck = await ctx.cookies(), at = ck.find((c) => c.name === "fel_at"), rt = ck.find((c) => c.name === "fel_rt");
  assert.ok(at && rt, `${nombre}: cookies de acceso y refresco`); assert.ok(!ck.some((c) => c.name === "fel_sid"), "sin cookie propia");
  for (const c of [at, rt]) { assert.equal(c.httpOnly, true, `${c.name} HttpOnly`); assert.equal(c.secure, true, `${c.name} Secure`); assert.equal(c.sameSite, "Strict", `${c.name} SameSite=Strict`); assert.equal(c.path, "/"); }
  assert.equal(await p.evaluate(() => document.cookie), "", `${nombre}: JavaScript no ve ninguna cookie`);
  const alm = await p.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])); assert.ok(!alm.includes("eyJ") && !alm.includes(rt.value) && !alm.includes(at.value), `${nombre}: sin tokens en el almacenamiento del navegador`);
  assert.ok(!(await p.content()).includes(rt.value), "el refresh token no está en el DOM");

  // ---- factura mínima (borrador) a nombre de la persona y de SU empresa
  await p.goto(srv.url + "/#/nueva"); await esperarNueva(p); await elegirReceptor(p); await p.selectOption('select[aria-label="Establecimiento"]', { index: 1 });
  await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.fill('.hoja-item [aria-label="Descripción"]', `Servicio W6 ${nombre}`); await p.fill('.hoja-item [aria-label="Precio unitario (Q)"]', "125.50"); await p.click("#ed-guardar"); await p.waitForSelector(".hoja-item", { state: "detached" });
  await p.getByRole("button", { name: /Guardar borrador/ }).click(); await p.waitForSelector("#toasts >> text=/guardad/i");
  const docs = await p.evaluate(async () => (await (await fetch("/api/documentos", { headers: { "x-demo": "1" } })).json()));
  assert.ok(Array.isArray(docs) && docs.length >= 1, `${nombre}: el borrador quedó guardado`);
  const est = await p.evaluate(async () => (await (await fetch("/api/estado", { headers: { "x-demo": "1" } })).json()));
  assert.equal(est.usuario.nombre, "Ana Torres"); assert.match(est.empresa.nombre, /^Empresa Demo/); assert.equal(est.authSupabase, true);
  assert.equal(est.usuarios.length, 0, "el servidor no lista personas con Supabase Auth");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${nombre}: sin desborde horizontal en Nuevo documento`);
  // el selector de personas no existe y el servidor rechaza la cabecera aunque alguien la mande
  assert.equal(await p.locator('select[aria-label="Actuar como"], select[aria-label="Persona de la demostración"]').count(), 0);
  assert.equal(await p.evaluate(async () => (await fetch("/api/estado", { headers: { "x-demo": "1", "x-demo-usuario": "maestro" } })).status), 400);
  // «Mi cuenta» con Supabase Auth: es la de la cuenta de Auth (verificación en dos pasos y contraseña de Auth), no el cambio de contraseña propio de la demostración (se prueba en e2e_auth_cuentas.cjs)
  if (!movil) assert.ok(await p.locator('a[href="#/cuenta"]:visible').count() >= 1, `${nombre}: «Mi cuenta» existe (W6 cuentas)`);

  // ---- aislamiento entre empresas: otra persona, otro contexto, otra empresa
  const ctx2 = await nav.newContext({ bypassCSP: true, viewport: vp, locale: "es-GT" }); await ctx2.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort()); const q = await ctx2.newPage();
  await q.goto(srv.url + "/"); await q.fill("#login-correo", sofia.correo); await q.fill("#login-clave", sofia.clave); await q.click("#login-entrar"); await q.waitForSelector("#login-correo", { state: "hidden", timeout: 30000 }); await q.waitForSelector(".banda-simulado");
  const estB = await q.evaluate(async () => (await (await fetch("/api/estado", { headers: { "x-demo": "1" } })).json())); assert.match(estB.empresa.nombre, /^Servicios Aguilar/); assert.ok(!JSON.stringify(estB).includes("Empresa Demo"), "la persona de otra empresa no ve datos de la primera");
  const docsB = await q.evaluate(async () => (await (await fetch("/api/documentos", { headers: { "x-demo": "1" } })).json())); assert.ok(!docsB.some((d) => docs.some((x) => x.id === d.id)), `${nombre}: los documentos de una empresa no aparecen en la otra`);
  await ctx2.close();

  // ---- cerrar sesión: vuelve a la pantalla de acceso, borra las cookies y revoca (el token aún vigente deja de servir)
  const viejas = `fel_at=${at.value}; fel_rt=${rt.value}`;
  assert.equal((await fetch(srv.url + "/api/estado", { headers: { cookie: viejas, host: new URL(srv.url).host } })).status, 200, "antes de cerrar, las cookies sirven");
  if (await p.locator("#cerrar-sesion").isVisible()) await p.click("#cerrar-sesion"); else { await p.click("#menu-cuenta"); await p.click("#cerrar-sesion-cab"); }
  await p.waitForSelector("#login-correo");
  assert.deepEqual((await ctx.cookies()).filter((c) => /^fel_/.test(c.name)), [], `${nombre}: cookies borradas`);
  assert.equal(await p.evaluate(async () => (await fetch("/api/estado", { headers: { "x-demo": "1" } })).status), 401, `${nombre}: sin sesión no hay datos`);
  const rep = await fetch(srv.url + "/api/estado", { headers: { cookie: viejas } }); assert.equal(rep.status, 401, `${nombre}: el access token (aún sin vencer) y el refresh token ya no sirven`); assert.equal((await rep.json()).codigo, "no_sesion");
  await p.goBack().catch(() => {}); await p.goto(srv.url + "/#/"); await p.waitForSelector("#login-correo"); assert.equal(await p.locator(".banda-simulado").count() > 0 && await p.locator("#cerrar-sesion").count() > 0, false, `${nombre}: tras cerrar sesión no se muestra la aplicación`);
  await ctx.close();
}

(async () => {
  const srv = await arrancar(), errores = [], nav = await chromium.launch();
  try {
    for (const [nombre, vp] of [["PC 1100", { width: 1100, height: 800 }], ["móvil 390", { width: 390, height: 844 }]]) { await recorrido(nav, srv, vp, nombre, errores); console.log(`OK    ${nombre}: login → MFA → factura mínima → logout`); }
    // ningún secreto en el registro del servidor
    const reg = srv.salida().replace(/CREDENCIALES.*/g, ""); for (const k of Object.values(srv.cuentas)) { assert.ok(!reg.includes(k.clave), "una contraseña apareció en el registro del servidor"); if (k.semilla) assert.ok(!reg.includes(k.semilla), "una semilla apareció en el registro"); }
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\./.test(reg), "un token apareció en el registro del servidor");
    assert.deepEqual(errores, [], `errores de página: ${errores.join(" | ")}`);
    console.log("ACCESO POR SUPABASE AUTH E2E OK");
  } finally { await nav.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
