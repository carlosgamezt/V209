// MEDICIÓN (no es una prueba; no la recoge `deno test tests/`): cuántas peticiones salen hacia la Data API (cada una = una RPC de `api.*` = al menos un viaje a la base) y hacia Auth en un flujo completo con Supabase Auth SIMULADO:
// inicio de sesión (con TOTP) → «Nueva factura» (estado, clientes) → guardar documento → leerlo. Local y simulado (PGlite + GoTrue y PostgREST simulados): las CIFRAS son de VIAJES, no de milisegundos ni de egress de Supabase.
// Uso: deno run -A tests/medir_consultas_flujo.ts
import { entornoAuth, claveDe, totpAhora } from "./entorno_auth.ts";
const e = await entornoAuth({ seguro: false }); const cuenta = new Map<string, number>(); let pasoActual = "";
const por: Record<string, Map<string, number>> = {};
const envolver = (obj: { fetch: (i: RequestInfo | URL, init?: RequestInit) => Promise<Response> }, etiqueta: string) => { const f = obj.fetch.bind(obj); obj.fetch = (i, init) => { const u = new URL(String(i instanceof Request ? i.url : i)); const n = `${etiqueta}:${u.pathname.replace(/^.*\/rpc\//, "rpc/").replace(/^\/auth\/v1\//, "")}`; (por[pasoActual] ??= new Map()).set(n, (por[pasoActual].get(n) ?? 0) + 1); return f(i, init); }; };
envolver(e.emu as never, "datos"); envolver(e.gotrue as never, "auth");
const ORIGEN = "http://127.0.0.1:8787", jarra = new Map<string, string>();
async function pedir(m: string, ruta: string, cuerpo?: unknown) {
  const h: Record<string, string> = { host: "127.0.0.1:8787", ...(jarra.size ? { cookie: [...jarra].map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...(m === "GET" ? {} : { "x-demo": "1", origin: ORIGEN, "content-type": "application/json" }) };
  const r = await e.api!(new Request(ORIGEN + ruta, { method: m, headers: h, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })); const t = await r.text();
  for (const s of r.headers.getSetCookie()) { const [p] = s.split(";"), i = p.indexOf("="); if (/Max-Age=0/i.test(s) || p.slice(i + 1) === "") jarra.delete(p.slice(0, i)); else jarra.set(p.slice(0, i), p.slice(i + 1)); }
  return { status: r.status, json: (() => { try { return JSON.parse(t); } catch { return {}; } })() };
}
pasoActual = "1 login+TOTP"; let r = await pedir("POST", "/api/auth/login", { correo: e.correos.ana, clave: claveDe("ana") }); if (r.json.mfa_requerido) r = await pedir("POST", "/api/auth/mfa", { codigo: await totpAhora("ana") });
if (r.status !== 200) throw new Error("login " + r.status);
pasoActual = "2 estado (Nueva factura)"; const est = await pedir("GET", "/api/estado");
pasoActual = "3 guardar documento"; const doc = await pedir("POST", "/api/documentos", { cliente_id: est.json.clientes[0].id, establecimiento_id: est.json.establecimientos[0].id, fecha: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date()), lineas: [{ descripcion: est.json.conceptos[0].descripcion, cantidad: "1", precio_unitario: est.json.conceptos[0].precio_unitario, concepto_id: est.json.conceptos[0].id }] });
pasoActual = "4 leer documento"; if (doc.json.documento) await pedir("GET", `/api/documentos/${doc.json.documento.id}`);
pasoActual = "5 lista de documentos"; await pedir("GET", "/api/documentos?pagina=1");
let total = 0; for (const [p, m] of Object.entries(por).sort()) { const n = [...m.values()].reduce((a, b) => a + b, 0); total += n; console.log(`${p}: ${n} peticiones · ${[...m].map(([k, v]) => `${k}×${v}`).join(", ")}`); }
console.log(`TOTAL ${total} peticiones (datos+auth) en el flujo; documento guardado: ${doc.status}`); void cuenta;
Deno.exit(0);
