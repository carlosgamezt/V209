// SERVIDOR LOCAL DE PRUEBAS de W6 (solo para el e2e de navegador; nunca producción): la interfaz web real + `crearApi` con FEL_AUTH=supabase (BFF) + GoTrue SIMULADO + emulador de PostgREST sobre PGlite.
// Todo en este proceso, solo 127.0.0.1, sin red externa, sin Supabase real. Las cuentas, contraseñas y semillas TOTP son ficticias y se imprimen en UNA línea `CREDENCIALES {...}` para el e2e.
// Uso: deno run -A tests/servidor_auth_supabase.ts --puerto=8787 [--vida-acceso=3600] [--http] [--mfa-rol] [--politica] [--refuerzo] (--politica: aplica M-Z2/M-Z3/M-Z4 y enciende la verificación por correo y la excepción del emisor en la base; --refuerzo: el servidor ofrece el código de correo y los dispositivos reconocidos; --http: cookies sin «Secure»; por omisión SÍ llevan Secure, como en producción; --mfa-rol: los roles administrativos deben inscribir su factor TOTP, política de M-Y2)
// Solo en ESTE servidor de pruebas: `GET /__sim/correos?para=<correo>&tipo=recovery|invite` entrega el último correo del BUZÓN SIMULADO de Auth (el equivalente de abrir el correo); no existe en ningún otro servidor.
import { fromFileUrl } from "jsr:@std/path@1";
import { entornoAuth, claveDe, SEMILLAS } from "./entorno_auth.ts";
import { PERSONAS } from "../src/mundo_practico.ts";
import { LimiteTasa } from "../src/limite.ts";

const arg = (n: string, d: string) => Deno.args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const PUERTO = Number(arg("puerto", "8787")), AQUI = fromFileUrl(new URL("../", import.meta.url));
const politica = Deno.args.includes("--politica"), refuerzo = Deno.args.includes("--refuerzo");
const e = await entornoAuth({ vidaAccesoS: Number(arg("vida-acceso", "3600")), seguro: !Deno.args.includes("--http"), mfaRol: Deno.args.includes("--mfa-rol"), appUrl: `http://127.0.0.1:${PUERTO}`,
  ...(politica ? { politica: { reforzada: true, emisorAal1: true }, cuentasSim: { otpEsperaMs: 0 } } : {}),
  ...(refuerzo ? { auth: { refuerzo: { activo: true, dispositivos: true, limiteSolicitarPersona: new LimiteTasa(500, 60_000), limiteSolicitarIp: new LimiteTasa(500, 60_000), limiteVerificarPersona: new LimiteTasa(500, 60_000), limiteVerificarIp: new LimiteTasa(500, 60_000), limiteDispositivos: new LimiteTasa(500, 60_000) }, limiteCorreo: new LimiteTasa(500, 60_000), limiteIp: new LimiteTasa(500, 60_000) } } : {}) });
if (politica) await e.bd.ejecutar("update public.plataforma_parametros set valor = 500 where clave in ('auth_correos_hora_persona', 'auth_correos_dia_persona')");   // el e2e repite ingresos: aquí no se prueban los topes (los prueba auth_refuerzo_test.ts)
const api = e.api!;
const TIPOS: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json; charset=utf-8", ".ico": "image/x-icon" };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
async function estatico(ruta: string): Promise<Response> {
  let archivo: string;
  if (ruta === "/" || ruta === "/index.html") archivo = `${AQUI}web/index.html`; else if (ruta === "/manifest.webmanifest") archivo = `${AQUI}web/manifest.webmanifest`; else if (ruta === "/sw.js") archivo = `${AQUI}web/sw.js`;
  else if (ruta.startsWith("/web/")) archivo = `${AQUI}${ruta.slice(1)}`; else if (/^\/app\/(css|js)\/[A-Za-z0-9._-]+$/.test(ruta)) archivo = `${AQUI}../${ruta.slice(1)}`; else return new Response("No encontrado", { status: 404 });
  if (archivo.includes("..") && !ruta.startsWith("/app/")) return new Response("No encontrado", { status: 404 });
  try { const datos = await Deno.readFile(archivo); const ext = archivo.slice(archivo.lastIndexOf(".")); return new Response(datos, { headers: { "content-type": TIPOS[ext] ?? "application/octet-stream", "content-security-policy": CSP, "x-content-type-options": "nosniff", "cache-control": "no-store", ...(ruta === "/sw.js" ? { "service-worker-allowed": "/" } : {}) } }); } catch { return new Response("No encontrado", { status: 404 }); }
}
const servidor = Deno.serve({ hostname: "127.0.0.1", port: PUERTO, onListen: ({ port }) => {
  const cuentas = Object.fromEntries(Object.keys(PERSONAS).map((k) => [k, { correo: e.correos[k], clave: claveDe(k), semilla: SEMILLAS[k] ?? null, nombre: PERSONAS[k].nombre }]));
  console.log(`CREDENCIALES ${JSON.stringify(cuentas)}`);
  console.log(`\n  W6 · servidor local con GoTrue SIMULADO\n  Abre:  http://127.0.0.1:${port}/`);
} }, async (req) => {
  const u = new URL(req.url);
  if (u.pathname === "/__sim/correos") { const c = e.cuentasSim.ultimoCorreo(u.searchParams.get("para") ?? "", u.searchParams.get("tipo") ?? undefined); return new Response(JSON.stringify(c ?? null), { headers: { "content-type": "application/json", "cache-control": "no-store" } }); }   // buzón SIMULADO
  return u.pathname.startsWith("/api/") ? await api(req) : await estatico(u.pathname);
});
for (const senal of ["SIGINT", "SIGTERM"] as const) { try { Deno.addSignalListener(senal, () => { servidor.shutdown().then(() => Deno.exit(0)); }); } catch { /* sin señal */ } }
await servidor.finished;
