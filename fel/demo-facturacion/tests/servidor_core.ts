// SERVIDOR LOCAL DE PRUEBAS de la entrada por PASE DE CORE (solo para el e2e de navegador y la prueba de proceso; nunca producción): la interfaz web real + `crearApi` con FEL_AUTH=supabase (BFF) + el módulo de CORE (src/core_modulo.ts) +
// GoTrue SIMULADO + emulador de PostgREST sobre PGlite + NEXA CORE SIMULADO (la pasarela real, en proceso). Todo en este proceso, solo 127.0.0.1, sin red externa, sin Supabase ni CORE reales. Cuentas y claves FICTICIAS: una línea `CORE_ESCENARIO {...}`.
// Solo en ESTE servidor existen las rutas `/__sim/core/*` (hacen de «navegador con sesión de CORE» y de panel de CORE: emitir un pase, revocar, desactivar, avanzar el reloj, correr el ciclo del trabajador); no existen en ningún otro.
// Uso: deno run -A tests/servidor_core.ts --puerto=8787 [--ttl-ms=3000]
import { fromFileUrl } from "jsr:@std/path@1";
import { crearNativa, empresaCore, montar, personaCore, todos } from "./core/montaje.ts";
import { tickCore } from "../src/core_aprovisionar.ts";

const arg = (n: string, d: string) => Deno.args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const PUERTO = Number(arg("puerto", "8787")), AQUI = fromFileUrl(new URL("../", import.meta.url));
const m = await montar({ ttlMs: Number(arg("ttl-ms", "3000")), seguro: true });
let desfase = 0; Object.defineProperty(m.core, "ahora", { get: () => Date.now() + desfase, set: (v: number) => { desfase = v - Date.now(); } });   // reloj de CORE = reloj real + el desfase que pida la prueba
const sys = () => ({ cliente: m.cliente, rpc: m.bd.rpc, crearUsuario: m.bd.crearUsuario, ttlMs: Number(arg("ttl-ms", "3000")), avisar: (x: string) => console.error(x) });
// escenario: una empresa de CORE aprovisionada con su administrador inicial; una persona sin vínculo (solicitará acceso); una propietaria NATIVA de FEL con TOTP (puede aprobar: aal2)
const E = empresaCore(m, 1); const admin = personaCore(m, E, 11, todos, "Administrador Inicial"), lectora = personaCore(m, E, 12, ["documentos.ver", "clientes.gestionar"], "Lectora de NEXA");
m.core.modulosActivos.delete(`${E}|fel`); m.core.encolar(E, "fel", "activar", { emision_real_habilitada: false, ambiente: "pruebas", admin_inicial: admin.id, admin_inicial_nombre: "Administrador Inicial" });
const t0 = await tickCore(sys()); if (t0.completados !== 1) { console.error("el aprovisionamiento no se completó", JSON.stringify(t0)); Deno.exit(1); }
const nativa = await crearNativa(m, E, "Propietaria Nativa");
const sesionDe = new Map([[admin.id, admin.sesionCore], [lectora.id, lectora.sesionCore]]);
const TIPOS: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json; charset=utf-8", ".ico": "image/x-icon" };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
async function estatico(ruta: string): Promise<Response> {
  let archivo: string;
  if (ruta === "/" || ruta === "/index.html") archivo = `${AQUI}web/index.html`; else if (ruta === "/manifest.webmanifest") archivo = `${AQUI}web/manifest.webmanifest`; else if (ruta === "/sw.js") archivo = `${AQUI}web/sw.js`;
  else if (ruta.startsWith("/web/")) archivo = `${AQUI}${ruta.slice(1)}`; else if (/^\/app\/(css|js)\/[A-Za-z0-9._-]+$/.test(ruta)) archivo = `${AQUI}../${ruta.slice(1)}`; else return new Response("No encontrado", { status: 404 });
  if (archivo.includes("..") && !ruta.startsWith("/app/")) return new Response("No encontrado", { status: 404 });
  try { const datos = await Deno.readFile(archivo); const ext = archivo.slice(archivo.lastIndexOf(".")); return new Response(datos, { headers: { "content-type": TIPOS[ext] ?? "application/octet-stream", "content-security-policy": CSP, "x-content-type-options": "nosniff", "cache-control": "no-store", ...(ruta === "/sw.js" ? { "service-worker-allowed": "/" } : {}) } }); } catch { return new Response("No encontrado", { status: 404 }); }
}
const j = (x: unknown, s = 200) => new Response(JSON.stringify(x), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
async function sim(u: URL): Promise<Response> {
  const user = u.searchParams.get("user") ?? "";
  if (u.pathname === "/__sim/core/pase") { const s = sesionDe.get(user); if (!s) return j({ error: "persona desconocida" }, 404); try { return j(await m.core.emitirPase(user, E, "fel", s)); } catch (e) { return j({ error: (e as Error).message }, 409); } }
  if (u.pathname === "/__sim/core/quitar") { m.core.quitarPermiso(E, user, "fel", u.searchParams.get("permiso") ?? "documentos.ver"); return j({ ok: true }); }
  if (u.pathname === "/__sim/core/desactivar") { m.core.desactivarPersona(user); return j({ ok: true }); }
  if (u.pathname === "/__sim/core/avanzar") { m.core.ahora += Number(u.searchParams.get("ms") ?? "0"); return j({ ok: true }); }
  if (u.pathname === "/__sim/core/tick") return j(await tickCore(sys()));
  if (u.pathname === "/__sim/core/estado") return j({ sesiones: (await m.bd.filas<{ estado: string; n: number }>("select estado, count(*)::int as n from public.fel_core_sesiones group by estado")), contrasenas: (await m.bd.filas<{ n: number }>("select count(*)::int as n from auth.users u join public.core_vinculos v on v.fel_user_id = u.id where coalesce(u.encrypted_password, '') <> ''"))[0].n, canjes: m.core.contar("pase_canjear") });
  return j({ error: "no existe" }, 404);
}
const servidor = Deno.serve({ hostname: "127.0.0.1", port: PUERTO, onListen: ({ port }) => {
  console.log(`CORE_ESCENARIO ${JSON.stringify({ empresa: E, admin: admin.id, lectora: lectora.id, nativa })}`);
  console.log(`\n  Entrada por PASE DE CORE · servidor local con GoTrue y CORE SIMULADOS\n  Abre:  http://127.0.0.1:${port}/`);
} }, async (req) => { const u = new URL(req.url); if (u.pathname.startsWith("/__sim/core/")) return await sim(u); return u.pathname.startsWith("/api/") ? await m.api(req) : await estatico(u.pathname); });
for (const senal of ["SIGINT", "SIGTERM"] as const) { try { Deno.addSignalListener(senal, () => { servidor.shutdown().then(() => Deno.exit(0)); }); } catch { /* sin señal */ } }
await servidor.finished;
