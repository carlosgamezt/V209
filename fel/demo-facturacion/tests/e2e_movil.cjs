// Rediseño móvil de la factura (navegador real, 320 / 360 / 390 / 430 px): una sola pantalla, captura rápida de ítems en la hoja de edición, barra con acción principal + «Más acciones»,
// sin desplazamiento horizontal ni elementos fijos que tapen acciones, guardado y recuperación del borrador, vista previa limpia, impresión y PDF en HOJA CARTA y TICKET 80 MM.
// Uso: node e2e_movil.cjs [carpeta-de-capturas]   (servidor real en modo con inicio de sesión; sin red externa, sin SAT)
const { spawn } = require("child_process"), fs = require("fs"), path = require("path"), assert = require("assert/strict"), pw = require("playwright");
const { esperarNueva, elegirReceptor, receptorNuevo, elegirTipo, tipoActual, ID: ID_RECEPTOR } = require("./ayudas_nueva.cjs");
// Navegador a probar: chromium (por defecto), firefox o webkit (FEL_E2E_NAVEGADOR). Firefox no admite «isMobile»: el teléfono se emula con la pantalla y el tacto. El PDF de la impresión del navegador solo existe en Chromium.
const NAV = process.env.FEL_E2E_NAVEGADOR ?? "chromium", motor = pw[NAV];
const capturas = process.argv[2] ? path.resolve(process.argv[2]) : null; if (capturas) fs.mkdirSync(capturas, { recursive: true });

const { puertoLibre } = require("./puerto_libre.cjs");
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
const caja = (pdf) => { const m = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf); return m ? { w: Number(m[1]), h: Number(m[2]) } : null; };

