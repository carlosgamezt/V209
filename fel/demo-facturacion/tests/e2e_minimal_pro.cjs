// Rediseño «Minimal Pro» de Nueva factura y Agregar ítem (referencias en fel/docs/diseno/referencias-minimal-pro/): estructura, compactación y que nada se superponga ni se salga de la pantalla
// (320 a 1440 px; nombres largos, descripciones largas, muchos ítems, importes grandes, teclado simulado, barra inferior). Servidor real + PGlite, simulado y local. Uso: node tests/e2e_minimal_pro.cjs
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), pw = require("playwright");
const { puertoLibre } = require("./puerto_libre.cjs"); const { esperarNueva, elegirTipo, ID, NOMBRE, cerrarEditorItem } = require("./ayudas_nueva.cjs");
async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("no arrancó:\n" + s)); }, 120000);
    const f = (d) => { s += d; if (s.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } }; hijo.stdout.on("data", f); hijo.stderr.on("data", f); hijo.on("exit", (c) => { if (c) mal(new Error(`servidor terminó ${c}\n${s}`)); }); });
}
const json = (r, o) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(o) });
const NIT_NOMBRE = "Corporación Distribuidora Centroamericana de Materiales de Construcción, Ferretería y Servicios Industriales Sociedad Anónima";
const DESC_LARGA = "Tubo PVC presión 1/2 pulgada, norma ASTM, varilla de 6 metros, uso hidráulico residencial e industrial con certificación";
(async () => {
  const srv = await arrancar(), nav = await pw.chromium.launch(), errores = [];
  try {
    for (const w of [320, 360, 390, 412, 768, 1024, 1440]) {
      const movil = w < 900, donde = `${w}px`; console.log("ancho", w);
      const c = await nav.newContext({ viewport: { width: w, height: movil ? 800 : 900 }, hasTouch: movil, ...(movil ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
      const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`));
      await p.route("**/api/digifact/estado", (r) => json(r, { habilitado: true, certificacion: true, consultaNit: false, consultaCui: false, correoDigifact: { habilitado: true, ambiente: "TEST" }, ambiente: "TEST", produccion: "bloqueada", anulacion: "cerrada", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: "persistente", empresaConCanal: true, ciclo: true }));
      await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");
      const sinDesborde = async (d) => { const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `${donde}: desborde horizontal en ${d}: ${a} > ${v}`); };
      const nueva = async () => { await p.goto(srv.url + "/#/"); await p.waitForSelector(".cab-demo"); await p.goto(srv.url + "/#/nueva"); await esperarNueva(p); };
      const anadir = async (desc, cant, precio) => { await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.fill('[data-campo="descripcion"]', desc); await p.fill('[data-campo="cantidad"]', cant); await p.fill('[data-campo="precio_unitario"]', precio); await p.click("#ed-guardar"); await p.waitForSelector(".hoja-item", { state: "detached" }); };
      const caja = (sel) => p.locator(sel).first().boundingBox();

      // ---- 1) estructura: una sola «Vista previa», sin «Cambiar», casilla de correo compacta, «ÍTEMS (n)» con «+ Agregar», escaneo y buscador, resumen con total y acciones agrupadas
      await nueva(); await elegirTipo(p, "CF");
      assert.equal(await p.locator("#previa-titulo").count(), 0, `${donde}: sin «Vista previa» duplicada en la cabecera`); assert.equal(await p.locator("#mi-previa").count(), 1, `${donde}: una sola «Vista previa»`);
      assert.equal(await p.locator("#receptor-cambiar").count(), 0, `${donde}: sin botón «Cambiar»`); assert.equal(await p.locator("#mi-volver").isHidden(), true, `${donde}: el regreso a documentos vive en el menú «…», sin fila adicional`);
      assert.equal(await p.locator("#correo-fac").isVisible(), true, `${donde}: casilla de correo`); assert.ok((await caja("#correo-fac")).height <= 52, `${donde}: la casilla de correo es compacta`); assert.equal(await p.locator("#correo-fac-texto").isHidden(), true, `${donde}: el destinatario aparece solo al marcarla`);
      assert.match(await p.locator("#items-titulo").innerText(), /^ÍTEMS \(0\)$/, `${donde}: contador de ítems`); assert.equal(await p.locator("#escanear-codigo").isVisible(), true, `${donde}: campo de escaneo visible`); assert.equal(await p.locator("#buscar-concepto").isVisible(), true, `${donde}: buscador de productos`);
      assert.equal(await p.locator("#agregar-item").count(), 1, `${donde}: un solo «Agregar»`); const [t0, a0] = [await caja("#items-titulo"), await caja("#agregar-item")]; assert.ok(Math.abs(t0.y + t0.height / 2 - (a0.y + a0.height / 2)) < 14, `${donde}: «+ Agregar» en la fila del encabezado`);
      // campos de 40–48 px, táctiles
      for (const sel of [ID, NOMBRE, "#escanear-codigo", "#buscar-concepto", ".sv", ".fv"]) { const b = await caja(sel); assert.ok(b.height >= 40 && b.height <= 52, `${donde}: altura de ${sel} = ${Math.round(b.height)} px`); }
      const [est, fec] = [await caja(".sv"), await caja(".fv")]; if (w >= 320) assert.ok(w <= 340 ? fec.y >= est.y + est.height - 2 : Math.abs(est.y - fec.y) < 2, `${donde}: establecimiento y fecha ${w <= 340 ? "apilados a 320 px (no caben en una fila sin recortar)" : "en una sola fila"}`);
      await sinDesborde("estructura");

      // ---- 2) nombre largo: una línea al inicio, crece, sin desplazamiento horizontal ni recorte
      await nueva(); await elegirTipo(p, "NIT"); await p.fill(ID, "9876543-2"); await p.waitForSelector(NOMBRE);
      const h1 = (await caja(NOMBRE)).height; assert.ok(h1 <= 50, `${donde}: el nombre vacío mide una línea (${Math.round(h1)} px)`);
      await p.fill(NOMBRE, NIT_NOMBRE); await p.locator(NOMBRE).blur(); const nb = await p.locator(NOMBRE).evaluate((e) => ({ h: e.getBoundingClientRect().height, sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight }));
      assert.ok(nb.h > h1 + 15, `${donde}: el nombre largo hace crecer el campo (${Math.round(h1)} → ${Math.round(nb.h)} px)`); assert.ok(nb.sw <= nb.cw + 1, `${donde}: sin desplazamiento horizontal en el nombre`); assert.ok(nb.sh <= nb.ch + 1, `${donde}: el nombre largo no se recorta`);
      assert.equal(await p.inputValue(NOMBRE), NIT_NOMBRE.toLocaleUpperCase("es"), `${donde}: el nombre se conserva completo`); await sinDesborde("nombre largo");

      // ---- 3) ítems: filas compactas; descripción larga sin superponerse al importe; importes grandes; muchos ítems
      await anadir(DESC_LARGA, "12", "48.75"); await anadir("Cemento gris 42.5 kg", "2", "85"); await anadir("Producto con importe muy grande", "1", "99999999.99");
      assert.match(await p.locator("#items-titulo").innerText(), /ÍTEMS \(3\)/);
      const filas = await p.locator("button.it").evaluateAll((l) => l.map((e) => { const m = e.querySelector(".it-m").getBoundingClientRect(), n = e.querySelector(".it-neto").getBoundingClientRect(), b = e.getBoundingClientRect(); return { mr: m.right, nl: n.left, nr: n.right, br: b.right, h: b.height, flecha: !!e.querySelector(".it-ir svg"), d: e.querySelector(".it-d").getBoundingClientRect().height }; }));
      for (const [i, f] of filas.entries()) { assert.ok(f.mr <= f.nl + 1, `${donde}: fila ${i + 1}: el nombre no pisa el importe`); assert.ok(f.nr <= f.br + 1, `${donde}: fila ${i + 1}: el importe cabe en la fila`); assert.ok(f.flecha, `${donde}: fila ${i + 1}: indicador de edición`); }
      assert.ok(filas[0].d > filas[1].d + 10, `${donde}: la descripción larga ocupa varias líneas (no se trunca)`); assert.match(await p.locator("button.it").nth(1).innerText(), /2 × Q85\.00\s*Q170\.00|Q170\.00/);
      await sinDesborde("ítems largos"); for (let i = 4; i <= 14; i++) await anadir(`Producto de prueba número ${i}`, String(i), "10"); assert.match(await p.locator("#items-titulo").innerText(), /ÍTEMS \(14\)/); await sinDesborde("muchos ítems");

      // ---- 4) resumen: total grande, «Certificar» principal y «Guardar»/«Vista previa» en una fila; al final de la página nada queda bajo la navegación inferior
      const tot = await caja("#total-factura"), cert = await caja("#guardar-certificar"), g = await caja("#guardar"), vp = await caja("#mi-previa");
      assert.ok(tot.height >= 24, `${donde}: el total tiene jerarquía`); assert.ok(cert.width >= 200 || w < 340, `${donde}: «Certificar en TEST» ocupa el ancho`); assert.ok(Math.abs(g.y - vp.y) < 2 && g.x + g.width <= vp.x + 1, `${donde}: Guardar y Vista previa en una misma fila`); assert.ok(cert.y + cert.height <= g.y, `${donde}: Certificar sobre las secundarias`);
      await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(150);
      const fin = await p.evaluate(() => { const r = document.querySelector(".resumen").getBoundingClientRect(), nv = document.querySelector(".nav-movil"), nb = nv && getComputedStyle(nv).display !== "none" ? nv.getBoundingClientRect() : null; return { b: r.bottom, nav: nb ? nb.top : innerHeight }; });
      assert.ok(fin.b <= fin.nav + 1, `${donde}: el resumen queda sobre la navegación inferior (${Math.round(fin.b)} ≤ ${Math.round(fin.nav)})`);
      await p.click("#total-factura"); assert.equal(await p.locator(".tot-det[open]").count(), 1, `${donde}: al tocar el total se despliega el desglose`);

      // ---- 5) Agregar ítem: título, X, sin «Cancelar»; cantidad/precio en una fila; botones en una fila; descripción que crece; descarte con confirmación
      await p.click("#agregar-item"); await p.waitForSelector(".hoja-item");
      assert.equal((await p.locator(".hoja-item .modal-cab h2").innerText()).trim(), "Agregar ítem"); assert.equal(await p.locator(".hoja-item .modal-cab .icon-btn").count(), 1, `${donde}: botón X`); assert.equal(await p.locator("#ed-cancelar").count(), 0, `${donde}: sin «Cancelar» independiente`);
      const [cb, pb, ob, ab] = [await caja('[data-campo="cantidad"]'), await caja('[data-campo="precio_unitario"]'), await caja("#ed-otro"), await caja("#ed-guardar")];
      assert.ok(Math.abs(cb.y - pb.y) < 2 && cb.x + cb.width <= pb.x, `${donde}: cantidad y precio en una fila`); assert.ok(Math.abs(ob.y - ab.y) < 2 && ob.x + ob.width <= ab.x + 1, `${donde}: «Agregar y otro» y «Agregar» en una fila`);
      assert.equal(await p.locator("#ed-guardar").evaluate((e) => getComputedStyle(e).backgroundColor), "rgb(0, 113, 227)", `${donde}: «Agregar» es azul Apple #0071E3`);
      const d0 = (await caja('[data-campo="descripcion"]')).height; await p.fill('[data-campo="descripcion"]', DESC_LARGA + " " + DESC_LARGA); const d1 = (await caja('[data-campo="descripcion"]')).height; assert.ok(d1 > d0 + 20, `${donde}: la descripción crece (${Math.round(d0)} → ${Math.round(d1)} px)`);
      const dsc = await p.locator('[data-campo="descripcion"]').evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight })); assert.ok(dsc.sw <= dsc.cw + 1 && dsc.sh <= dsc.ch + 1, `${donde}: descripción sin barras ni recorte`);
      await p.selectOption('[data-campo="descuento_tipo"]', "porcentaje"); await p.fill('[data-campo="cantidad"]', "2"); await p.fill('[data-campo="precio_unitario"]', "85"); await p.fill('[data-campo="descuento_valor"]', "10"); assert.match(await p.locator("#ed-neto").innerText(), /Q153\.00/, `${donde}: neto dinámico con descuento`);
      assert.equal(await p.locator('[data-campo="descuento_tipo"] option').count(), 3, `${donde}: se conservan las opciones de descuento`);
      const hoja = await p.evaluate(() => { const m = document.querySelector(".hoja-item").getBoundingClientRect(); return { l: m.left, r: m.right, t: m.top, b: m.bottom, w: innerWidth, h: innerHeight }; }); assert.ok(hoja.l >= -1 && hoja.r <= hoja.w + 1 && hoja.t >= -1 && hoja.b <= hoja.h + 1, `${donde}: la ventana cabe en la pantalla`);
      if (movil) { await p.setViewportSize({ width: w, height: 420 }); await p.evaluate(() => document.documentElement.style.setProperty("--vvh", "420px")); await p.locator('[data-campo="cantidad"]').focus(); await p.waitForTimeout(400);   // teclado simulado: poca altura visible
        const t = await p.evaluate(() => { const pie = document.querySelector("#ed-guardar").getBoundingClientRect(), m = document.querySelector(".hoja-item").getBoundingClientRect(); return { pie: pie.bottom, top: m.top, h: innerHeight }; }); assert.ok(t.pie <= t.h + 1 && t.top >= -1, `${donde}: con el teclado abierto los botones siguen a la vista (${Math.round(t.pie)} ≤ ${t.h})`); await p.setViewportSize({ width: w, height: 800 }); await p.evaluate(() => document.documentElement.style.removeProperty("--vvh")); }
      // cerrar con cambios pide confirmación; «Seguir editando» conserva; «Descartar» cierra; limpio, cierra sin preguntar
      await p.click(".hoja-item .modal-cab .icon-btn"); await p.waitForSelector("#ed-descartar"); await p.click("#ed-seguir"); await p.waitForSelector("#ed-descartar", { state: "detached" }); assert.equal(await p.locator(".hoja-item").count(), 1, `${donde}: «Seguir editando» conserva la ventana`); assert.equal(await p.inputValue('[data-campo="precio_unitario"]'), "85");
      await cerrarEditorItem(p); assert.match(await p.locator("#items-titulo").innerText(), /ÍTEMS \(14\)/, `${donde}: descartar no agrega nada`);
      await p.click("#agregar-item"); await p.waitForSelector(".hoja-item"); await p.click(".hoja-item .modal-cab .icon-btn"); await p.waitForSelector(".hoja-item", { state: "detached" }); assert.equal(await p.locator("#ed-descartar").count(), 0, `${donde}: sin cambios se cierra sin confirmar`);
      await c.close();
    }
  } finally { await nav.close(); srv.parar(); }
  assert.deepEqual(errores, [], "errores de JavaScript: " + errores.join(" | "));
  console.log("OK e2e_minimal_pro: Nueva factura y Agregar ítem Minimal Pro (320, 360, 390, 412, 768, 1024 y 1440 px): estructura, compactación, nombres y descripciones largas, importes grandes, teclado simulado y confirmación de descarte");
})().catch((e) => { console.error(e); process.exit(1); });
