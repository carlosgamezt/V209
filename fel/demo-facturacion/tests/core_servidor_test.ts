// FEL como módulo remoto de NEXA CORE (v2) · CABLEADO: el servidor local de pruebas como PROCESO aparte (tests/servidor_core.ts: web real + BFF de Supabase Auth + módulo de CORE + GoTrue y CORE simulados), la función de nube (nube/funcion.ts)
// con sus guardas de arranque y apagado por defecto, el `tick` de nexa-sys con el trabajador de CORE (conteos solamente) y guardas ESTÁTICAS de que la función de usuarios no conoce ni la credencial de sistema ni las funciones del trabajador.
// Todo local y simulado (127.0.0.1; sin red externa, sin CORE ni Supabase reales). Uso: deno test -A tests/core_servidor_test.ts
import assert from "node:assert/strict";
import { entornoAuth, APIKEY } from "./entorno_auth.ts";
import { crearManejador } from "../nube/funcion.ts";
import { crearManejadorSistema } from "../src/sistema.ts";
import { generarClavesModulo } from "../src/core_sdk.ts";
import type { BdDemo } from "../src/bd.ts";

const RAIZ = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const opts = { sanitizeOps: false, sanitizeResources: false };
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const esperar = async (cond: () => boolean | Promise<boolean>, ms: number, que: string) => { const lim = Date.now() + ms; while (Date.now() < lim) { if (await cond()) return; await dormir(100); } throw new Error("tiempo agotado esperando: " + que); };

Deno.test({ name: "servidor como PROCESO: el pase abre una sesión REAL de Auth (cookies HttpOnly+Secure+Strict), no se reutiliza y la revocación en CORE la corta; sin contraseñas en reposo", ...opts, fn: async () => {
  const puerto = 9700 + Math.floor(Math.random() * 90), base = `http://127.0.0.1:${puerto}`;
  const hijo = new Deno.Command(Deno.execPath(), { args: ["run", "-A", "tests/servidor_core.ts", `--puerto=${puerto}`, "--ttl-ms=3000"], cwd: RAIZ, stdout: "piped", stderr: "piped" }).spawn();
  let salida = ""; const dec = new TextDecoder(); const leer = async (s: ReadableStream<Uint8Array>) => { for await (const t of s) salida += dec.decode(t); }; const lecturas = [leer(hijo.stdout), leer(hijo.stderr)];
  try {
    await esperar(() => salida.includes("Abre:") || salida.includes("Error"), 180_000, "arranque del servidor"); assert.ok(salida.includes("CORE_ESCENARIO"), "arranque con el escenario:\n" + salida.slice(0, 600));
    const esc = JSON.parse(/CORE_ESCENARIO (\{.*\})/.exec(salida)![1]) as { empresa: string; admin: string; lectora: string; nativa: { correo: string } };
    const llamar = async (m: string, ruta: string, cuerpo?: unknown, cookie?: string) => { const r = await fetch(base + ruta, { method: m, headers: { "x-demo": "1", origin: base, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }); const t = await r.text(); let json: any = null; try { json = JSON.parse(t); } catch { /* sin cuerpo */ } const cs = r.headers.getSetCookie(); return { status: r.status, json, cs, cookie: cs.length && !cs.some((c) => /Max-Age=0/.test(c)) ? cs.map((c) => c.split(";")[0]).join("; ") : null }; }; // deno-lint-ignore no-explicit-any
    const sim = async (r: string) => await (await fetch(base + "/__sim/core/" + r)).json();
    assert.equal((await llamar("GET", "/api/sesion")).json.autenticado, false);
    const x = await sim(`pase?user=${esc.admin}`); const r = await llamar("POST", "/api/core/pase", x); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.origen, "core");
    assert.ok(r.cs.length === 2 && r.cs.every((c) => /HttpOnly/.test(c) && /Secure/.test(c) && /SameSite=Strict/.test(c)), "cookies de Auth: HttpOnly + Secure + SameSite=Strict");
    assert.equal((await llamar("GET", "/api/sesion", undefined, r.cookie!)).json.autenticado, true); assert.equal((await llamar("GET", "/api/estado", undefined, r.cookie!)).status, 200);
    assert.equal((await llamar("POST", "/api/core/pase", x)).status, 401, "el mismo pase no sirve dos veces");
    const e0 = await sim("estado"); assert.equal(e0.contrasenas, 0, "ninguna contraseña en reposo"); assert.equal(e0.canjes, 2);
    // CORE revoca: pasado el TTL (3 s simulados), FEL corta; el trabajador deja el estado limpio
    await sim(`quitar?user=${esc.admin}&permiso=documentos.ver`); await sim("avanzar?ms=4000");
    await esperar(async () => (await llamar("GET", "/api/estado", undefined, r.cookie!)).status === 401, 15_000, "corte por revocación en CORE");
    const tk = await sim("tick"); assert.equal(tk.estado, "ok"); assert.equal((await sim("estado")).contrasenas, 0);
    // la persona sin vínculo no entra (queda una solicitud); el inicio de sesión de siempre sigue (la cuenta nativa pide el código de dos pasos)
    const y = await sim(`pase?user=${esc.lectora}`); const sv = await llamar("POST", "/api/core/pase", y); assert.equal(sv.status, 403); assert.equal(sv.json.codigo, "sin_vinculo"); assert.equal(sv.cookie, null);
    assert.equal((await llamar("POST", "/api/auth/login", { correo: esc.nativa.correo, clave: "Clave-nativa-de-prueba-1234" })).json.mfa_requerido, true);
    assert.ok(!/CLAVE-PRIVADA|clave_privada/i.test(salida), "el servidor no imprime claves");
  } finally {
    try { hijo.kill("SIGTERM"); } catch { /* ya terminó */ }
    await Promise.race([hijo.status, dormir(5000)]); try { hijo.kill("SIGKILL"); } catch { /* ya terminó */ }
    await Promise.allSettled(lecturas);
  }
} });

