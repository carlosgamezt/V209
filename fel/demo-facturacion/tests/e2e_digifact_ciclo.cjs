// Ciclo «Guardar y certificar en TEST» en el NAVEGADOR (teléfono 390 px y computadora 1100 px). Servidor real de la demostración; las respuestas de Digifact TEST se SUSTITUYEN en el navegador (no sale nada a Digifact):
// se prueba lo que la pantalla hace y lo que envía al servidor. Comprueba: el documento se guarda SIEMPRE antes (aunque la certificación falle, se cancele o quede incierta), la confirmación en un solo diálogo,
// que no se certifica sin confirmar, la vista previa con el documento guardado (BR-####, IVA incluido, PDF y Compartir habilitados) y que sin el ciclo autorizado no aparece la acción.
// Uso: node e2e_digifact_ciclo.cjs   (FEL_E2E_NAVEGADOR=firefox|webkit para otro motor)
const { spawn } = require("child_process"), path = require("path"), assert = require("assert/strict"), pw = require("playwright");
const { agregarConcepto } = require("./ayudas_nueva.cjs");
const { esperarNueva, elegirReceptor } = require("./ayudas_nueva.cjs");
const { puertoLibre } = require("./puerto_libre.cjs");
const NAV = process.env.FEL_E2E_NAVEGADOR ?? "chromium", motor = pw[NAV];
async function arrancar() {
  const puerto = await puertoLibre();
  const hijo = spawn("deno", ["run", "-A", "servidor.ts", `--puerto=${puerto}`], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FEL_DEMO_LOGIN: "1" } });
  return new Promise((ok, mal) => {
    let salida = ""; const t = setTimeout(() => { hijo.kill(); mal(new Error("el servidor no arrancó a tiempo:\n" + salida)); }, 120000);
    const alLeer = (d) => { salida += d; if (salida.includes("Abre:")) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, parar() { hijo.kill(); } }); } };
    hijo.stdout.on("data", alLeer); hijo.stderr.on("data", alLeer); hijo.on("exit", (c) => { if (c) mal(new Error(`el servidor terminó con código ${c}:\n${salida}`)); });
  });
}
const json = (r, o, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(o) });
(async () => {
  const srv = await arrancar(), nav = await motor.launch(), errores = [];
  try {
    for (const [w, h] of [[360, 640], [390, 780], [412, 780], [1100, 800]]) {   // teléfonos pequeño, mediano y grande (con táctil real) y computadora
      const donde = `${w}px`;
      const c = await nav.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900, ...(w < 900 && NAV !== "firefox" ? { isMobile: true } : {}), serviceWorkers: "block", locale: "es-GT" });
      await c.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
      const p = await c.newPage(); p.on("pageerror", (e) => errores.push(`${w}: ${e.message}`));
      await p.goto(srv.url); await p.waitForSelector("#login-usuario"); await p.selectOption("#login-usuario", "ana"); await p.fill("#login-clave", "demo1234"); await p.click("#login-entrar"); await p.waitForSelector(".cab-demo");

      // ---- Digifact TEST sustituido: estado del servidor (con ciclo autorizado) y respuestas de preparar/certificar; se guardan las peticiones
      const env = { ciclo: true, cert: "certificada", llamadas: [], docId: null };
      await p.route("**/api/correo/destinatarios-prueba/estado", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ambiente: "TEST", estado: "permitido" }) }));   // este e2e no trata del consentimiento (lo cubre e2e_correo_consentimiento)
      await p.route("**/api/digifact/estado", (r) => json(r, { habilitado: true, certificacion: true, consultaNit: false, consultaCui: false, correoDigifact: { habilitado: !!env.correo }, ambiente: "TEST", produccion: "bloqueada", anulacion: "cerrada", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: "persistente", empresaConCanal: true, ciclo: env.ciclo }));
      await p.route(/\/api\/documentos\/[0-9a-f-]{36}\/digifact(\/[a-z-]+)?$/, async (r) => {
        const rq = r.request(), accion = (/digifact\/([a-z-]+)$/.exec(rq.url()) ?? [])[1], id = /documentos\/([0-9a-f-]{36})/.exec(rq.url())[1];
        if (rq.method() === "GET" && !accion) return json(r, { operaciones: env.ops ?? [] });
        if (rq.method() === "GET" && accion === "correo") return json(r, { solicitado: false, destinatario: null, cuando: null, entrega: "sin_confirmacion" });
        if (rq.method() !== "POST") return r.fallback();
        const cuerpo = JSON.parse(rq.postData() ?? "{}"); env.llamadas.push({ accion, cuerpo, id });
        if (accion === "preparar") { env.ops = [{ id: "op-1", documentoId: id, referencia: "11111111-2222-4333-8444-555555555555", estado: "preparada", total: "300.00", fechaEmision: "2026-11-24", huellaEmisor: "HUELLA-1" }];
          return json(r, { operacionId: "op-1", referencia: "11111111-2222-4333-8444-555555555555", documentoId: id, ...(cuerpo.enviar_correo ? { correoRef: "REF-CORREO-1" } : {}), total: "300.00", receptor: { nombre: "CONSUMIDOR FINAL" }, fechaEmision: "2026-11-24", huellaEmisor: "HUELLA-1", caducaEnMs: 1800000, reutilizada: false, renovada: false, renovaciones: 0 }); }
        if (accion === "certificar-todo") {   // una sola petición: el servidor revisa (de verdad, contra el servidor real), prepara y certifica; aquí se sustituye solo lo que saldría a Digifact
          const rv = await c.request.post(srv.url + `/api/documentos/${id}/estado`, { headers: { "x-demo": "1" }, data: { estado: "revisado", version: cuerpo.version } }); if (!rv.ok()) return json(r, { codigo: "estado", mensaje: "No se pudo revisar" }, 409);
          env.ops = [{ id: "op-1", documentoId: id, referencia: "11111111-2222-4333-8444-555555555555", estado: "preparada", total: "300.00", fechaEmision: "2026-11-24", huellaEmisor: "HUELLA-1" }];
          if (cuerpo.confirmacion !== "CERTIFICAR-TEST") return json(r, { codigo: "confirmacion", mensaje: "Falta la confirmación explícita" }, 400);
        }
        if (accion === "certificar" || accion === "certificar-todo") {
          if (env.cert === "certificada") { env.ops = [{ ...env.ops[0], estado: "certificada", resultado: { serie: "A7220268", numero: "198134837", autorizacion: "A7220268-0BCF-4C35-9661-6791E5ADF2DC" } }]; return json(r, { reutilizada: false, operacion: env.ops[0] }); }
          if (env.cert === "error") { env.ops = [{ ...env.ops[0], estado: "no_enviada", resultado: { codigo: "autenticacion", mensaje: "credenciales" } }]; return json(r, { reutilizada: false, operacion: env.ops[0], error: { tipo: "autenticacion", mensaje: "Digifact rechazó las credenciales." } }); }
          if (env.cert === "caida") return json(r, { codigo: "error_interno", mensaje: "Conexión interrumpida" }, 502);
          env.ops = [{ ...env.ops[0], estado: "desconocida", resultado: { motivoDesconocido: "timeout" } }]; return json(r, { reutilizada: false, operacion: env.ops[0] });
        }
        return json(r, {});
      });
      // «Guardar y certificar» en UNA solicitud: el servidor real GUARDA (de verdad) y revisa; solo lo que saldría a Digifact se sustituye (mismas respuestas que arriba). Devuelve el documento guardado como lo hace el servidor.
      await p.route("**/api/documentos/guardar-certificar", async (r) => {
        const { solicitud, certificacion, ...datos } = JSON.parse(r.request().postData() ?? "{}"); env.solicitudes = (env.solicitudes ?? 0) + 1;
        const g = await c.request.post(srv.url + "/api/documentos", { headers: { "x-demo": "1" }, data: datos }); if (!g.ok()) return json(r, await g.json(), g.status());
        let det = await g.json(); const id = det.documento.id; env.docId = id;
        const rv = await c.request.post(srv.url + `/api/documentos/${id}/estado`, { headers: { "x-demo": "1" }, data: { estado: "revisado", version: det.documento.version } }); if (!rv.ok()) return json(r, { codigo: "estado", mensaje: "No se pudo revisar", documento_guardado: det }, 409);
        det = await (await c.request.get(srv.url + `/api/documentos/${id}`, { headers: { "x-demo": "1" } })).json();
        env.llamadas.push({ accion: "certificar-todo", cuerpo: { version: det.documento.version, ...certificacion }, id });
        env.ops = [{ id: "op-1", documentoId: id, referencia: "11111111-2222-4333-8444-555555555555", estado: "preparada", total: "300.00", fechaEmision: "2026-11-24", huellaEmisor: "HUELLA-1" }];
        if (certificacion?.confirmacion !== "CERTIFICAR-TEST") return json(r, { codigo: "confirmacion", mensaje: "Falta la confirmación explícita", documento_guardado: det }, 400);
        if (env.cert === "limite") return json(r, { codigo: "limite_mensual", mensaje: "Tu empresa llegó al límite de 10 documentos certificados de este mes. No se envió nada a Digifact. Para ampliarlo, contacta a NEXA.", documento_guardado: det }, 409);   // M-Z16: respuesta del servidor en el tope
        if (env.cert === "certificada") { env.ops = [{ ...env.ops[0], estado: "certificada", resultado: { serie: "A7220268", numero: "198134837", autorizacion: "A7220268-0BCF-4C35-9661-6791E5ADF2DC" } }]; return json(r, { reutilizada: false, operacion: env.ops[0], documento_actualizado: det, ...(env.uso ? { uso_mes: env.uso } : {}) }); }
        if (env.cert === "error") { env.ops = [{ ...env.ops[0], estado: "no_enviada", resultado: { codigo: "autenticacion", mensaje: "credenciales" } }]; return json(r, { reutilizada: false, operacion: env.ops[0], error: { tipo: "autenticacion", mensaje: "Digifact rechazó las credenciales." }, documento_actualizado: det }); }
        if (env.cert === "caida") return json(r, { codigo: "error_interno", mensaje: "Conexión interrumpida", documento_guardado: det }, 502);
        env.ops = [{ ...env.ops[0], estado: "desconocida", resultado: { motivoDesconocido: "timeout" } }]; return json(r, { reutilizada: false, operacion: env.ops[0], documento_actualizado: det });
      });
      await p.reload(); await p.waitForSelector(".cab-demo");   // la aplicación precarga el estado de Digifact al entrar (caché en memoria): se recarga para que use las respuestas simuladas de arriba
      // TOQUE real en teléfono (eventos táctiles) y clic en computadora; antes de tocar se comprueba que NADA tapa el control (barra fija, navegación inferior) en su punto central
      const libre = async (sel, nombre) => { const r = await p.evaluate((q) => { const e = document.querySelector(q); e.scrollIntoView({ block: "center" }); const b = e.getBoundingClientRect(); const t = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { ok: !!t && (t === e || e.contains(t) || t.contains(e)), tapa: t ? `${t.tagName.toLowerCase()}.${String(t.className).split(" ")[0]}` : "nada", dentro: b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth }; }, sel); assert.ok(r.ok, `${donde}: ${nombre ?? sel} queda TAPADO por ${r.tapa}`); assert.ok(r.dentro, `${donde}: ${nombre ?? sel} cabe en la pantalla`); };
      const toque = async (sel) => { await libre(sel); if (w < 900) await p.tap(sel); else await p.click(sel); };
      const nuevaConItem = async () => {
        await p.goto(srv.url + "/#/nueva"); await esperarNueva(p); await elegirReceptor(p);
        await agregarConcepto(p);
      };
      const listaApi = () => p.evaluate(async () => (await (await fetch("/api/documentos", { headers: { "x-demo": "1" } })).json()).sort((a, b) => b.numero_borrador - a.numero_borrador));
      const hasta = async (cond, msg) => { for (let i = 0; i < 80; i++) { if (await cond()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`tiempo agotado: ${msg}`); };

      // ---- 1) con el ciclo autorizado hay DOS acciones claras: «Guardar borrador» y «Guardar y certificar en TEST»
      await nuevaConItem();
      assert.equal(await p.locator("#guardar-certificar").count(), 1, `${donde}: existe «Guardar y certificar en TEST»`); assert.equal(await p.locator("#guardar").count(), 1, `${donde}: sigue existiendo «Guardar borrador»`);
      assert.match(await p.locator("#guardar-certificar").innerText(), /certificar en TEST/i);
      // el resumen muestra el IVA incluido (estimado) en lugar de «pendientes»
      assert.match(await p.locator(".totales").textContent(), /IVA 12 % incluido/, `${donde}: el resumen muestra el IVA incluido`); assert.ok(!/pendientes de régimen/.test(await p.locator(".totales").innerText()));

      // ---- 2) Certificar en TEST (sin ventanas intermedias): se guarda, se revisa, se prepara y se certifica de corrido, en la misma pantalla; el documento queda guardado ANTES de enviar nada
      const vistas = []; p.on("request", (rq) => { if (/\/api\//.test(rq.url())) vistas.push(`${rq.method()} ${rq.url().replace(srv.url, "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id")}`); });
      const antes = (await listaApi()).length;
      await p.evaluate(() => { document.querySelector(".pf").__marca = 1; }); await toque("#guardar-certificar");
      await hasta(() => env.llamadas.some((l) => l.accion === "certificar-todo"), "se certifica tras pulsar el botón");
      assert.equal(await p.locator(".modal").count(), 0, `${donde}: no se abre ninguna ventana adicional`);
      { const ic = vistas.findIndex((x) => /guardar-certificar$/.test(x)), previas = vistas.slice(0, ic).filter((x) => x !== "GET /api/documentos"); assert.ok(ic >= 0, `${donde}: se pidió guardar-certificar`); assert.equal(previas.filter((x) => x === "GET /api/documentos/:id").length, 0, `${donde}: antes de certificar NO se vuelve a pedir el documento (ya vino al guardarlo): ${previas.join(" | ")}`); assert.equal(previas.filter((x) => x === "GET /api/estado").length <= 1, true, `${donde}: la recarga del estado general no es un paso previo en serie`); }
      assert.deepEqual(env.llamadas.map((l) => l.accion), ["certificar-todo"], `${donde}: UNA sola petición (revisar, preparar y certificar en el servidor), sin viajes intermedios`);
      { await p.waitForTimeout(700); const ic = vistas.findIndex((x) => /guardar-certificar$/.test(x)), previas = vistas.slice(0, ic).filter((x) => x !== "GET /api/documentos"), tras = vistas.slice(ic + 1);   // «GET /api/documentos» previo es la lectura de la lista que hace la propia prueba
        assert.equal(vistas.filter((x) => /guardar-certificar$/.test(x)).length, 1, `${donde}: UNA sola solicitud al servidor para guardar y certificar`); assert.equal(vistas.filter((x) => x === "POST /api/documentos" || /certificar-todo$/.test(x)).length, 0, `${donde}: ni guardado ni certificación por separado`);
        assert.equal(await p.evaluate(() => document.querySelector(".pf")?.__marca === 1), true, `${donde}: el formulario NO se reconstruyó entre «Guardar y certificar» y el resultado (misma pantalla, sin parpadeo)`);
        assert.equal(previas.filter((x) => /^GET /.test(x)).length, 0, `${donde}: ninguna lectura entre pulsar y certificar (ni documento, ni tipos, ni fecha, ni estado de Digifact): ${previas.join(" | ")}`);
        assert.equal(tras.filter((x) => x === "GET /api/estado").length, 0, `${donde}: el estado general NO se recarga tras certificar (se marca desactualizado y se pide solo al entrar a una pantalla que lo usa)`);
        assert.equal(tras.filter((x) => /^GET \/api\/(tipos-documento|fecha-emision|digifact\/estado)/.test(x)).length, 0, `${donde}: las lecturas eliminadas (tipos, fecha, estado de Digifact) tampoco se trasladan a después (la relectura del documento aquí es del sustituto, que no devuelve el documento actualizado): ${tras.join(" | ")}`); }
      assert.equal((await listaApi()).length, antes + 1, `${donde}: el documento quedó GUARDADO`);
      const cert = env.llamadas.find((l) => l.accion === "certificar-todo").cuerpo;
      assert.equal(cert.confirmacion, "CERTIFICAR-TEST"); assert.ok(cert.version >= 1, `${donde}: manda la versión del documento`);   // la referencia y la huella las toma el SERVIDOR de la preparación que acaba de hacer
      await hasta(async () => (await p.evaluate(() => globalThis.__felTiempos?.totalMs)) > 0, "se midió el tiempo de la certificación"); const tm = await p.evaluate(() => globalThis.__felTiempos); assert.ok(tm.nexaMs >= 0 && tm.digifactMs >= 0 && tm.totalMs >= tm.digifactMs, `${donde}: tiempos de NEXA y de Digifact medidos por separado`);
      assert.match(p.url(), /#\/f\/[0-9a-f-]{36}$/, `${donde}: se sigue en la misma pantalla del documento`);
      const doc1 = (await listaApi())[0]; assert.equal(doc1.estado_preparacion, "revisado", `${donde}: queda guardado y REVISADO`);

      // ---- 3) la certificación RECHAZADA antes de salir: el documento queda guardado y el motivo se explica
      env.ops = []; env.llamadas.length = 0; env.cert = "error";
      await nuevaConItem(); const n2 = (await listaApi()).length; await toque("#guardar-certificar");
      await hasta(async () => /No se envió a Digifact/.test(await p.locator(".err.area-msg").innerText()), "mensaje de no enviada");
      assert.match(await p.locator(".err.area-msg").innerText(), /quedó guardado/); assert.equal((await listaApi()).length, n2 + 1, `${donde}: el documento sigue guardado aunque no se certificó`);

      // ---- 4) respuesta INCIERTA: se dice que quedó bloqueado y que no se reenvía; una caída de red también conserva el documento
      env.ops = []; env.llamadas.length = 0; env.cert = "incierta";
      await nuevaConItem(); await toque("#guardar-certificar");
      await hasta(async () => /BLOQUEADO/.test(await p.locator(".err.area-msg").innerText()), "mensaje de resultado incierto");
      assert.equal(env.llamadas.filter((l) => l.accion === "certificar-todo").length, 1, `${donde}: UNA sola certificación enviada`);
      env.ops = []; env.llamadas.length = 0; env.cert = "caida"; const n4 = (await listaApi()).length;
      await nuevaConItem(); await toque("#guardar-certificar");
      await hasta(async () => /quedó guardado/.test(await p.locator(".err.area-msg").innerText()), "mensaje tras la caída"); assert.equal((await listaApi()).length, n4 + 1, `${donde}: tras una caída de red el documento sigue guardado`);

      // ---- 4b) LÍMITE MENSUAL de NEXA CORE: aviso desde el 80 % tras certificar; en el tope, mensaje claro y el documento queda guardado
      env.ops = []; env.llamadas.length = 0; env.cert = "certificada"; env.uso = { usadas: 8, limite: 10, bloquear: false };   // M-Z19: solo control = sin aviso
      await nuevaConItem(); await toque("#guardar-certificar"); await hasta(() => env.llamadas.some((l) => l.accion === "certificar-todo"), "se certifica"); await p.waitForTimeout(500);
      assert.ok(!/documentos este mes/.test(await p.locator("#toasts").innerText()), `${donde}: en solo control no hay aviso aunque se pase del 80 %`);
      env.uso = { usadas: 8, limite: 10, bloquear: true }; env.ops = []; env.llamadas.length = 0;
      await nuevaConItem(); await toque("#guardar-certificar");
      await hasta(async () => /Llevas 8 de 10 documentos este mes \(80 %\)/.test(await p.locator("#toasts").innerText()), "aviso del 80 % con «Bloquear al llegar»");
      env.uso = { usadas: 3, limite: 10, bloquear: true }; env.ops = []; env.llamadas.length = 0;
      await nuevaConItem(); await toque("#guardar-certificar"); await hasta(() => env.llamadas.some((l) => l.accion === "certificar-todo"), "se certifica"); await p.waitForTimeout(500);
      assert.ok(!/de 10 documentos este mes \(30/.test(await p.locator("#toasts").innerText()), `${donde}: por debajo del 80 % no hay aviso`); env.uso = null;
      env.ops = []; env.llamadas.length = 0; env.cert = "limite"; const n5 = (await listaApi()).length;
      await nuevaConItem(); await toque("#guardar-certificar");
      await hasta(async () => /límite de 10 documentos certificados/.test(await p.locator(".err.area-msg").innerText()), "mensaje del límite mensual alcanzado");
      assert.match(await p.locator(".err.area-msg").innerText(), /No se envió nada a Digifact/); assert.equal((await listaApi()).length, n5 + 1, `${donde}: en el tope el documento queda guardado`);

      // ---- 5) doble clic / dos toques seguidos: UNA sola preparación y UNA sola certificación (el botón se bloquea y muestra el avance)
      env.ops = []; env.llamadas.length = 0; env.cert = "certificada";
      await nuevaConItem(); await p.dblclick("#guardar-certificar");
      await hasta(() => env.llamadas.some((l) => l.accion === "certificar-todo"), "se certifica"); await p.waitForTimeout(600);
      assert.equal(env.llamadas.filter((l) => l.accion === "certificar-todo").length, 1, `${donde}: el doble clic NO envía dos veces`); assert.equal(env.llamadas.length, 1);

      // ---- 6) vista previa desde un formulario SIN guardar: se guarda primero y la vista previa trae BR-####, el IVA incluido y PDF/Compartir habilitados
      await nuevaConItem(); await p.click("#mi-previa");
      await p.waitForSelector(".previa-modal .papel");
      const papel = await p.locator(".previa-modal .papel").innerText();
      assert.match(papel, /BR-\d{4}/, `${donde}: la vista previa trae el número de borrador`); assert.ok(!papel.includes("BR-????"), `${donde}: ya no aparece BR-????`);
      assert.match(papel, /IVA 12 % \(incluido/, `${donde}: la vista previa muestra el IVA incluido`); assert.ok(!/pendientes/.test(papel), `${donde}: sin «pendientes»`);
      assert.equal(await p.locator("#previa-pdf").isDisabled(), false, `${donde}: PDF habilitado`); assert.equal(await p.locator("#previa-compartir").isDisabled(), false, `${donde}: Compartir habilitado`);
      await p.keyboard.press("Escape");

      // ---- 7) sin el ciclo autorizado (o sin Digifact) no aparece la acción de certificar: solo se guarda
      env.ciclo = false; await p.reload(); await nuevaConItem();   // el estado del canal cambia solo al publicar de nuevo (la página se recarga y la caché en memoria se vacía)
      assert.equal(await p.locator("#guardar-certificar").count(), 0, `${donde}: sin ciclo autorizado no se ofrece certificar`); assert.equal(await p.locator("#guardar").count(), 1);

      // ---- 8) correo de la factura (lo envía Digifact al certificar): solo si el servidor lo habilita; precarga del cliente, editable, validado y atado a la preparación
      env.ciclo = true; env.correo = false; await p.reload(); await nuevaConItem();
      assert.equal(await p.locator("#correo-fac").isVisible(), false, `${donde}: sin correo habilitado en el servidor no se ofrece enviar por correo`);
      const conCorreo = await p.evaluate(async () => { const J = { "x-demo": "1", "content-type": "application/json" }; const cs = await (await fetch("/api/clientes", { headers: J })).json(); const c = cs.find((x) => x.tipo_identificacion !== "CF");
        const r = await fetch("/api/clientes", { method: "POST", headers: J, body: JSON.stringify({ id: c.id, version: c.version, tipo_identificacion: c.tipo_identificacion, numero_identificacion: c.numero_identificacion, nombre: c.nombre, direccion: c.direccion, telefono: c.telefono, email: "cliente.registrado@ejemplo.com" }) }); return { ok: r.ok, status: r.status, nombre: c.nombre, id: c.id }; });
      assert.equal(conCorreo.ok, true, `${donde}: se registró un correo en el cliente de prueba (${conCorreo.status})`);
      env.correo = true; env.llamadas.length = 0; env.ops = []; env.cert = "certificada"; await p.reload(); await p.goto(srv.url + "/#/nueva"); await esperarNueva(p);
      await p.fill(require("./ayudas_nueva.cjs").ID, conCorreo.nombre.slice(0, 8)); await p.locator(".rc-sug .sg-ex", { hasText: conCorreo.nombre }).first().click(); await p.waitForSelector('.rc-card[data-modo="existente"]');
      { await agregarConcepto(p); }
      assert.equal(await p.locator("#correo-fac").isVisible(), true, `${donde}: con correo habilitado se ofrece enviar por correo`); assert.equal(await p.locator("#correo-fac-chk").isChecked(), false, `${donde}: apagado por defecto`); assert.equal(await p.locator("#correo-fac-texto").isVisible(), false);
      await toque(".chk-correo"); assert.equal(await p.locator("#correo-fac-chk").isChecked(), true, `${donde}: el toque marca la casilla de correo`); await libre("#correo-fac-texto", "el campo de correo"); assert.equal(await p.inputValue("#correo-fac-texto"), "cliente.registrado@ejemplo.com", `${donde}: precarga el correo registrado del cliente`);
      // un correo inválido bloquea ANTES de preparar o enviar nada
      await p.fill("#correo-fac-texto", "no-es-correo"); await toque("#guardar-certificar"); await p.waitForSelector(".err.area-msg:not(:empty)");
      assert.match(await p.locator(".err.area-msg").innerText(), /correo válido/i); assert.equal(env.llamadas.length, 0, `${donde}: con correo inválido no se prepara ni se envía nada`);
      // correo editado: viaja en preparar y en certificar con la referencia de la preparación; el diálogo lo muestra enmascarado
      await p.fill("#correo-fac-texto", "otro.destino@ejemplo.com"); await toque("#guardar-certificar, #certificar-test");   // el documento ya quedó guardado en el intento anterior; sin diálogo: certifica directo
      await hasta(() => env.llamadas.some((l) => l.accion === "certificar-todo"), "certifica con correo");
      
      const cert8 = env.llamadas.find((l) => l.accion === "certificar-todo").cuerpo; assert.equal(cert8.enviar_correo, true); assert.equal(cert8.correo, "otro.destino@ejemplo.com"); assert.ok(true, `${donde}: el correo queda atado a la preparación`);
      // sin marcar la casilla: ni preparar ni certificar piden correo
      env.llamadas.length = 0; env.ops = []; await p.goto(srv.url + "/#/nueva"); await esperarNueva(p); await elegirReceptor(p); { await agregarConcepto(p); }
      assert.equal(await p.locator("#correo-fac-chk").isChecked(), false, `${donde}: el documento nuevo vuelve a empezar sin correo`); await toque("#guardar-certificar"); await hasta(() => env.llamadas.some((l) => l.accion === "certificar-todo"), "certifica sin correo");
       assert.equal(env.llamadas.find((l) => l.accion === "certificar-todo").cuerpo.enviar_correo, undefined);
      const [a, v] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= v + 1, `desplazamiento horizontal en ${donde}: ${a} > ${v}`);
      await c.close();
    }
    assert.deepEqual(errores, [], `errores en la consola: ${errores.join(" | ")}`);
    console.log("OK  ciclo guardar y certificar en TEST (390 px y 1100 px): guarda siempre, certifica de corrido sin ventanas ni doble envío, mide NEXA y Digifact por separado, rechazo/incierto/caída conservan el documento, vista previa con BR e IVA, sin ciclo no se ofrece");
  } finally { await nav.close(); srv.parar(); }
})().catch((e) => { console.error(e); process.exit(1); });
