// Lista de documentos: identificación principal = serie y número certificados (BR como referencia secundaria), canal real (Digifact TEST / Simulador / «Sin enviar» solo sin certificar) y aviso superior según el estado de Digifact.
// Respuestas de la API sustituidas en el navegador (sin tocar datos); servidor local de la demostración. Uso: node e2e_lista_canal.cjs
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict");
const { chromium } = require("playwright"); const { puertoLibre } = require("./puerto_libre.cjs");
const item = (br, extra) => ({ id: `00000000-0000-4000-8000-${String(br).padStart(12, "0")}`, numero_borrador: br, tipo_dte: "FACT", estado_preparacion: "revisado", estado_fiscal: "ninguno", fecha_emision_prevista: "2026-12-01", base_imponible: "78", total: "78", serie: null, numero_fiscal: null, autorizacion_sat: null, version: 1, cliente_nombre: "Cliente de prueba", establecimiento_nombre: "Sucursal Principal", alertas: 0, canal_id: null, canal_nombre: null, canal_ambiente: null, operacion_estado: null, ...extra });
(async () => {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  const url = await new Promise((ok, mal) => { let s = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("no arrancó\n" + s)); }, 120000); const f = (d) => { s += d; if (s.includes("Abre:")) { clearTimeout(t); ok(`http://127.0.0.1:${puerto}`); } }; hijo.stdout.on("data", f); hijo.stderr.on("data", f); });
  const nav = await chromium.launch(); const errores = [];
  try {
    for (const [ancho, alto] of [[390, 844], [1100, 800]]) {
      const c = await nav.newContext({ viewport: { width: ancho, height: alto }, locale: "es-GT", serviceWorkers: "block" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
      const items = [item(86, { estado_fiscal: "certificado", serie: "82917FEF", numero_fiscal: "1558660041", autorizacion_sat: "82917FEF-5CE7-43C9-9415-A02C1DEF65C4", canal_id: "digifact", canal_nombre: "Digifact", canal_ambiente: "test" }), item(40, { estado_fiscal: "certificado", serie: "ABCD1234", numero_fiscal: "9", autorizacion_sat: "ABCD1234-0000-4000-8000-000000000000" }),
        item(12, { estado_fiscal: "certificado", serie: "SIM", numero_fiscal: "77", autorizacion_sat: "SIM-0001", canal_id: "sim", canal_nombre: "Simulador", canal_ambiente: "simulado" }), item(95)];
      await c.route(/\/api\/documentos(\?|$)/, (r) => r.request().method() === "GET" && /pagina=/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items, total: 4, pagina: 1, paginas: 1, tam: 25, conteos: { emitidos: 2, borradores: 1, anulados: 0, pendientes: 0 } }) }) : r.continue());
      const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${ancho} ${e.message}`));
      await p.goto(url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar");
      await p.waitForSelector(".celda-main", { timeout: 20000 }); await p.click('[role="tab"]:has-text("Todos")').catch(() => {}); await p.waitForTimeout(300);
      const filas = await p.locator(".celda-main").evaluateAll((els) => els.map((e) => ({ principal: e.querySelector("strong")?.textContent, ref: e.querySelector(".ref-br")?.textContent ?? null, canal: e.parentElement.querySelector('[data-et="Canal"]')?.innerText.replace(/\s+/g, " ").trim() })));
      const f86 = filas.find((x) => /82917FEF/.test(x.principal ?? "")), f12 = filas.find((x) => /SIM/.test(x.principal ?? "")), f95 = filas.find((x) => x.principal === "BR-0095");
      assert.ok(f86, `${ancho}: el certificado muestra serie y número como identificación principal ${JSON.stringify(filas)}`); assert.equal(f86.principal, "82917FEF · 1558660041"); assert.equal(f86.ref, "BR-0086", "el correlativo BR queda como referencia secundaria"); assert.match(f86.canal, /Digifact\s*TEST/, `${ancho}: ${f86.canal}`); assert.ok(!/Sin enviar/.test(f86.canal));
      const f40 = filas.find((x) => /ABCD1234/.test(x.principal ?? "")); assert.ok(f40 && /Certificado\s*canal no registrado/.test(f40.canal), `${ancho}: sin canal registrado NO se deduce del prefijo: ${JSON.stringify(f40)}`);
      assert.ok(f12 && /Simulador\s*simulado/.test(f12.canal), `${ancho}: la simulación se rotula como simulada ${JSON.stringify(f12)}`);
      assert.ok(f95 && /Sin enviar/.test(f95.canal) && f95.ref === null, `${ancho}: un borrador sigue mostrando BR y «Sin enviar» ${JSON.stringify(f95)}`);
      await c.close();
    }
    // aviso superior: con Digifact habilitado ya no dice que no se conecta a ningún certificador
    const c = await nav.newContext({ viewport: { width: 1100, height: 800 }, locale: "es-GT", serviceWorkers: "block" });
    await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await c.route(/\/api\/digifact\/estado/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ habilitado: true, certificacion: true, ambiente: "TEST", correoPosterior: { disponible: false } }) }));
    const p = await c.newPage(); await p.goto(url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar");
    await p.waitForFunction(() => /TEST · SIN VALOR FISCAL/.test(document.querySelector(".banda-simulado strong")?.textContent ?? ""), null, { timeout: 20000 });
    const banda = await p.locator(".banda-simulado").innerText(); assert.ok(!/ningún certificador/.test(banda), `el aviso ya no niega la conexión: ${banda}`); assert.match(banda, /Digifact TEST/);
    assert.deepEqual(errores, [], "sin errores de página");
    console.log("OK e2e_lista_canal: serie y número como identificación principal (BR secundario), canal Digifact TEST / simulador / Sin enviar según corresponda y aviso superior coherente (390 y 1100 px)");
  } finally { await nav.close(); hijo.kill(); }
})().catch((e) => { console.error(e); process.exit(1); });