Deno.test({ name: "nube/funcion.ts: FEL_CORE apagado por defecto; con FEL_CORE=1 exige FEL_AUTH=supabase y la propuesta M-CORE (se niega a arrancar, sin dejar nada a medias) y, bien configurado, atiende el pase", ...opts, fn: async () => {
  const e = await entornoAuth({ sinApi: true }); await e.bd.ejecutar("insert into public.demo_entorno default values");   // la base de pruebas «ya aprovisionada» (marcador): la función arranca como en la nube
  const bdPg = { ...e.bd, tipo: "pg" as const } as BdDemo;
  const SECRETO = "s".repeat(40), HOST = "nexa-demo.example.com";
  const consola = console.error, log = console.log; const vistos: string[] = []; console.error = (...a: unknown[]) => { vistos.push(a.map(String).join(" ")); }; console.log = (...a: unknown[]) => { vistos.push(a.map(String).join(" ")); };
  const base: Record<string, string> = { FEL_PROXY_SECRETO: SECRETO, FEL_DEMO_BD_URL: "postgres://prueba@127.0.0.1:1/x", FEL_DEMO_HOSTS: HOST };
  const auth: Record<string, string> = { ...base, FEL_AUTH: "supabase", FEL_DATOS: "dataapi", FEL_IDENTIDAD_SESION: "1", FEL_DATA_API_URL: "http://127.0.0.1:54321", FEL_DATA_API_KEY: APIKEY, FEL_JWKS_URL: "http://127.0.0.1:54321/jwks" };
  const pet = (env: Record<string, string>, ruta: string, o: RequestInit = {}) => crearManejador({ get: (k) => env[k] }, bdPg)(new Request(`http://127.0.0.1/nexa-demo${ruta}`, { ...o, headers: { "x-nexa-proxy": SECRETO, "x-nexa-host": HOST, "x-nexa-ip": "1.1.1.1", ...((o.headers as Record<string, string>) ?? {}) } }));
  const clave = (await generarClavesModulo()).privada;
  try {
    // sin FEL_CORE: la función es la de siempre (la ruta del pase no existe: es una ruta de API cualquiera sin sesión)
    const sinCore = await pet(auth, "/api/core/pase", { method: "POST", headers: { "x-demo": "1", "content-type": "application/json", origin: `https://${HOST}` }, body: JSON.stringify({ pase: "a".repeat(40), verificador: "b".repeat(40) }) });
    assert.equal(sinCore.status, 401, "FEL_CORE ausente: no cambia nada");
    // FEL_CORE=1 sin Supabase Auth: se niega a arrancar (503 genérico) y dice por qué SOLO en el registro, sin secretos
    const cfg = { FEL_CORE: "1", FEL_CORE_URL: "http://127.0.0.1:1/core", FEL_CORE_KID: "kid-fel-1", FEL_CORE_CLAVE_PRIVADA: clave };
    const r1 = await pet({ ...base, FEL_DEMO_MFA_SEMILLAS: "maestro=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP,maestro2=KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU", ...cfg }, "/api/sesion"); assert.equal(r1.status, 503); assert.ok(vistos.some((v) => v.includes("FEL_CORE=1 exige FEL_AUTH=supabase")));
    // FEL_CORE=1 con Auth pero la base SIN M-CORE: se niega
    vistos.length = 0; const r2 = await pet({ ...auth, ...cfg }, "/api/sesion"); assert.equal(r2.status, 503); assert.ok(vistos.some((v) => v.includes("propuesta M-CORE")), vistos.join("|"));
    // con M-CORE aplicada y bien configurado: el módulo atiende el pase (la pasarela local no existe: «CORE no disponible», nunca «pase malo»), con cabecera de la aplicación y origen propio
    await e.db.exec(await Deno.readTextFile(`${RAIZ}../docs/multiempresa/propuesta/M-CORE_integracion_core.sql`));
    vistos.length = 0; const r3 = await pet({ ...auth, ...cfg }, "/api/core/pase", { method: "POST", headers: { "x-demo": "1", "content-type": "application/json", origin: `https://${HOST}` }, body: JSON.stringify({ pase: "a".repeat(40), verificador: "b".repeat(40) }) });
    assert.equal(r3.status, 502, await r3.clone().text()); assert.equal((await r3.json()).codigo, "core_no_disponible"); assert.ok(vistos.some((v) => v.includes("NEXA CORE: módulo remoto «fel» ACTIVO")));
    const sinCab = await pet({ ...auth, ...cfg }, "/api/core/pase", { method: "POST", headers: { "content-type": "application/json", origin: `https://${HOST}` }, body: JSON.stringify({ pase: "a".repeat(40), verificador: "b".repeat(40) }) }); assert.equal(sinCab.status, 403, "sin x-demo");
    const otroOrigen = await pet({ ...auth, ...cfg }, "/api/core/pase", { method: "POST", headers: { "x-demo": "1", "content-type": "application/json", origin: "https://sitio-ajeno.example" }, body: JSON.stringify({ pase: "a".repeat(40), verificador: "b".repeat(40) }) }); assert.equal(otroOrigen.status, 403, "otro origen");
    // configuración inválida: se niega, sin imprimir la clave privada
    vistos.length = 0; const r4 = await pet({ ...auth, ...cfg, FEL_CORE_LEASE_S: "10" }, "/api/sesion"); assert.equal(r4.status, 503);
    assert.ok(!vistos.join("\n").includes(clave) && !(await r4.text()).includes(clave), "la clave privada nunca sale");
  } finally { console.error = consola; console.log = log; await e.bd.cerrar(); }
} });

