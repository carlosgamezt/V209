// ARRANQUE (servidor local de la demostración, con el modo «supabase» ya recordado por el navegador): una sola solicitud de sesión + estado indispensable (/api/arranque) SIN la cabecera de personas, la primera página de «Emitidos» y los tipos
// en paralelo (una vez cada una), sin /api/sesion ni /api/estado; ruta y motivo registrados; sin sesión: respaldo al camino de siempre con motivo y SIN aviso «tu sesión terminó»; Nueva factura pide los catálogos al entrar (con la fecha y los tipos en paralelo).
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), pw = require("playwright"), { puertoLibre } = require("./puerto_libre.cjs");
(async () => {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  await new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => mal(new Error("sin arranque")), 120000); const f = (d) => { s += d; if (s.includes("Abre:")) { clearTimeout(t); ok(); } }; hijo.stdout.on("data", f); hijo.stderr.on("data", f); });
  const url = `http://127.0.0.1:${puerto}`, nav = await pw.chromium.launch();
  try {
    const c = await nav.newContext({ viewport: { width: 390, height: 780 }, serviceWorkers: "block" }); await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    const p0 = await c.newPage(); await p0.goto(url); await p0.waitForSelector("#login-usuario"); await p0.selectOption("#login-usuario", "ana"); await p0.fill("#login-clave", "demo1234"); await p0.click("#login-entrar"); await p0.waitForSelector(".cab-demo"); await p0.close();
    // 1) con sesión y modo recordado «supabase»
    const p = await c.newPage(); await p.addInitScript(() => { try { localStorage.setItem("nexa_fel_modo", "supabase"); } catch { /* */ } });
    const llamadas = []; p.on("request", (rq) => { if (/\/api\//.test(rq.url())) llamadas.push({ ruta: new URL(rq.url()).pathname + new URL(rq.url()).search, cab: rq.headers()["x-demo-usuario"] }); });
    await p.goto(url); await p.waitForSelector(".cab-demo"); await p.waitForLoadState("networkidle"); await new Promise((r) => setTimeout(r, 600));
    const rutas = llamadas.map((x) => x.ruta); const cuenta = (re) => rutas.filter((x) => re.test(x)).length;
    assert.equal(cuenta(/^\/api\/arranque$/), 1, `UNA solicitud de arranque: ${rutas}`); assert.equal(cuenta(/^\/api\/sesion/), 0, "sin /api/sesion"); assert.equal(cuenta(/^\/api\/estado/), 0, "sin /api/estado completo");
    assert.equal(cuenta(/categoria=emitidos/), 1, "la primera página de Emitidos, UNA vez (en paralelo)"); assert.equal(cuenta(/^\/api\/tipos-documento/), 1, "los tipos, UNA vez (en paralelo)"); assert.equal(cuenta(/categoria=pendientes/), 0, "pendientes NO se piden al abrir"); assert.equal(cuenta(/correo\/estado|fecha-emision/), 0, "correo y ventana de fechas NO se piden al abrir");
    assert.ok(llamadas.filter((x) => /^\/api\/arranque$|categoria=emitidos|^\/api\/tipos-documento/.test(x.ruta)).every((x) => !x.cab), "las solicitudes de ARRANQUE no llevan la cabecera de personas de la demostración (el servidor hospedado la rechaza)");
    const m = await p.evaluate(() => globalThis.__felArranque); assert.equal(m.ruta, "arranque"); assert.equal(m.motivo, "ok"); assert.ok(m.operativoMs > 0 && m.arranqueMs > 0 && m.solicitudes >= 3, `marcas: ${JSON.stringify(m)}`);
    assert.equal(await p.locator(".punto, .punto-av").count() >= 0, true);
    // 2) Nueva factura: los catálogos se piden al entrar (y la fecha y los tipos, en paralelo)
    llamadas.length = 0; await p.locator('a[href="#/nueva"] >> visible=true').first().click(); await p.waitForSelector("#guardar-certificar, #guardar"); await p.waitForLoadState("networkidle");
    const r2 = llamadas.map((x) => x.ruta); assert.ok(r2.includes("/api/estado"), `Nueva factura pide los catálogos: ${r2}`);
    // 2b) MEDICIÓN de la primera entrada y de las siguientes (sin sobrescribir), con etapas separadas; y la apertura desde el inicio de la navegación
    await p.waitForFunction(() => globalThis.__felArranque.nuevas.length >= 1); const A1 = await p.evaluate(() => JSON.parse(JSON.stringify(globalThis.__felArranque.nuevas)));
    assert.equal(A1.length, 1); assert.ok(A1[0].total > 0 && A1[0].cat > 0 && A1[0].render >= 0 && A1[0].toque === true, `primera entrada: ${JSON.stringify(A1[0])}`);
    await p.evaluate(() => { location.hash = "#/"; }); await p.waitForSelector(".cab-demo"); await p.locator('a[href="#/nueva"] >> visible=true').first().click(); await p.waitForSelector("#guardar-certificar, #guardar");
    await p.waitForFunction(() => globalThis.__felArranque.nuevas.length >= 2); const A2 = await p.evaluate(() => JSON.parse(JSON.stringify(globalThis.__felArranque.nuevas)));
    assert.equal(A2.length, 2); assert.deepEqual(A2[0], A1[0], "la primera entrada se CONSERVA (no se sobrescribe)"); assert.equal(A2[1].cat, 0, "la segunda entrada ya tiene los catálogos (0 ms de red)"); assert.ok(A2[1].cons >= 0 && A2[0].cons >= 0 && typeof A2[1].mod === "number" && typeof A2[1].render === "number", "cada entrada trae construcción, módulo y renderizado");
    const N = await p.evaluate(() => { const a = globalThis.__felArranque; return { tipo: a.navTipo, html: a.navHtmlMs, rec: a.recursosN, ini: a.appInicioMs, interactivo: a.navInteractivoMs }; });
    assert.ok(N.tipo && N.html >= 0 && N.rec > 0 && N.ini > 0 && N.interactivo > 0, `apertura desde la navegación: ${JSON.stringify(N)}`);
    await p.close();
    // 3) SIN sesión y con el modo recordado: respaldo al camino de siempre, con motivo, sin aviso de sesión terminada
    const c2 = await nav.newContext({ viewport: { width: 390, height: 780 }, serviceWorkers: "block" }); await c2.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    const q = await c2.newPage(); await q.addInitScript(() => { try { localStorage.setItem("nexa_fel_modo", "supabase"); } catch { /* */ } });
    await q.goto(url); await q.waitForSelector("#login-usuario"); const m2 = await q.evaluate(() => globalThis.__felArranque);
    assert.equal(m2.ruta, "sesion_estado"); assert.match(m2.motivo, /^respaldo_401_/, `motivo del respaldo: ${m2.motivo}`); assert.equal(await q.locator(".toast, [role=status]:has-text('sesión terminó')").count(), 0, "sin aviso «tu sesión terminó»");
    console.log("OK e2e_arranque: una solicitud de arranque sin cabecera de personas, Emitidos y tipos en paralelo, sin consultas secundarias, ruta y motivo registrados, respaldo limpio sin sesión y catálogos al entrar a Nueva factura");
  } finally { await nav.close(); hijo.kill(); }
})().catch((e) => { console.error(e); process.exit(1); });
