// MEDICIÓN DE RENDIMIENTO de NEXA FEL hospedado (nexa-fel-test), desde fuera y con la infraestructura real: Cloudflare Pages → Supabase (borde, función, Data API, pooler, base) → Digifact TEST.
//   FEL_PRUEBA_URL=https://<página>.pages.dev FEL_PRUEBA_EMISOR='correo|clave' [FEL_PRUEBA_DIRECTO=https://<ref>.supabase.co/functions/v1/nexa-api FEL_PRUEBA_PROXY=<secreto>] deno run -A nube/medir_hospedado.ts
// Usa una persona de PRUEBA (emisor, aal1; nunca la cuenta del propietario). NO envía correo (el destinatario de la validación es de un dominio reservado y solo se valida). Los documentos son de PRUEBA (Digifact TEST, sin valor fiscal): el ciclo se repite pocas veces.
// De cada respuesta lee la cabecera Server-Timing (solo números): fn (dentro de la función), db (pooler: N° y ms), datapi (Data API/PostgREST), auth (Supabase Auth), sys (nexa-sys), dfx_* (Digifact), arranque (frío).
// Reparto: NEXA = fn − (db + datapi + auth + sys + dfx); Supabase = db + datapi + auth + borde (total directo − fn); Cloudflare = total por la página − total directo; Digifact = dfx_*. No imprime contraseñas, tokens ni cookies.
import { JarraCookies } from "./jarra_cookies.ts";
const url = (Deno.env.get("FEL_PRUEBA_URL") ?? "").replace(/\/$/, "");
if (!/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(url) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) { console.error("FEL_PRUEBA_URL debe ser la página https://….pages.dev de pruebas."); Deno.exit(1); }
const [correo, clave] = (Deno.env.get("FEL_PRUEBA_EMISOR") ?? "").split("|"); if (!correo || !clave) { console.error("Falta FEL_PRUEBA_EMISOR (correo|clave)."); Deno.exit(1); }
const directo = (Deno.env.get("FEL_PRUEBA_DIRECTO") ?? "").replace(/\/$/, ""), proxy = Deno.env.get("FEL_PRUEBA_PROXY") ?? "", etiqueta = Deno.env.get("FEL_PRUEBA_ETIQUETA") ?? "medicion";
const N = Math.max(3, Math.min(10, Number(Deno.env.get("FEL_PRUEBA_N") ?? "5"))), CICLOS = Math.max(1, Math.min(3, Number(Deno.env.get("FEL_PRUEBA_CICLOS") ?? "3")));
type J = Record<string, any>; // deno-lint-ignore no-explicit-any
interface M { ms: number; status: number; json: J; bytes: number; st: Record<string, number>; nDb?: number; region?: string }
const pst = (s: string): { st: Record<string, number>; nDb?: number } => { const st: Record<string, number> = {}; let nDb: number | undefined; for (const p of s.split(",")) { const m = /^\s*([a-z_]+);dur=([\d.]+)(?:;desc="(\d+) consultas")?/.exec(p); if (m) { st[m[1]] = Number(m[2]); if (m[3]) nDb = Number(m[3]); } } return { st, nDb }; };
class Cli {
  jarra = new JarraCookies();
  async ll(m: string, ruta: string, cuerpo?: unknown, o: { directo?: boolean; region?: string; sinCookies?: boolean } = {}): Promise<M> {
    const base = o.directo ? directo : url, h: Record<string, string> = { "x-demo": "1", "content-type": "application/json" };
    if (!o.sinCookies && this.jarra.cabecera()) h.cookie = this.jarra.cabecera();
    if (o.directo) { h["x-nexa-proxy"] = proxy; h["x-nexa-host"] = new URL(url).hostname; h["x-nexa-ip"] = "203.0.113.9"; if (o.region) h["x-region"] = o.region; }
    const t0 = performance.now(); const r = await fetch(base + ruta, { method: m, redirect: "manual", headers: h, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    const buf = new Uint8Array(await r.arrayBuffer()), ms = performance.now() - t0; if (!o.directo) this.jarra.guardar(r.headers.getSetCookie());
    let json: J = {}; try { json = JSON.parse(new TextDecoder().decode(buf)); } catch { /* binario */ }
    const { st, nDb } = pst(r.headers.get("server-timing") ?? "");
    return { ms, status: r.status, json, bytes: buf.length, st, nDb, region: r.headers.get("x-sb-edge-region") ?? undefined };
  }
}
const f = (x?: number) => (x === undefined || Number.isNaN(x) ? "–" : String(Math.round(x)));
const pct = (v: number[], p: number) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : NaN; };
const resumen: Record<string, J> = {};
const suma = (st: Record<string, number>, ks: string[]) => ks.reduce((a, k) => a + (st[k] ?? 0), 0);
function fila(nombre: string, ms: M[]) {
  const t = ms.map((x) => x.ms), fn = ms.map((x) => x.st.fn ?? NaN).filter((x) => !Number.isNaN(x)), db = ms.map((x) => (x.st.db ?? 0)), da = ms.map((x) => (x.st.datapi ?? 0)), au = ms.map((x) => (x.st.auth ?? 0)), sy = ms.map((x) => (x.st.sys ?? 0));
  const dfx = ms.map((x) => suma(x.st, ["dfx_token", "dfx_envio", "dfx_otro"])), arr = ms.map((x) => x.st.arranque ?? 0), nd = ms.map((x) => x.nDb ?? 0);
  const med = (v: number[]) => pct(v, 0.5);
  const nexa = med(ms.map((x) => (x.st.fn ?? NaN) - suma(x.st, ["db", "datapi", "auth", "sys", "dfx_token", "dfx_envio", "dfx_otro"]))), http = [...new Set(ms.map((x) => x.status))].join("/");
  console.log(`| ${nombre.padEnd(36)} | ${String(ms.length).padStart(2)} | ${f(med(t)).padStart(6)} | ${f(pct(t, 0.95)).padStart(6)} | ${f(med(fn)).padStart(6)} | ${f(nexa).padStart(6)} | ${f(med(db)).padStart(5)}/${String(Math.round(med(nd))).padStart(2)} | ${f(med(da)).padStart(6)} | ${f(med(au)).padStart(5)} | ${f(med(sy)).padStart(5)} | ${f(med(dfx)).padStart(6)} | ${f(Math.max(...arr)).padStart(6)} | ${http} |`);
  if (med(dfx) > 0) console.log(`      ↳ Digifact «${nombre}»: token p50 ${f(med(ms.map((x) => x.st.dfx_token ?? 0)))} ms (máx ${f(Math.max(...ms.map((x) => x.st.dfx_token ?? 0)))}) · envío/certificación p50 ${f(med(ms.map((x) => x.st.dfx_envio ?? 0)))} ms (máx ${f(Math.max(...ms.map((x) => x.st.dfx_envio ?? 0)))}) · otro ${f(med(ms.map((x) => x.st.dfx_otro ?? 0)))} ms`);
  resumen[nombre] = { n: ms.length, p50: Math.round(med(t)), p95: Math.round(pct(t, 0.95)), fn: Math.round(med(fn)), nexa: Math.round(nexa), db: Math.round(med(db)), nDb: Math.round(med(nd)), datapi: Math.round(med(da)), auth: Math.round(med(au)), sys: Math.round(med(sy)), dfx: Math.round(med(dfx)), arranque: Math.round(Math.max(...arr)), bytes: ms[0]?.bytes ?? 0 };
}
console.log(`\n== MEDICIÓN HOSPEDADA «${etiqueta}» · ms · total = visto por el cliente; fn = dentro de la función; NEXA = fn − (db+datapi+auth+sys+dfx); db = pooler (ms/N° consultas); datapi = Data API; auth = Supabase Auth; sys = nexa-sys; dfx = Digifact; arr = arranque en frío (máx) ==`);
console.log(`| ${"etapa".padEnd(36)} | N  | p50    | p95    | fn p50 | NEXA   | db    /N | datapi | auth  | sys   | dfx    | arr    | HTTP |`);
console.log("|" + "-".repeat(38) + "|----|--------|--------|--------|--------|----------|--------|-------|-------|--------|--------|------|");
const rep = async (n: number, g: () => Promise<M>) => { const v: M[] = []; for (let i = 0; i < n; i++) v.push(await g()); return v; };

// ---- Cloudflare Pages: estáticos
for (const ruta of ["/", "/web/js/main.js", "/web/js/factura.js"]) { const v = await rep(N, async () => { const t0 = performance.now(); const r = await fetch(url + ruta, { redirect: "manual" }); const b = await r.arrayBuffer(); return { ms: performance.now() - t0, status: r.status, json: {}, bytes: b.byteLength, st: {} } as M; }); fila(`Cloudflare estático ${ruta}`, v); }
// ---- inicio de sesión (BFF): una sesión nueva cada vez; la primera puede pagar el arranque en frío
const logins: M[] = []; let c = new Cli();
for (let i = 0; i < 3; i++) { c = new Cli(); logins.push(await c.ll("POST", "/api/auth/login", { correo, clave })); }
fila("inicio de sesión (BFF /api/auth/login)", logins); if (logins[0].status !== 200 || logins[0].json.autenticado !== true) { console.error("No se pudo iniciar sesión con la persona de prueba:", logins[0].status, String(logins[0].json.codigo ?? "")); Deno.exit(1); }
// ---- diagnóstico de la conexión función → base (solo números y regiones)
{ const d = await c.ll("GET", "/api/diag/latencia"); console.log(`diag: HTTP ${d.status} · select 1 ×4 dentro de la función (ms) ${JSON.stringify(d.json.selectUnoMs)} · región de la función ${d.json.regionFuncion} · región de la base ${d.json.regionBd} · puerto ${d.json.puertoBd}`); resumen.diag = { selectUnoMs: d.json.selectUnoMs, regionFuncion: d.json.regionFuncion, regionBd: d.json.regionBd }; }
// ---- lecturas (panel, clientes, productos, catálogos)
const lecturas: [string, string][] = [["GET /api/sesion", "/api/sesion"], ["panel: GET /api/estado", "/api/estado"], ["clientes (página 1)", "/api/clientes?pagina=1&tam=25"], ["productos/conceptos (página 1)", "/api/conceptos?pagina=1&tam=50"], ["documentos (lista)", "/api/documentos?pagina=1&tam=25&categoria=emitidos"], ["tipos de documento", "/api/tipos-documento"], ["estado Digifact", "/api/digifact/estado"], ["estado del correo", "/api/correo/estado"], ["fecha de emisión", "/api/fecha-emision"]];
for (const [nombre, ruta] of lecturas) fila(nombre, await rep(N, () => c.ll("GET", ruta)));
const est = (await c.ll("GET", "/api/estado")).json; const estab = (est.establecimientos ?? []) as J[];
try {
// ---- búsquedas como las hace la pantalla (mismas rutas y parámetros que web/js/factura.js y lector_barras.js): clientes por nombre y por NIT, productos por nombre y ESCANEO de un código de barras del catálogo de prueba
{ const nitC = String(((est.clientes ?? []) as J[]).find((x) => x.tipo_identificacion === "NIT")?.numero_identificacion ?? "5000000-1"), ean = Deno.env.get("FEL_PRUEBA_EAN") ?? "2000007770010";
  const busq: [string, string][] = [["búsqueda de clientes (por nombre)", "/api/clientes?pagina=1&tam=6&q=Consumidor&tipo=todos"], ["búsqueda de clientes (por NIT)", `/api/clientes?pagina=1&tam=6&q=${encodeURIComponent(nitC)}&tipo=todos`],
    ["búsqueda de productos (por nombre)", "/api/conceptos?pagina=1&tam=6&q=%5BPRUEBA%5D&tipo=todos&inactivos=0"], ["escaneo de código de barras (lector HID)", `/api/conceptos?pagina=1&tam=50&q=${ean}&tipo=todos&inactivos=0`]];
  for (const [nombre, ruta] of busq) { const v = await rep(N, () => c.ll("GET", ruta)); fila(nombre, v); if (nombre.startsWith("escaneo")) console.log(`      ↳ el escaneo devolvió ${(v[0].json.items ?? []).length} concepto(s) para el EAN de prueba (debe ser 1 con el catálogo cargado)`); } }
} catch (e) { console.error("búsquedas: no se pudieron medir (" + String((e as Error)?.message ?? e).slice(0, 100) + ")"); }
// ---- Cloudflare vs Supabase vs región: la MISMA lectura por la página, directa a la función y directa con región fijada
if (directo && proxy) {
  const dbRegion = String(resumen.diag?.regionBd ?? "").replace(/^aws-\d+-/, "");
  fila("GET /api/estado por la PÁGINA", await rep(N, () => c.ll("GET", "/api/estado")));
  const dir = await rep(N, () => c.ll("GET", "/api/estado", undefined, { directo: true })); fila("GET /api/estado DIRECTO a la función", dir);
  console.log(`   región del borde que atendió (directo, sin fijar): ${[...new Set(dir.map((x) => x.region))].join(", ")}`);
  if (dbRegion) { const rg = await rep(N, () => c.ll("GET", "/api/estado", undefined, { directo: true, region: dbRegion })); fila(`GET /api/estado DIRECTO con x-region=${dbRegion}`, rg); console.log(`   región del borde que atendió (x-region=${dbRegion}): ${[...new Set(rg.map((x) => x.region))].join(", ")} · HTTP ${[...new Set(rg.map((x) => x.status))].join("/")}`); }
}
// ---- ciclo de facturación de PRUEBA (sin correo): guardar → revisar → validar destinatario → preparar → certificar → XML → PDF
const ciclo: Record<string, M[]> = { guardar: [], revisar: [], "validar destinatario": [], preparar: [], certificar: [], "certificar-todo (la acción de la pantalla)": [], "XML certificado": [], "PDF certificado": [] };
const hoyGt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
const cliente = ((est.clientes ?? []) as J[]).find((x) => x.tipo_identificacion === "CF");
for (let i = 0; i < CICLOS; i++) {
  const d = await c.ll("POST", "/api/documentos", { ...(cliente ? { cliente_id: cliente.id } : { cliente_nuevo: { tipo_identificacion: "CF", numero_identificacion: "CF", nombre: "Consumidor Final" } }), establecimiento_id: estab[0]?.id, fecha: hoyGt, observaciones: `PRUEBA de medición ${i + 1}`, lineas: [{ descripcion: "Servicio de prueba (medición)", cantidad: "1", precio_unitario: "100.00" }] });
  ciclo.guardar.push(d); if (d.status !== 200) { console.error(`El borrador de prueba falló (HTTP ${d.status} ${String(d.json.codigo ?? "").slice(0, 40)}): no se sigue con el ciclo.`); break; }
  const id = d.json.documento.id as string;
  if (i > 0) {   // la acción de «Certificar en TEST» de la pantalla: UNA petición (revisar → preparar → certificar); el primer ciclo se mide por pasos
    const todo = await c.ll("POST", `/api/documentos/${id}/digifact/certificar-todo`, { version: d.json.documento.version, confirmacion: "CERTIFICAR-TEST" }); ciclo["certificar-todo (la acción de la pantalla)"].push(todo);
    if (todo.json.operacion?.estado !== "certificada") { console.error(`certificar-todo no terminó certificada (HTTP ${todo.status}, estado ${String(todo.json.operacion?.estado ?? "?")}).`); break; }
    ciclo["XML certificado"].push(await c.ll("GET", `/api/documentos/${id}/digifact/xml`)); ciclo["PDF certificado"].push(await c.ll("GET", `/api/documentos/${id}/digifact/pdf`)); continue; }
  ciclo.revisar.push(await c.ll("POST", `/api/documentos/${id}/estado`, { estado: "revisado", version: d.json.documento.version }));
  ciclo["validar destinatario"].push(await c.ll("POST", `/api/documentos/${id}/digifact/validar`, { correo: "destinatario-de-prueba@nexa-test.example" }));   // solo valida; no envía nada
  const prep = await c.ll("POST", `/api/documentos/${id}/digifact/preparar`, {}); ciclo.preparar.push(prep); if (prep.status !== 200) { console.error(`Preparar falló (HTTP ${prep.status} ${String(prep.json.codigo ?? "").slice(0, 40)}).`); break; }
  const cer = await c.ll("POST", `/api/documentos/${id}/digifact/certificar`, { operacionId: prep.json.operacionId, confirmacion: "CERTIFICAR-TEST", referencia: prep.json.referencia, huellaEmisor: prep.json.huellaEmisor }); ciclo.certificar.push(cer);
  if (cer.json.operacion?.estado !== "certificada") { console.error(`Certificar no terminó certificada (HTTP ${cer.status}, estado ${String(cer.json.operacion?.estado ?? "?")}).`); break; }
  ciclo["XML certificado"].push(await c.ll("GET", `/api/documentos/${id}/digifact/xml`)); ciclo["PDF certificado"].push(await c.ll("GET", `/api/documentos/${id}/digifact/pdf`));
}
for (const [k, v] of Object.entries(ciclo)) if (v.length) fila(`ciclo: ${k}`, v);
// ---- comunicación nexa-api ↔ nexa-sys: tiempo de las llamadas delegadas dentro de las etapas que las usan (columna sys); y el tick de nexa-sys por separado queda fuera (lo ejecuta la plataforma)
try {
// ---- FRÍO: tras ≥ N s sin tráfico (instancia de la función posiblemente apagada), primera petición de cada tipo; «arr» muestra el arranque en frío que midió la función
const esperaFrio = Number(Deno.env.get("FEL_PRUEBA_FRIO_S") ?? "0");
if (esperaFrio > 0) {
  console.log(`\n(esperando ${esperaFrio} s sin tráfico para medir la PRIMERA petición tras inactividad…)`); await new Promise((r) => setTimeout(r, esperaFrio * 1000));
  const cf = new Cli(); fila("FRÍO · inicio de sesión (1.ª tras inactividad)", [await cf.ll("POST", "/api/auth/login", { correo, clave })]);
  for (const [nombre, ruta] of [["FRÍO · panel: GET /api/estado (1.ª)", "/api/estado"], ["FRÍO · búsqueda de clientes (1.ª)", "/api/clientes?pagina=1&tam=6&q=Consumidor&tipo=todos"], ["FRÍO · escaneo de código de barras (1.ª)", `/api/conceptos?pagina=1&tam=50&q=${Deno.env.get("FEL_PRUEBA_EAN") ?? "2000007770010"}&tipo=todos&inactivos=0`]] as [string, string][]) fila(nombre, [await cf.ll("GET", ruta)]);
}
// ---- ATRIBUCIÓN por etapa (p50): NEXA = código de la aplicación; Supabase = Data API + pooler + Auth + nexa-sys; Digifact = llamadas a Digifact; Red/borde/Cloudflare = lo que el cliente ve y la función no (total − fn)
console.log("\n== ATRIBUCIÓN (p50, ms) ==\n| etapa | total | NEXA | Supabase (db+datapi+auth+sys) | Digifact | red/borde/Cloudflare | egress (bytes) |\n|---|---|---|---|---|---|---|");
for (const [k, v] of Object.entries(resumen)) { if (v.fn === null || v.fn === undefined || Number.isNaN(v.fn)) continue; const sb = (v.db ?? 0) + (v.datapi ?? 0) + (v.auth ?? 0) + (v.sys ?? 0); console.log(`| ${k} | ${v.p50} | ${Math.max(0, v.nexa ?? 0)} | ${sb} | ${v.dfx ?? 0} | ${Math.max(0, v.p50 - v.fn)} | ${v.bytes ?? 0} |`); }
} catch (e) { console.error("frío/atribución: no se pudieron medir (" + String((e as Error)?.message ?? e).slice(0, 100) + ")"); }
await c.ll("POST", "/api/auth/logout", {});
console.log("\nMEDICION_JSON " + JSON.stringify({ etiqueta, resumen }));