Deno.test({ name: "nube/sistema.ts: el tick lleva el ciclo del trabajador de CORE solo si se entrega (conteos solamente); sin él, la respuesta es la de siempre", ...opts, fn: async () => {
  const SEC = "secreto-de-sistema-para-pruebas-0123456789"; const bd = { rpc: async () => [] } as unknown as BdDemo;
  const pet = (h: (r: Request) => Promise<Response>) => h(new Request("http://x/tick", { method: "POST", headers: { "x-nexa-sys-secreto": SEC } }));
  const sin = await (await pet(crearManejadorSistema({ sys: () => bd, secreto: SEC }))).json(); assert.ok(!("core" in sin), "sin FEL_CORE el tick no cambia");
  const con = await (await pet(crearManejadorSistema({ sys: () => bd, secreto: SEC, core: async () => ({ estado: "ok", tomados: 1, vinculados: 2 }) }))).json(); assert.deepEqual(con.core, { estado: "ok", tomados: 1, vinculados: 2 });
  const roto = await (await pet(crearManejadorSistema({ sys: () => bd, secreto: SEC, core: async () => { throw new Error("postgres://nexa_sys.ref:CLAVE-SECRETA@host/db"); } }))).text(); assert.deepEqual(JSON.parse(roto).core, { estado: "error" }); assert.ok(!/CLAVE-SECRETA|postgres:/.test(roto), "un fallo del trabajador no filtra detalles");
  // el cableado de nexa-sys solo nombra variables (nunca valores) y usa la llave de servicio SOLO ahí
  const t = await Deno.readTextFile(RAIZ + "nube/sistema.ts"); assert.match(t, /FEL_CORE.*=== "1"/); assert.match(t, /SUPABASE_SERVICE_ROLE_KEY/); assert.match(t, /FEL_CORE_APAGAR/); assert.match(t, /fel_sys_core_apagar/, "apagado completo sin psql desde el tick"); assert.ok(!/eyJ[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9]{10,}/.test(t), "sin valores");
} });

