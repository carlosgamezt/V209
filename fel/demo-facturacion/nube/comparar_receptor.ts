// DOS certificaciones de PRUEBA en Digifact TEST (sin correo, sin valor fiscal) para ver si el tipo de receptor (CF frente a NIT) explica los picos de 17–24 s:
//   FEL_PRUEBA_URL=https://<página>.pages.dev FEL_PRUEBA_EMISOR='correo|clave' FEL_PRUEBA_NIT_RECEPTOR=<solo dígitos del NIT de la cuenta TEST> deno run -A nube/comparar_receptor.ts
// Cada una recorre guardar → certificar-todo (la acción de la pantalla) por HTTP real y mide el total y las etapas del Server-Timing de la respuesta (dfx_token, dfx_envio, dfx_otro, fn). No imprime NIT, nombres, contraseñas ni cookies.
import { JarraCookies } from "./jarra_cookies.ts";
const url = (Deno.env.get("FEL_PRUEBA_URL") ?? "").replace(/\/$/, ""); if (!/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(url)) { console.error("FEL_PRUEBA_URL debe ser la página https://….pages.dev de pruebas."); Deno.exit(1); }
const [correo, clave] = (Deno.env.get("FEL_PRUEBA_EMISOR") ?? "").split("|"); const nitR = Deno.env.get("FEL_PRUEBA_NIT_RECEPTOR") ?? "";
if (!correo || !clave || !/^\d{1,12}$/.test(nitR)) { console.error("Faltan FEL_PRUEBA_EMISOR o FEL_PRUEBA_NIT_RECEPTOR (solo dígitos)."); Deno.exit(1); }
type J = Record<string, any>; // deno-lint-ignore no-explicit-any
const jarra = new JarraCookies();
async function ll(m: string, ruta: string, cuerpo?: unknown) {
  const t0 = performance.now();
  const r = await fetch(url + ruta, { method: m, redirect: "manual", headers: { "x-demo": "1", "content-type": "application/json", ...(jarra.cabecera() ? { cookie: jarra.cabecera() } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  jarra.guardar(r.headers.getSetCookie()); const txt = await r.text(); const ms = Math.round(performance.now() - t0); let json: J = {}; try { json = JSON.parse(txt); } catch { /* */ }
  const st: Record<string, number> = {}; for (const p of (r.headers.get("server-timing") ?? "").split(",")) { const m2 = /^\s*([a-z_]+);dur=([\d.]+)/.exec(p); if (m2) st[m2[1]] = Math.round(Number(m2[2])); }
  return { status: r.status, json, ms, st };
}
const login = await ll("POST", "/api/auth/login", { correo, clave }); if (login.status !== 200 || login.json.autenticado !== true) { console.error(`FALLO el inicio de sesión (HTTP ${login.status}).`); Deno.exit(1); }
const est = await ll("GET", "/api/estado"); const estab = (est.json.establecimientos ?? []) as J[]; if (!estab[0]) { console.error("FALLO sin establecimientos."); Deno.exit(1); }
const conceptos = (await ll("GET", "/api/conceptos?pagina=1&tam=3")).json; const lista = (conceptos.items ?? conceptos.filas ?? conceptos) as J[];
const hoyGt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
const CF = { tipo_identificacion: "CF", numero_identificacion: "CF", nombre: "Consumidor Final" };
const NIT = { tipo_identificacion: "NIT", numero_identificacion: nitR, nombre: "RECEPTOR DE PRUEBA NIT" };
const pausa = async (s: number) => { console.log(`   … pausa de ${s} s sin ninguna llamada a Digifact (inactividad)`); await new Promise((r) => setTimeout(r, s * 1000)); };
async function certificar(etiqueta: string, cli: J) {
  const g = await ll("POST", "/api/documentos", { cliente_nuevo: cli, establecimiento_id: estab[0].id, fecha: hoyGt, observaciones: "PRUEBA de comparación de receptor", lineas: [{ descripcion: "Servicio de prueba (comparación)", cantidad: "1", precio_unitario: "100.00" }] });
  const id = g.json.documento?.id; if (g.status !== 200 || !id) { console.log(`FALLO ${etiqueta}: no se pudo guardar el borrador (HTTP ${g.status} ${String(g.json.codigo ?? "")})`); return; }
  const t = await ll("POST", `/api/documentos/${id}/digifact/certificar-todo`, { version: g.json.documento.version, confirmacion: "CERTIFICAR-TEST" });
  const estado = t.json.operacion?.estado ?? `HTTP ${t.status} ${String(t.json.codigo ?? "")}`;
  console.log(`| ${etiqueta.padEnd(44)} | total ${String(t.ms).padStart(6)} | función ${String(t.st.fn ?? "–").padStart(6)} | digifact token ${String(t.st.dfx_token ?? 0).padStart(5)} · certificación ${String(t.st.dfx_envio ?? 0).padStart(6)} · otro ${String(t.st.dfx_otro ?? 0).padStart(5)} | ${estado}`);
}
const PAUSA = Math.max(30, Math.min(600, Number(Deno.env.get("FEL_PRUEBA_PAUSA_S") ?? "240")));
console.log("== Experimento de orden/inactividad (3 certificaciones de PRUEBA en Digifact TEST, sin correo) · ms");
await pausa(PAUSA);
await certificar("1) NIT primero, tras inactividad, SIN calentar", NIT);
await certificar("2) CF inmediatamente después (ya caliente)", CF);
await pausa(PAUSA);
{ const t0 = performance.now(); const w = await ll("POST", "/api/digifact/calentar", { consulta: true }); console.log(`   calentamiento existente (token + consulta de solo lectura): HTTP ${w.status} en ${Math.round(performance.now() - t0)} ms`); }
await certificar("3) CF tras inactividad CON el calentamiento", CF);
void lista;
