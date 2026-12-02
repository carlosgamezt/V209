// PRUEBA HOSPEDADA del ARRANQUE (M-Z11 + ruta /api/arranque), contra la página publicada de nexa-fel-test y la Data API real, con una SESIÓN AUTENTICADA real (emisor de prueba). No certifica ni llama a Digifact; no imprime tokens ni cookies.
//   FEL_PRUEBA_URL=https://<página>.pages.dev FEL_PRUEBA_PUB=https://<ref>.supabase.co FEL_PRUEBA_ANON=… FEL_PRUEBA_TOKEN=… FEL_PRUEBA_EMISOR='correo|clave' deno run -A nube/prueba_arranque.ts
import { JarraCookies } from "./jarra_cookies.ts";
const url = (Deno.env.get("FEL_PRUEBA_URL") ?? "").replace(/\/$/, ""), pub = (Deno.env.get("FEL_PRUEBA_PUB") ?? "").replace(/\/$/, ""), anon = Deno.env.get("FEL_PRUEBA_ANON") ?? "", token = Deno.env.get("FEL_PRUEBA_TOKEN") ?? "";
const [correo, clave] = (Deno.env.get("FEL_PRUEBA_EMISOR") ?? "").split("|");
if (!/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(url) || !pub || !anon || !token || !correo || !clave) { console.error("Faltan variables de la prueba."); Deno.exit(1); }
const fallos: string[] = []; const ok = (c: boolean, m: string) => { console.log(`${c ? "OK   " : "FALLO"} ${m}`); if (!c) fallos.push(m); };
// deno-lint-ignore no-explicit-any
type J = Record<string, any>;
class Cli { jarra = new JarraCookies();
  async ll(m: string, ruta: string, cuerpo?: unknown, extra: Record<string, string> = {}) {
    const t0 = performance.now(), r = await fetch(url + ruta, { method: m, redirect: "manual", headers: { "x-demo": "1", "content-type": "application/json", ...(this.jarra.cabecera() ? { cookie: this.jarra.cabecera() } : {}), ...extra }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    this.jarra.guardar(r.headers.getSetCookie()); const t = await r.text(); let json: J = {}; try { json = JSON.parse(t); } catch { /* sin cuerpo */ }
    return { status: r.status, json, bytes: t.length, ms: Math.round(performance.now() - t0), st: r.headers.get("server-timing") ?? "" };
  } }
const fn = (st: string) => Number(/(?:^|,\s*)fn;dur=([\d.]+)/.exec(st)?.[1] ?? NaN);
const e = new Cli(); const l = await e.ll("POST", "/api/auth/login", { correo, clave });
ok(l.status === 200 && l.json.autenticado === true, "sesión autenticada real: el emisor de prueba entra con correo y contraseña");
if (!(l.status === 200 && l.json.autenticado === true)) { console.error("No se continúa sin sesión."); Deno.exit(1); }
// 1) /api/arranque SIN la cabecera de personas de la demostración: sesión + estado indispensable en UNA solicitud
const a = await e.ll("GET", "/api/arranque");
ok(a.status === 200, `/api/arranque responde 200 con sesión (HTTP ${a.status}${a.status === 200 ? "" : " · " + String(a.json.codigo ?? "").slice(0, 40)})`);
ok(Array.isArray(a.json.establecimientos) && a.json.establecimientos.length >= 1 && Array.isArray(a.json.permisos) && a.json.permisos.length > 0 && !!a.json.usuario && !!a.json.empresa, "trae lo indispensable: persona, empresa, permisos y establecimientos");
ok(!("clientes" in a.json) && !("conceptos" in a.json) && a.json.catalogos === false, "NO trae los catálogos de clientes ni de productos (la base tampoco los lee: api.estado_basico)");
ok(typeof a.json.pendientes_total === "number", `trae el contador de pendientes de la campana (${String(a.json.pendientes_total)}) sin descargar el listado`);
console.log(`INFO  /api/arranque: ${a.ms} ms desde el ejecutor de CI, ${a.bytes} bytes; Server-Timing fn=${fn(a.st)} ms`);
// 2) la validación de cabeceras del servidor sigue intacta: con la cabecera de la demostración se rechaza
const d = await e.ll("GET", "/api/arranque", undefined, { "x-demo-usuario": "ana" }); ok(d.status === 400, `con la cabecera de personas de la demostración el servidor RECHAZA (HTTP ${d.status})`);
// 3) sin sesión: 401 (la interfaz cae al camino anterior con motivo registrado)
const s = await new Cli().ll("GET", "/api/arranque"); ok(s.status === 401, `sin sesión responde 401 (HTTP ${s.status})`);
// 4) /api/estado completo SIN cambios (Nueva factura, Clientes y Productos): trae los catálogos y los mismos establecimientos
const f = await e.ll("GET", "/api/estado"); ok(f.status === 200 && Array.isArray(f.json.clientes) && Array.isArray(f.json.conceptos), `/api/estado completo conserva clientes y productos (clientes=${f.json.clientes?.length}, productos=${f.json.conceptos?.length})`);
ok(JSON.stringify(f.json.establecimientos) === JSON.stringify(a.json.establecimientos), "los establecimientos de arranque y del estado completo son idénticos");
console.log(`INFO  /api/estado completo: ${f.ms} ms, ${f.bytes} bytes; Server-Timing fn=${fn(f.st)} ms (arranque ${a.bytes} bytes)`);
// 5) el contador de pendientes coincide con el total del listado de pendientes
const p = await e.ll("GET", "/api/documentos?pagina=1&tam=25&categoria=pendientes"); ok(p.status === 200 && p.json.total === a.json.pendientes_total, `el contador del arranque (${String(a.json.pendientes_total)}) coincide con el total del listado de pendientes (${String(p.json.total)})`);
// 6) Data API REAL: api.estado_basico con el JWT de la persona (envoltorios y privilegios); sin sesión, denegada
{ const em = await e.ll("GET", "/api/documentos?pagina=1&tam=25&categoria=emitidos"); const it = (em.json?.items ?? []) as Array<Record<string, unknown>>; const dg = it.filter((x) => x.serie && x.autorizacion_sat && !String(x.autorizacion_sat).startsWith("SIM-"));
  ok(em.status === 200, `listado de emitidos responde 200 (${it.length} documentos en la página)`);
  if (dg.length) ok(dg.every((x) => x.canal_nombre === "Digifact" && x.canal_ambiente === "test" && x.canal_id === "digifact"), `canal REAL en el listado: ${dg.length} certificados muestran Digifact · test registrado por el servidor (no deducido del prefijo)`); else console.log("  --  esta persona no ve certificados de Digifact en la primera página: el canal real no se pudo comprobar aquí"); }
const rpc = async (nombre: string, bearer: string) => { const r = await fetch(`${pub}/rest/v1/rpc/${nombre}`, { method: "POST", headers: { apikey: anon, authorization: `Bearer ${bearer}`, "content-type": "application/json", "content-profile": "api", "accept-profile": "api" }, body: "{}" }); let j: J | null = null; try { j = await r.json(); } catch { /* */ } return { status: r.status, json: j }; };
const b = await rpc("estado_basico", token), c = await rpc("estado_catalogos", token);
ok(b.status === 200 && JSON.stringify(Object.keys(b.json ?? {}).sort()) === JSON.stringify(["establecimientos", "parametros"]), `Data API real: api.estado_basico entrega solo establecimientos y parámetros (HTTP ${b.status})`);
ok(c.status === 200 && JSON.stringify(c.json?.establecimientos) === JSON.stringify(b.json?.establecimientos) && JSON.stringify(c.json?.parametros) === JSON.stringify(b.json?.parametros), "Data API real: coincide con las mismas partes de api.estado_catalogos");
const sin = await rpc("estado_basico", anon); ok(sin.status >= 400, `Data API real: sin sesión (llave pública) api.estado_basico es DENEGADA (HTTP ${sin.status})`);
await e.ll("POST", "/api/auth/logout", {});
if (fallos.length) { console.error(`\n${fallos.length} comprobación(es) fallaron`); Deno.exit(1); }
console.log("\nVERIFICACIÓN DEL ARRANQUE HOSPEDADO OK");
