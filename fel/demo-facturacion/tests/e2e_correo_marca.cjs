// Logotipo de la empresa y gestión de destinatarios de prueba en el NAVEGADOR (teléfono 390 px y computadora 1100 px). Servidor real de la demostración (PostgreSQL en memoria con M-X y M-Z): nada sale a la red.
// Comprueba: tarjeta «Logotipo de la empresa» (Configuración → Empresa) con vista previa, subir PNG, reemplazar por JPEG, mensajes de error (SVG, demasiado grande, archivo falso rechazado por el servidor), quitar con confirmación,
// la imagen servida con ETag y 304, el logotipo en el espacio de marca de la vista previa del documento, solo lectura para quien no administra (emisora) y sin desbordes; y «Correo de facturas»: importar varios con resultado por
// elemento, historial de movimientos (quién y cuándo) y mensajes.
// Uso: node e2e_correo_marca.cjs   (FEL_E2E_NAVEGADOR=firefox|webkit para otro motor)
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), pw = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs");
const NAV = process.env.FEL_E2E_NAVEGADOR ?? "chromium", motor = pw[NAV];
async function arrancar() {
  if (process.env.FEL_DEMO_URL) return { url: process.env.FEL_DEMO_URL.replace(/\/$/, ""), parar() {} };   // contra una demostración ya servida (p. ej. la del navegador: navegador/pruebas/e2e_existentes.sh)
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida}`)); });
  });
}
const hasta = async (cond, msg) => { for (let i = 0; i < 80; i++) { if (await cond()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`tiempo agotado: ${msg}`); };
/** imagen real generada por el propio navegador (canvas): PNG, JPEG o WebP del tamaño pedido */
const imagen = (p, tipo, w, h, color) => p.evaluate(async ([t, w, h, c]) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d"); g.fillStyle = c; g.fillRect(0, 0, w, h); g.fillStyle = "#fff"; g.fillRect(w / 4, h / 4, w / 2, h / 2);
  const b = await new Promise((ok) => cv.toBlob(ok, t, 0.9)); const u = new Uint8Array(await b.arrayBuffer()); let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); }, [tipo, w, h, color]).then((b64) => Buffer.from(b64, "base64"));
(async () => {
  let srv = null; const nav = await motor.launch(), errores = [];   // un servidor NUEVO por tamaño de pantalla: cada vuelta parte de la base de ejemplo
  try {
    const ctx = async (w, h) => { const c = await nav.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900, ...(w < 900 && NAV !== "firefox" ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" })); const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`)); return { c, p }; };
    const entrar = async (p, u) => { await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", u); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo"); };
    const sinDesborde = async (p, donde) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde}: ${a} > ${v}`); };
    const PANEL = '[data-panel="logotipo"]';
    const adentro = async (p, sel, w, donde) => { const b = await p.locator(sel).first().boundingBox(); assert.ok(b && b.x >= 0 && b.x + b.width <= w + 0.5, `${donde}: ${sel} dentro del ancho (${JSON.stringify(b)})`); return b; };
    const cargado = (p, sel) => hasta(() => p.locator(sel).evaluate((i) => i.complete && i.naturalWidth > 0).catch(() => false), `la imagen ${sel} se descargó y decodificó`);

    for (const [w, h] of [[390, 780], [1100, 800]]) {
      srv = await arrancar(); const donde = `${w}px`, { p, c } = await ctx(w, h);
      // ---------- Ana (propietaria): sin logotipo → subir PNG → reemplazar por JPEG → errores → quitar
      await entrar(p, "ana"); await p.goto(srv.url + "/#/config"); await p.waitForSelector(PANEL);
      await hasta(async () => /Todavía no hay logotipo/.test(await p.locator(PANEL).innerText()), "estado inicial sin logotipo"); assert.equal(await p.locator("#logo-actual").count(), 0); assert.equal(await p.locator("#logo-quitar").count(), 0, "sin logotipo no hay «Quitar»");
      const bElegir = await adentro(p, "#logo-elegir", w, donde); assert.ok(bElegir.height >= 44, `${donde}: «Elegir imagen» táctil (${bElegir.height})`); assert.match(await p.locator(PANEL).innerText(), /SVG/, "explica que no se admite SVG"); await sinDesborde(p, `Configuración → Empresa ${donde}`);
      // errores que la pantalla adelanta
      await p.setInputFiles("#logo-archivo", { name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><script>alert(1)</script></svg>') });
      assert.match(await p.locator(`${PANEL} .err`).innerText(), /No se admiten archivos SVG/, `${donde}: SVG`); assert.equal(await p.locator("#logo-guardar").count(), 0);
      await p.setInputFiles("#logo-archivo", { name: "enorme.png", mimeType: "image/png", buffer: Buffer.alloc(300_000, 1) }); assert.match(await p.locator(`${PANEL} .err`).innerText(), /máximo es 256 KB/, `${donde}: tamaño`); assert.equal(await p.locator("#logo-guardar").count(), 0);
      await p.setInputFiles("#logo-archivo", { name: "doc.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 " + "x".repeat(100)) }); assert.match(await p.locator(`${PANEL} .err`).innerText(), /PNG, JPEG o WebP/, `${donde}: tipo`);
      // un archivo que dice ser PNG pero no lo es: la pantalla lo deja pasar y el SERVIDOR lo rechaza con su mensaje
      await p.setInputFiles("#logo-archivo", { name: "falso.png", mimeType: "image/png", buffer: Buffer.from("esto no es una imagen ".repeat(20)) }); await p.waitForSelector("#logo-guardar"); await p.click("#logo-guardar"); await hasta(async () => /no es una imagen PNG, JPEG o WebP/.test(await p.locator(`${PANEL} .err`).innerText()), `${donde}: el servidor rechaza el archivo falso`);
      assert.equal(await p.locator("#logo-actual").count(), 0, "no se guardó nada");
      // subir un PNG real: vista previa del archivo elegido, luego guardar
      const png = await imagen(p, "image/png", 64, 48, "#4654F5"); await p.setInputFiles("#logo-archivo", { name: "mi-logo.png", mimeType: "image/png", buffer: png }); await p.waitForSelector("#logo-nuevo"); await cargado(p, "#logo-nuevo"); assert.match(await p.locator(PANEL).innerText(), /Nuevo: mi-logo\.png/);
      assert.equal(await p.locator(`${PANEL} .err`).innerText(), "", "se limpia el error anterior"); await sinDesborde(p, `vista previa del archivo ${donde}`); await p.click("#logo-guardar"); await p.waitForSelector("#toasts >> text=Logotipo guardado");
      await p.waitForSelector("#logo-actual"); await cargado(p, "#logo-actual"); const src1 = await p.locator("#logo-actual").getAttribute("src"); assert.match(src1, /^\/api\/empresa\/logotipo\?v=[0-9a-f]{64}$/, `${donde}: la dirección lleva el hash`);
      assert.match(await p.locator(`${PANEL} .logo-datos`).innerText(), /PNG · 64×48 px · .+ · versión 1/); assert.equal(await p.locator("#logo-nuevo").count(), 0); assert.equal(await p.locator("#logo-quitar").count(), 1); assert.equal(await p.locator("#logo-elegir").innerText(), "Reemplazar logotipo");
      await adentro(p, "#logo-actual", w, donde); await sinDesborde(p, `con logotipo ${donde}`);
      // la imagen se sirve con ETag y 304 (el navegador valida sin descargar de nuevo)
      const cab = await p.evaluate(async (u) => { const r = await fetch(u); const et = r.headers.get("etag"); const r2 = await fetch(u, { headers: { "if-none-match": et }, cache: "no-store" }); return { et, cc: r.headers.get("cache-control"), tipo: r.headers.get("content-type"), nosniff: r.headers.get("x-content-type-options"), status2: r2.status, len2: (await r2.arrayBuffer()).byteLength }; }, src1);
      assert.equal(cab.tipo, "image/png"); assert.match(cab.et, /^"[0-9a-f]{64}"$/); assert.equal(cab.cc, "private, max-age=31536000, immutable"); assert.equal(cab.nosniff, "nosniff"); assert.equal(cab.status2, 304); assert.equal(cab.len2, 0, `${donde}: el 304 no trae cuerpo`);
      // reemplazar por un JPEG (versión 2, otro hash) y cancelar una selección
      const jpg = await imagen(p, "image/jpeg", 80, 60, "#B35208"); await p.setInputFiles("#logo-archivo", { name: "otro.jpg", mimeType: "image/jpeg", buffer: jpg }); await p.waitForSelector("#logo-nuevo"); await p.click("#logo-cancelar"); assert.equal(await p.locator("#logo-nuevo").count(), 0, "cancelar descarta la selección"); assert.equal(await p.locator("#logo-actual").getAttribute("src"), src1, "sigue el logotipo anterior");
      await p.setInputFiles("#logo-archivo", { name: "otro.jpg", mimeType: "image/jpeg", buffer: jpg }); await p.waitForSelector("#logo-guardar"); await p.click("#logo-guardar"); await p.waitForSelector("#toasts >> text=Logotipo guardado"); await hasta(async () => /JPEG · 80×60 px · .+ · versión 2/.test(await p.locator(`${PANEL} .logo-datos`).innerText()), `${donde}: versión 2`);
      const src2 = await p.locator("#logo-actual").getAttribute("src"); assert.notEqual(src2, src1, "otro hash"); await cargado(p, "#logo-actual");
      // el mismo archivo otra vez: sin cambios
      await p.setInputFiles("#logo-archivo", { name: "otro.jpg", mimeType: "image/jpeg", buffer: jpg }); await p.waitForSelector("#logo-guardar"); await p.click("#logo-guardar"); await p.waitForSelector("#toasts >> text=/mismo logotipo|Logotipo guardado/");
      // vista previa del documento: el espacio de marca ya existente muestra el logotipo de la empresa
      await p.goto(srv.url + "/#/nueva"); await p.waitForSelector("#mi-previa"); await p.click("#mi-previa"); await p.waitForSelector('[data-vista="previa"] .pp-logo'); await hasta(async () => (await p.locator(".pp-logo.pp-logo-img img").count()) === 1, `${donde}: la vista previa usa el logotipo`);
      await cargado(p, ".pp-logo.pp-logo-img img"); assert.equal(await p.locator(".pp-logo.pp-logo-img img").getAttribute("src"), src2); assert.equal(await p.locator(".pp-logo.pp-logo-img img").getAttribute("alt"), "", "decorativa: el nombre de la empresa va al lado");
      const bl = await p.locator(".pp-logo").boundingBox(); assert.ok(bl.width <= 49 && bl.height <= 49, `${donde}: el espacio de marca no crece (${bl.width}×${bl.height})`); assert.match(await p.locator('[data-vista="previa"]').innerText(), /SIN VALOR FISCAL|SIMULADO/, "el rótulo fiscal de la hoja no cambia"); await sinDesborde(p, `vista previa ${donde}`); await p.keyboard.press("Escape"); await p.waitForSelector('[data-vista="previa"]', { state: "detached" });
      // quitar con confirmación
      await p.goto(srv.url + "/#/config"); await p.waitForSelector("#logo-quitar"); await p.click("#logo-quitar"); await p.waitForSelector("#logo-quitar-ok"); await p.click("#logo-quitar-cancelar"); await p.waitForSelector("#logo-quitar-ok", { state: "detached" }); assert.equal(await p.locator("#logo-actual").count(), 1, "cancelar no quita");
      await p.click("#logo-quitar"); await p.click("#logo-quitar-ok"); await p.waitForSelector("#toasts >> text=Logotipo quitado"); await hasta(async () => (await p.locator("#logo-actual").count()) === 0, `${donde}: sin logotipo`); assert.match(await p.locator(PANEL).innerText(), /Todavía no hay logotipo/);
      const est = await p.evaluate(async () => (await fetch("/api/empresa/logotipo", { headers: { "x-demo": "1" } })).status); assert.equal(est, 404, "la imagen ya no se sirve");
      await p.goto(srv.url + "/#/nueva"); await p.waitForSelector("#mi-previa"); await p.click("#mi-previa"); await p.waitForSelector('[data-vista="previa"] .pp-logo'); await p.waitForTimeout(300); assert.equal(await p.locator(".pp-logo.pp-logo-img").count(), 0, "la vista previa vuelve a la «N»"); assert.equal((await p.locator(".pp-logo").innerText()).trim(), "N"); await p.keyboard.press("Escape");
      await c.close();

      // ---------- Marta (emisora): ve el logotipo pero no administra (sin botones), y el servidor lo confirma
      { const a = await ctx(w, h); await entrar(a.p, "luis");   // Luis (administrador): el límite de cambios es por persona y Ana ya hizo varios en este minuto
         await a.p.goto(srv.url + "/#/config"); await a.p.waitForSelector(PANEL); await a.p.setInputFiles("#logo-archivo", { name: "mi-logo.png", mimeType: "image/png", buffer: png }); await a.p.waitForSelector("#logo-guardar"); await a.p.click("#logo-guardar"); await a.p.waitForSelector("#logo-actual"); await a.c.close();
        const m = await ctx(w, h); await entrar(m.p, "marta"); await m.p.goto(srv.url + "/#/config"); await m.p.waitForSelector(PANEL); await hasta(async () => (await m.p.locator("#logo-actual").count()) === 1, "marta ve el logotipo"); await cargado(m.p, "#logo-actual");
        for (const id of ["#logo-elegir", "#logo-quitar", "#logo-guardar", "#logo-archivo"]) assert.equal(await m.p.locator(id).count(), 0, `${donde}: marta no tiene ${id}`); assert.match(await m.p.locator(PANEL).innerText(), /Solo el propietario y los administradores/);
        const r = await m.p.evaluate(async () => { const f = await fetch("/api/empresa/logotipo", { method: "POST", headers: { "x-demo": "1", "content-type": "image/png" }, body: new Uint8Array(100) }); const q = await fetch("/api/empresa/logotipo/quitar", { method: "POST", headers: { "x-demo": "1", "content-type": "application/json" }, body: "{}" }); return [f.status, q.status]; });
        assert.deepEqual(r, [403, 403], `${donde}: el servidor también lo niega`); await sinDesborde(m.p, `marta ${donde}`); await m.c.close();
        const a2 = await ctx(w, h); await entrar(a2.p, "luis"); await a2.p.goto(srv.url + "/#/config"); await a2.p.waitForSelector("#logo-quitar"); await a2.p.click("#logo-quitar"); await a2.p.click("#logo-quitar-ok"); await a2.p.waitForSelector("#toasts >> text=Logotipo quitado"); await a2.c.close(); }

      // ---------- Ana: Correo de facturas → importar varios, resultado por elemento y movimientos
      { const { p: q, c: cc } = await ctx(w, h); await entrar(q, "ana"); await q.goto(srv.url + "/#/config"); await q.waitForSelector('[data-tab="correo"]'); await q.click('[data-tab="correo"]'); await q.waitForSelector('[data-panel="destinatarios-prueba"]');
        const PD = '[data-panel="destinatarios-prueba"]'; await adentro(q, "#dest-prueba-importar", w, donde); const bi = await adentro(q, "#dest-prueba-importar-ok", w, donde); assert.ok(bi.height >= 38, `${donde}: «Importar lista» táctil`);
        await q.click("#dest-prueba-importar-ok"); assert.match(await q.locator(`[data-panel="correo-config"] > .err`).innerText(), /Pega al menos un correo/, `${donde}: lista vacía`);
        await q.fill("#dest-prueba-importar", "persona.uno@gmail.com\npersona_dos@outlook.com; Pepe Yahoo <persona-tres@yahoo.com>\n@mi-empresa-ejemplo.com.gt\nmalo\npersona.uno@gmail.com\nuno@x.com, dos@x.com"); await q.click("#dest-prueba-importar-ok");
        await q.waitForSelector("#dest-prueba-resumen"); await q.waitForSelector('#toasts >> text=/destinatario\\(s\\) agregado\\(s\\)/'); assert.equal(await q.locator("#dest-prueba-resumen li[data-ok=true]").count(), 6, `${donde}: seis agregados`); assert.equal(await q.locator("#dest-prueba-resumen li[data-ok=false]").count(), 1, "uno rechazado (malo)");
        assert.match(await q.locator("#dest-prueba-resumen li[data-ok=false]").innerText(), /malo: No es un correo válido/); assert.equal(await q.locator(".cdp-fila").count(), 6); assert.match(await q.locator(PD).innerText(), /6 de 50/); await sinDesborde(q, `importar ${donde}`);
        await q.fill("#dest-prueba-importar", "persona.uno@gmail.com"); await q.click("#dest-prueba-importar-ok"); await hasta(async () => /ya está en la lista/.test(await q.locator("#dest-prueba-resumen").innerText().catch(() => "")), `${donde}: motivo del duplicado`);
        // movimientos (auditoría visible): se abre bajo demanda y muestra quién y cuándo, incluso lo quitado
        await q.locator('[aria-label="Quitar uno@x.com"]').click(); await q.waitForSelector('[data-destinatario="uno@x.com"]', { state: "detached" });
        await q.locator("#dest-prueba-historial summary").click(); await q.waitForSelector("#dest-prueba-historial .cdp-hist li"); assert.equal(await q.locator("#dest-prueba-historial .cdp-hist li").count(), 6, `${donde}: seis filas: cinco activas y la quitada`);
        const quitado = q.locator('#dest-prueba-historial li[data-activo="false"]'); assert.equal(await quitado.count(), 1); assert.match(await quitado.innerText(), /uno@x\.com[\s\S]*Agregado por .+ · [\s\S]*Quitado por .+ · /, `${donde}: quién y cuándo`);
        assert.match(await q.locator("#dest-prueba-historial").innerText(), /Agregado por \S+@\S+/, "sin perfil aún: aparece el correo de acceso de quien lo agregó"); await sinDesborde(q, `movimientos ${donde}`);
        await q.fill("#dest-prueba-nuevo", "otro@gmail.com"); await q.click("#dest-prueba-agregar"); await q.waitForSelector('[data-destinatario="otro@gmail.com"]'); await hasta(async () => (await q.locator("#dest-prueba-historial .cdp-hist li").count()) === 7, `${donde}: el historial se actualiza tras un cambio`);
        // el texto pegado de más de 100 elementos: mensaje claro
        await q.fill("#dest-prueba-importar", Array.from({ length: 101 }, (_, i) => `m${i}@lote.test`).join("\n")); await q.click("#dest-prueba-importar-ok"); await hasta(async () => /hasta 100 a la vez/.test(await q.locator(`[data-panel="correo-config"] > .err`).innerText()), `${donde}: más de 100`);
        await cc.close(); }
      srv.parar(); srv = null;
    }
    assert.deepEqual(errores, [], "sin errores de página: " + errores.join("; "));
    console.log(`CORREO MARCA E2E OK (${NAV})`);
  } finally { await nav.close(); if (srv) srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