Deno.test({ name: "guardas ESTÁTICAS: la función de usuarios con FEL_CORE no importa el trabajador, no nombra las funciones del sistema de CORE ni crea usuarios; el trabajador y la llave de servicio no están en su grafo", ...opts, fn: async () => {
  async function importaciones(archivo: string, vistos = new Set<string>()): Promise<Set<string>> {
    if (vistos.has(archivo)) return vistos; let t = ""; try { t = await Deno.readTextFile(archivo); } catch { return vistos; } vistos.add(archivo);
    for (const m of t.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+\.ts)["']/g)) await importaciones(new URL(m[1], "file://" + archivo).pathname, vistos); return vistos;
  }
  const grafo = new Set<string>(); for (const f of ["nube/funcion.ts", "nube/funcion_entrada.ts"]) await importaciones(RAIZ + f, grafo);
  const nombres = [...grafo].map((f) => f.replace(RAIZ, "")); assert.ok(nombres.includes("src/core_modulo.ts"), "el módulo de CORE forma parte de la función de usuarios (se carga solo con FEL_CORE=1)");
  assert.ok(!nombres.includes("src/core_aprovisionar.ts"), "el trabajador NO está en la función de usuarios"); assert.ok(!nombres.some((n) => /(^|\/)sistema\.ts$/.test(n)), "ni el manejador de sistema");
  const modulo = await Deno.readTextFile(RAIZ + "src/core_modulo.ts");
  for (const [re, que] of [[/fel_sys_core_/, "funciones del sistema de CORE"], [/crearUsuario|creadorAdminApi|SERVICE_ROLE/, "alta de usuarios o llave de servicio"], [/fel_core_vincular|fel_sys_/, "vincular desde el servidor de usuarios"], [/FEL_SYS_/, "credencial de sistema"]] as const) assert.ok(!re.test(modulo), `src/core_modulo.ts no debe nombrar: ${que}`);
  // lo que el servidor de usuarios SÍ llama de la base (rol nexa_app): solo las fel_core_* de la lista cerrada
  const llamadas = new Set([...modulo.matchAll(/o\.rpc\("(fel_[a-z_]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...llamadas].sort(), ["fel_core_credencial_abrir", "fel_core_credencial_anular", "fel_core_credencial_confirmar", "fel_core_lease_renovar", "fel_core_rechazo_registrar", "fel_core_revocar", "fel_core_sesion_de_auth", "fel_core_solicitud_registrar", "fel_core_vinculo"], "lista cerrada de funciones que usa el servidor de usuarios");
} });