(async () => {
  const srv = await arrancar(), nav = await motor.launch(), errores = [];
  try {
    for (const w of [320, 360, 390, 430]) {
      const alto = w <= 360 ? 640 : 844, donde = (x) => `${w}px · ${x}`;
      const ctx = await nav.newContext({ viewport: { width: w, height: alto }, deviceScaleFactor: 2, hasTouch: true, ...(NAV === "firefox" ? {} : { isMobile: true }), acceptDownloads: true, locale: "es-GT" });
      await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
      const p = await ctx.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/fonts\.|Failed to load resource/.test(m.text())) errores.push(`${w}: ${m.text()}`); });
      const foto = async (n) => { if (capturas && (w === 390 || w === 320)) await p.screenshot({ path: path.join(capturas, `${n}-${w}${NAV === "chromium" ? "" : "-" + NAV}.png`) }); };
      const sinDesborde = async (x) => { const [a, v, nav] = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth, Math.round(document.querySelector(".nav-movil")?.getBoundingClientRect().width ?? 0)]); if (a > v + 1) {
        // incluye los elementos fijos (la hoja de edición lo es) y prueba, uno por uno, qué parte de la hoja ensancha el documento
        console.log(`DIAGNÓSTICO desborde fijos ${donde(x)}: ` + JSON.stringify(await p.evaluate((ancho) => [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.right > ancho + 1 || e.scrollWidth > ancho + 1; }).slice(0, 14).map((e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}.${String(e.className).split(" ")[0]} pos=${getComputedStyle(e).position} der=${Math.round(e.getBoundingClientRect().right)} ancho=${Math.round(e.getBoundingClientRect().width)} scrollW=${e.scrollWidth} disp=${getComputedStyle(e).display}`), v)));
        const cand = { sinFondoHoja: ".modal-fondo{display:none!important}", sinFormulario: ".ed-form{display:none!important}", sinPie: ".hoja .modal-pie{display:none!important}", fondoOculta: ".modal-fondo{overflow:hidden!important}", hojaAncho: ".hoja .hoja-item{width:100%!important;max-width:100vw!important;box-sizing:border-box!important;min-width:0!important}" }, res = {};
        for (const [n, css] of Object.entries(cand)) { await p.evaluate((c) => { const e = document.createElement("style"); e.id = "hip2"; e.textContent = c; document.head.appendChild(e); }, css); await p.waitForTimeout(150); res[n] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); await p.evaluate(() => document.getElementById("hip2")?.remove()); }
        console.log(`DIAGNÓSTICO hipótesis de la hoja ${donde(x)}: ` + JSON.stringify(res));
      }
      if (a > v + 1) console.log(`DIAGNÓSTICO desborde ${donde(x)}: ` + JSON.stringify(await p.evaluate((ancho) => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > ancho + 1 && getComputedStyle(e).position !== "fixed").slice(0, 12).map((e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}.${String(e.className).split(" ")[0]} der=${Math.round(e.getBoundingClientRect().right)} min=${getComputedStyle(e).minWidth}`), v))); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde(x)}: ${a} > ${v}`); assert.ok(nav <= v + 1, `la barra inferior es más ancha que la pantalla en ${donde(x)}: ${nav} > ${v} (WebKit amplía el área de la página y ya no se puede desplazar)`); };
      // un elemento «libre» no está tapado por nada fijo (encabezado, barra de acciones, navegación) una vez desplazado a la vista
      const libre = async (sel, x) => { await p.locator(sel).first().scrollIntoViewIfNeeded(); await p.waitForTimeout(120);
        const ok = await p.evaluate((s) => { const e = document.querySelector(s), b = e.getBoundingClientRect(), t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!t && (t === e || e.contains(t)); }, sel); assert.ok(ok, `«${sel}» queda tapado por un elemento fijo en ${donde(x)}`); };
      const textoVisible = async (x) => {   // ningún botón con el texto desbordado o cortado
        const mal = await p.evaluate(() => [...document.querySelectorAll(".barra-acciones .btn, .menu-mas .mi, .hoja-item .btn")].filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => (e.getAttribute("aria-label") || e.textContent).trim().slice(0, 30)));
        assert.deepEqual(mal, [], `texto cortado en ${donde(x)}: ${mal.join(" | ")}`); };

      // posición, visibilidad, desplazamiento y qué elemento recibiría el toque (para diagnosticar diferencias entre navegadores)
      const diagnostico = (sel) => p.evaluate((s) => { const e = document.querySelector(s), r = (x) => { if (!x) return null; const b = x.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; }, vv = window.visualViewport, q = (x) => (x ? `${x.tagName.toLowerCase()}${x.id ? "#" + x.id : ""}${x.className && typeof x.className === "string" ? "." + x.className.split(" ").join(".") : ""}` : null);
        const b = e?.getBoundingClientRect(), cx = b ? Math.min(Math.max(b.left + b.width / 2, 0), innerWidth - 1) : 0, cy = b ? Math.min(Math.max(b.top + b.height / 2, 0), innerHeight - 1) : 0, el = (n) => getComputedStyle(document.querySelector(n) ?? document.body);
        return { ventana: [innerWidth, innerHeight], visual: vv ? [Math.round(vv.width), Math.round(vv.height), vv.scale, Math.round(vv.offsetLeft), Math.round(vv.offsetTop)] : null, documento: [document.documentElement.scrollWidth, document.documentElement.scrollHeight, Math.round(scrollY)], elemento: r(e), barra: r(document.querySelector(".barra-acciones")), nav: r(document.querySelector(".nav-movil")), cab: r(document.querySelector(".cab-demo")), navAlto: getComputedStyle(document.documentElement).getPropertyValue("--nav-movil-h"),
          enElPunto: q(document.elementFromPoint(cx, cy)), posicionBarra: el(".barra-acciones").position, bottomBarra: el(".barra-acciones").bottom, scrollPadding: [getComputedStyle(document.documentElement).scrollPaddingTop, getComputedStyle(document.documentElement).scrollPaddingBottom], overflowHtmlBody: [getComputedStyle(document.documentElement).overflow, getComputedStyle(document.body).overflow], visible: e ? !!(e.offsetWidth || e.offsetHeight) : false }; }, sel);
      await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");

      // ---- una sola pantalla: receptor + ítems + resumen, una acción principal y «Más acciones», sin botón flotante «+»
      await p.goto(srv.url + "/#/nueva"); await esperarNueva(p);
      assert.equal(await p.locator("li.paso, .stepper").count(), 0, donde("sin asistente de pasos")); assert.equal(await p.locator("#fab-agregar, .ab-fab").count(), 0, donde("sin botón flotante +"));
      assert.equal(await p.locator(".barra-acciones > .btn").count(), 1, donde("una acción principal")); assert.equal(await p.locator("#mas-acciones").count(), 0); assert.equal(await p.locator(".barra-acciones .acciones-sec").count(), 1);
      assert.ok(await p.locator('input[aria-label="Identificación del receptor"]').isVisible() && await p.locator("#agregar-item").count() === 1, donde("datos e ítems en la misma pantalla"));
      await sinDesborde("nueva factura vacía"); await foto("01-nueva"); await textoVisible("nueva factura vacía");
      await elegirReceptor(p); await p.selectOption('select[aria-label="Establecimiento"]', { index: 1 });

      // ---- captura rápida: descripción ⏎ cantidad ⏎ precio ⏎ guarda y deja la hoja lista para el siguiente ítem
      await p.click("#agregar-item", { timeout: 8000 }).catch(async (e) => {
        console.log(`DIAGNÓSTICO ${NAV} ${w}px: «Agregar ítem» no se pudo pulsar:\n${JSON.stringify(await diagnostico("#agregar-item"), null, 1)}`);
        // ¿se debe al viewport, a la emulación móvil o al CSS? Se prueba, una por una, cada forma de llegar al botón y se mide qué cambia
        const medir = () => p.evaluate(() => { const b = document.querySelector("#agregar-item").getBoundingClientRect(); return { scrollY: Math.round(scrollY), botonY: Math.round(b.top), alto: innerHeight, nav: Math.round(document.querySelector(".nav-movil").getBoundingClientRect().top) }; });
        const pruebas = {};
        await p.evaluate(() => window.scrollTo(0, 300)); pruebas.scrollTo300 = await medir();
        await p.evaluate(() => document.querySelector("#agregar-item").scrollIntoView({ block: "center" })); pruebas.scrollIntoViewCentro = await medir();
        await p.evaluate(() => { document.documentElement.style.scrollPaddingBottom = "0px"; document.documentElement.style.scrollPaddingTop = "0px"; window.scrollTo(0, 0); document.querySelector("#agregar-item").scrollIntoView({ block: "end" }); }); pruebas.sinScrollPadding = await medir();
        await p.mouse.wheel(0, 250).catch(() => {}); await p.waitForTimeout(200); pruebas.ruedaDelRaton = await medir();
        pruebas.entorno = await p.evaluate(() => ({ meta: document.querySelector('meta[name="viewport"]')?.content, pantalla: [screen.width, screen.height], dpr: devicePixelRatio, htmlAncho: document.documentElement.getBoundingClientRect().width, bodyAncho: document.body.getBoundingClientRect().width, desbordados: [...document.querySelectorAll("body *")].filter((x) => x.getBoundingClientRect().right > innerWidth + 1).slice(0, 6).map((x) => `${x.tagName.toLowerCase()}${x.id ? "#" + x.id : ""}.${String(x.className).split(" ")[0]} pos=${getComputedStyle(x).position} der=${Math.round(x.getBoundingClientRect().right)}`), nav: ["position", "left", "right", "bottom", "width"].map((k) => getComputedStyle(document.querySelector(".nav-movil"))[k]) }));
        // La barra inferior fija mide 667 px a 320 px de pantalla: ¿es ella la que ensancha el área de la página? Se prueba cada hipótesis con CSS inyectado y se mide si el botón vuelve a ser alcanzable
        pruebas.visualViewport = await p.evaluate(() => ({ ancho: visualViewport?.width, alto: visualViewport?.height, escala: visualViewport?.scale, innerAncho: innerWidth, docScrollAncho: document.documentElement.scrollWidth, docClienteAncho: document.documentElement.clientWidth, docScrollAlto: document.documentElement.scrollHeight, hijosNav: [...document.querySelectorAll(".nav-movil > *")].map((x) => `${x.tagName.toLowerCase()}:${Math.round(x.getBoundingClientRect().width)}/${x.scrollWidth}`) }));
        const candidatos = { sinBarra: ".nav-movil{display:none!important}", barraAnchoPantalla: ".nav-movil{width:100%!important;max-width:100vw!important;box-sizing:border-box!important;overflow:hidden!important}", itemsSinMinimo: ".nav-movil .nv{min-width:0!important;overflow:hidden!important;white-space:nowrap!important;text-overflow:ellipsis!important}", htmlSinDesbordeX: "html,body{overflow-x:hidden!important}", vistaEscala1: null };
        pruebas.hipotesis = {};
        for (const [nombre, css] of Object.entries(candidatos)) {
          if (css === null) continue;
          await p.evaluate((c) => { const e = document.createElement("style"); e.id = "hipotesis"; e.textContent = c; document.head.appendChild(e); window.scrollTo(0, 0); }, css); await p.waitForTimeout(150);
          await p.evaluate(() => window.scrollTo(0, 300)); pruebas.hipotesis[nombre] = { ...(await medir()), navAncho: await p.evaluate(() => Math.round(document.querySelector(".nav-movil").getBoundingClientRect().width)) };
          await p.evaluate(() => document.getElementById("hipotesis")?.remove()); await p.waitForTimeout(100);
        }
        await p.evaluate(() => { document.querySelector('meta[name="viewport"]').content = "width=device-width, initial-scale=1, minimum-scale=1, viewport-fit=cover"; window.scrollTo(0, 300); }); await p.waitForTimeout(150); pruebas.hipotesis.metaMinScale1 = await medir();
        console.log(`DIAGNÓSTICO ${NAV} ${w}px (pruebas de desplazamiento): ${JSON.stringify(pruebas, null, 1)}`);
        throw e;
      });
      await p.waitForSelector(".hoja-item"); await sinDesborde("hoja de edición"); await foto("02-editor"); await textoVisible("hoja de edición");
      const hoja = await p.locator(".hoja-item").boundingBox(); assert.ok(hoja.x >= 0 && hoja.x + hoja.width <= w + 1 && hoja.y >= 0 && hoja.y + hoja.height <= alto + 1, donde("la hoja cabe en la pantalla"));
      await p.fill('.hoja-item [aria-label="Descripción"]', "Servicio de consultoría"); await p.keyboard.press("Enter"); await p.keyboard.type("2"); await p.keyboard.press("Enter"); await p.keyboard.type("150.50");
      await p.selectOption('.hoja-item [aria-label="Tipo de descuento"]', "porcentaje"); await p.fill('.hoja-item [aria-label="Valor del descuento"]', "10"); await foto("03-editor-descuento");
      assert.match(await p.locator("#ed-neto").innerText(), /Q ?270\.90/, donde("neto del ítem con descuento")); await p.click("#ed-otro");
      await p.fill('.hoja-item [aria-label="Descripción"]', "Hosting anual"); await p.keyboard.press("Enter"); await p.keyboard.type("1"); await p.keyboard.press("Enter"); await p.keyboard.type("300"); await p.keyboard.press("Enter");
      assert.match(await p.locator(".ed-ok").innerText(), /Ítem 2 agregado/, donde("la hoja confirma el ítem y queda lista")); assert.equal(await p.locator('.hoja-item [aria-label="Descripción"]').inputValue(), "", donde("campos limpios para el siguiente"));
      await p.fill('.hoja-item [aria-label="Descripción"]', "Dominio .com"); await p.keyboard.press("Enter"); await p.keyboard.press("Enter"); await p.keyboard.type("85.5"); await p.click("#ed-guardar"); await p.waitForSelector(".hoja-item", { state: "detached" });
      assert.equal(await p.locator("button.it").count(), 3, donde("tres ítems como filas compactas")); await sinDesborde("lista de ítems"); await foto("04-lista");
      assert.ok((await p.locator("#agregar-item").boundingBox()).y < (await p.locator("button.it").first().boundingBox()).y, donde("«+ Agregar» en el encabezado de ÍTEMS, sobre la lista"));
      assert.match(await p.locator(".totales").textContent(), /Subtotal\s*Q 686\.50[\s\S]*Descuentos\s*Q 30\.10[\s\S]*Total provisional\s*Q 656\.40/, donde("resumen compacto: subtotal y total provisional"));
      for (const s of ["#agregar-item", "#guardar", "#mi-previa", 'input[aria-label="Identificación del receptor"]']) await libre(s, `acción accesible ${s}`);
      await textoVisible("barra de acciones");

      // ---- «Más acciones»: el menú cabe en pantalla; la barra no pisa la navegación inferior ni a sí misma
      await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(120);
      const c = await p.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; }; return { barra: r(".barra-acciones"), nav: r(".nav-movil"), prim: r(".barra-acciones > .btn"), mas: r(".acciones-sec") }; });
      if (!(c.prim.r <= c.mas.l + 1 || c.prim.b <= c.mas.t + 1)) console.log(`DIAGNÓSTICO ${NAV} ${w}px: barra de acciones ${JSON.stringify({ barra: c.barra, prim: c.prim, mas: c.mas })}`);
      assert.ok(c.barra.b <= c.nav.t + 1, donde(`la barra queda sobre la navegación inferior (${c.barra.b} ≤ ${c.nav.t})`)); assert.ok(c.prim.r <= c.mas.l + 1 || c.prim.b <= c.mas.t + 1, donde("acción principal y «Más acciones» sin superponerse (en una fila o apiladas)"));
      await sinDesborde("acciones del documento"); await foto("05-acciones"); await textoVisible("acciones del documento");

      // ---- guardar (el borrador no pierde nada), recargar y recuperar
      await p.click("#guardar"); await p.waitForURL(/#\/f\/[0-9a-f-]{36}$/); await p.waitForSelector(".doc-cab"); const url = p.url();
      await p.reload(); await p.waitForSelector(".doc-cab"); assert.equal(await p.locator("button.it").count(), 3, donde("el borrador conserva sus ítems")); assert.match(await p.locator('button.it[data-linea="1"]').innerText(), /Servicio de consultoría[\s\S]*2 × Q ?150\.50 · −10%[\s\S]*Q ?270\.90/, donde("descuento conservado"));
      await p.click('button.it[data-linea="3"]'); await p.waitForSelector(".hoja-item"); await p.fill('.hoja-item [aria-label="Cantidad"]', "2"); await p.click("#ed-guardar"); await p.waitForSelector(".sucio"); await p.click("#guardar"); await p.waitForSelector(".sucio", { state: "detached" });
      assert.match(await p.locator(".totales").textContent(), /Total provisional\s*Q 741\.90/, donde("edición guardada y recalculada")); await sinDesborde("factura guardada"); await foto("06-guardada");

      // ---- vista previa limpia con impresión: HOJA CARTA y TICKET 80 MM, PDF de cada una
      await p.click("#mi-previa"); await p.waitForSelector(".previa-modal"); await sinDesborde("vista previa carta"); await foto("07-previa-carta");
      const pm = await p.locator(".previa-modal").boundingBox(); assert.ok(pm.x >= 0 && pm.x + pm.width <= w + 1, donde("la vista previa cabe en la pantalla"));
      for (const [fmt, cajaEsperada] of [["carta", { w: 612, h: 792 }], ["a4", { w: 595, h: 842 }], ["ticket", { w: 226 }], ["ticket58", { w: 164.4 }]]) {
        await p.check(`input[name="formato-impresion"][value="${fmt}"]`); await p.waitForSelector(`.papel[data-formato="${fmt}"]`); await sinDesborde(`vista previa ${fmt}`); if (fmt === "ticket") await foto("08-previa-ticket");
        {   // IMPRESIÓN REAL del navegador (medio «print» con la regla @page del formato): el tamaño de hoja que Chromium imprimiría se mide con pdfinfo, no se supone
          await p.evaluate(() => window.dispatchEvent(new Event("beforeprint"))); const buf = await p.pdf({ preferCSSPageSize: true }), tmp = require("path").join(require("os").tmpdir(), `fel-impr-${fmt}-${process.pid}.pdf`); fs.writeFileSync(tmp, buf);
          const o = require("child_process").spawnSync("pdfinfo", [tmp], { encoding: "utf8" }); fs.unlinkSync(tmp);
          if (!o.error) { const m = /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(o.stdout), pw = Number(m?.[1]), ph = Number(m?.[2]), esp = { carta: [612, 792], a4: [595.3, 841.9], ticket: [226.8, null], ticket58: [164.4, null] }[fmt];
            if (process.env.FEL_IMPR_LOG) console.log(`impresión ${fmt}: ${pw} x ${ph} pt`); assert.ok(Math.abs(pw - esp[0]) <= 2, donde(`${fmt}: la hoja impresa por el navegador mide ${pw} pt de ancho (esperado ${esp[0]})`)); if (esp[1]) assert.ok(Math.abs(ph - esp[1]) <= 2, donde(`${fmt}: alto de hoja impresa ${ph}`)); else assert.ok(ph > 150 && ph < 3000, donde(`${fmt}: ticket de alto variable (${ph} pt)`)); }
        }
        const txt = await p.locator(`.papel[data-formato="${fmt}"]`).innerText(); assert.match(txt, /SIMULADO - SIN VALOR FISCAL/, donde(`${fmt}: rotulado SIN VALOR FISCAL`)); assert.doesNotMatch(txt, /Serie \S+ · Número/, donde(`${fmt}: no muestra serie ni número fiscales inventados`));
        const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#previa-pdf")]); const pdf = fs.readFileSync(await dl.path()).toString("latin1");
        assert.ok(pdf.startsWith("%PDF-1.4"), donde(`${fmt}: PDF válido`)); const b = caja(pdf); assert.equal(b.w, cajaEsperada.w, donde(`${fmt}: ancho del PDF`)); if (cajaEsperada.h) assert.equal(b.h, cajaEsperada.h); else assert.ok(b.h > 250, donde("ticket: alto variable según el contenido"));
        assert.match(pdf, /SIN VALOR FISCAL/, donde(`${fmt}: PDF rotulado`)); assert.match(pdf, /NO es una factura ni un DTE/); assert.match(dl.suggestedFilename(), new RegExp(`^NO-FISCAL-DEMO-${fmt.toUpperCase()}-BR-`));
      }
      assert.equal(await p.locator("#previa-compartir").isDisabled(), false, donde("compartir disponible con el documento guardado"));
      // impresión del navegador: el tamaño de página sale del formato elegido (@page con nombre) y solo se imprime el documento
      if (w === 390 && NAV === "chromium") {   // page.pdf() solo existe en Chromium
        for (const [fmt, esperado] of [["ticket", (b) => b.w > 220 && b.w < 235 && b.h > 150 && b.h < 780], ["carta", (b) => b.w > 605 && b.w < 620 && b.h > 785 && b.h < 800]]) {
          await p.check(`input[name="formato-impresion"][value="${fmt}"]`); await p.waitForSelector(`.papel[data-formato="${fmt}"]`); await p.evaluate(() => window.dispatchEvent(new Event("beforeprint"))); await p.emulateMedia({ media: "print" });
          assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector("#app")).display), "none", "al imprimir se oculta la aplicación"); assert.equal(await p.locator(`.papel[data-formato="${fmt}"]`).isVisible(), true);
          const hojaPdf = (await p.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1"); const bb = caja(hojaPdf); assert.ok(bb && esperado(bb), `impresión ${fmt}: tamaño de página ${JSON.stringify(bb)}`); await p.emulateMedia({ media: "screen" });
        }
      }
      await p.keyboard.press("Escape"); await ctx.close();
    }
    assert.deepEqual(errores, [], `errores de página: ${errores.join(" | ")}`);
    console.log(`MÓVIL E2E OK (${NAV})`);
  } finally { await nav.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
