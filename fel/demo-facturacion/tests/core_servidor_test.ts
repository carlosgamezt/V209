// FEL como módulo remoto de NEXA CORE · de extremo a extremo con el SERVIDOR REAL de FEL (proceso aparte, FEL_CORE=1, base en memoria con la propuesta M-CORE) frente a la pasarela REAL de CORE servida por HTTP local
// sobre un CORE simulado. Comprueba el cableado (servidor.ts → API → sesiones → trabajador), el aprovisionamiento por el trabajador programado, el pase, la revocación por TTL y que la clave privada no se imprime.
// Todo local y simulado. Uso: deno test -A tests/core_servidor_test.ts
import assert from "node:assert/strict";
import { CoreSimulado } from "./core/core_simulado.ts";
import { todos } from "./core/montaje.ts";

const RAIZ = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const esperar = async (cond: () => boolean | Promise<boolean>, ms: number, que: string) => { const lim = Date.now() + ms; while (Date.now() < lim) { if (await cond()) return; await dormir(100); } throw new Error("tiempo agotado esperando: " + que); };

Deno.test({ name: "servidor real con FEL_CORE=1: trabajador aprovisiona, pase abre sesión sin contraseña, la revocación en CORE la corta; el inicio de sesión de siempre sigue igual", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  const core = new CoreSimulado(), kid = "kid-e2e-1", privada = await core.registrarModulo("fel", kid), http = core.servir();
  const E = core.empresa({ id: "c0000000-0000-4000-8000-0000000000e1", nombre_comercial: "Empresa E2E", razon_social: "Empresa E2E, S.A.", nit: "9990001-1" }), admin = "b0000000-0000-4000-8000-0000000000e1";
  core.persona(admin, "Administrador E2E"); core.miembro(E, admin, "fel", todos); core.encolar(E, "fel", "activar", { emision_real_habilitada: false, admin_inicial: admin, admin_inicial_nombre: "Administrador E2E" });
  const sesionCore = core.iniciarSesionCore(admin);
  const puerto = 9800 + Math.floor(Math.random() * 90);
  const hijo = new Deno.Command(Deno.execPath(), { args: ["run", "-A", "servidor.ts", `--puerto=${puerto}`], cwd: RAIZ, env: { FEL_AGENTE_SUPERVISOR_MS: "60000", FEL_CORE: "1", FEL_CORE_URL: http.url, FEL_CORE_KID: kid, FEL_CORE_CLAVE_PRIVADA: privada, FEL_CORE_TTL_S: "2", FEL_CORE_APROV_MS: "1000", FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN: "0" }, stdout: "piped", stderr: "piped" }).spawn();
  let salida = ""; const dec = new TextDecoder(); const leer = async (s: ReadableStream<Uint8Array>) => { for await (const t of s) salida += dec.decode(t); }; const lecturas = [leer(hijo.stdout), leer(hijo.stderr)];
  try {
    await esperar(() => salida.includes("Supervisor de órdenes iniciado") || salida.includes("Error"), 120_000, "arranque del servidor"); assert.ok(salida.includes("NEXA CORE: módulo remoto «fel» ACTIVO"), "arranque con CORE:\n" + salida);
    const base = `http://127.0.0.1:${puerto}`;
    const llamar = async (m: string, ruta: string, cuerpo?: unknown, cookie?: string) => { const r = await fetch(base + ruta, { method: m, headers: { "x-demo": "1", "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }); const t = await r.text(); let json: any = null; try { json = JSON.parse(t); } catch { /* sin cuerpo */ } return { status: r.status, json, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? null }; }; // deno-lint-ignore no-explicit-any
    // 1) el trabajador programado toma el aprovisionamiento por la pasarela firmada y confirma a CORE
    await esperar(() => core.aprovs[0].estado === "completado", 30_000, "aprovisionamiento completado por el trabajador"); assert.ok(core.modulosActivos.has(`${E}|fel`));
    // 2) el navegador (con su sesión de CORE) obtiene el pase y lo presenta a FEL: sesión sin contraseña
    const x = await core.emitirPase(admin, E, "fel", sesionCore); const r = await llamar("POST", "/api/core/pase", x); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.ok(r.cookie?.startsWith("fel_sid="));
    assert.equal((await llamar("GET", "/api/estado", undefined, r.cookie!)).status, 200);
    assert.equal((await llamar("POST", "/api/core/pase", x)).status, 401, "el mismo pase no sirve dos veces");
    // 3) el inicio de sesión independiente de FEL no cambió
    const ana = await llamar("POST", "/api/sesion/entrar", { usuario: "ana", clave: "demo1234" }); assert.equal(ana.status, 200); assert.equal((await llamar("GET", "/api/estado", undefined, ana.cookie!)).status, 200);
    assert.equal((await llamar("POST", "/api/sesion/entrar", { usuario: "ana", clave: "mal" })).status, 401);
    // 4) CORE revoca: dentro de TTL (2 s) + margen, FEL corta; la persona de CORE sin pase nuevo no vuelve a entrar
    core.quitarPermiso(E, admin, "fel", "documentos.ver");
    await esperar(async () => (await llamar("GET", "/api/estado", undefined, r.cookie!)).status === 401, 15_000, "corte por revocación en CORE");
    assert.equal((await llamar("GET", "/api/estado", undefined, ana.cookie!)).status, 200, "las demás sesiones no se tocan");
    // 5) la clave privada del módulo jamás aparece en lo que imprime el servidor
    assert.ok(!salida.includes(privada), "la clave privada no se imprime");
  } finally {
    try { hijo.kill("SIGTERM"); } catch { /* ya terminó */ }
    await Promise.race([hijo.status, dormir(5000)]); try { hijo.kill("SIGKILL"); } catch { /* ya terminó */ }
    await Promise.allSettled(lecturas); await http.cerrar();
  }
} });
