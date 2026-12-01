// W5 · DELEGACIÓN de los pasos fiscales del sistema a `nexa-sys` — LADO DE LA FUNCIÓN DE USUARIOS (`nexa-api`).
// Hoy (transición) estos pasos (`fel_sys_*` con empresa, ver SYS_CON_SESION) salen como `fel_ses_sys_*` por la conexión de `nexa_app` con el token de sesión. Con la delegación activa NO sale ninguna llamada de base desde `nexa-api`
// para ellos: se envían a `nexa-sys` con el JWT de la PERSONA (`x-usuario-jwt`). `nexa-sys` verifica ese JWT, obtiene la empresa de la base (la sesión viva y el MFA los decide PostgreSQL) y ejecuta `fel_sys_*` con ESA empresa.
// Este archivo no conoce ninguna credencial de sistema: lo único que lleva es el JWT que la persona ya tiene. Nunca se registra ni se imprime.
import { ErrorBd } from "../../proveedores/src/rpc.ts";
import { ErrorIdentidad } from "./identidad_sesion.ts";
import { marcar } from "./medicion.ts";

export type DelegarSistema = (fn: string, args: Record<string, unknown>, jwt: string) => Promise<unknown>;
export const RUTA_DELEGACION = "/api/sys/v1/fiscal";

/** `url` = base de la función de sistema (p. ej. `https://<ref>.supabase.co/functions/v1/nexa-sys`). `fn` es el nombre SIN prefijo (`consumo_reservar`). */
export function crearClienteDelegacion(o: { url: string; fetch?: typeof fetch; apikey?: string }): DelegarSistema {
  if (!/^https:\/\/|^http:\/\/127\.0\.0\.1|^http:\/\/localhost/.test(o.url)) throw new Error("FEL_SISTEMA_URL debe ser https (o local)");
  const f = o.fetch ?? fetch, base = o.url.replace(/\/$/, "");
  // Lecturas de SOLO configuración que se piden en cada pantalla (estado de Digifact y del correo) y casi nunca cambian: se reutilizan unos segundos DENTRO de esta instancia, con la clave atada al JWT de la persona (nadie ve lo de otra persona
  // ni de otra sesión) y sin guardar errores. Lo que decide una operación (consentimientos, reservas, permisos) NO está en esta lista: se pide siempre fresco. Medido: cada ida y vuelta a nexa-sys costaba 220–590 ms en el camino de carga.
  const CACHEABLES: Record<string, number> = { correo_contexto: 15_000 }, cache = new Map<string, { t: number; v: unknown }>();
  return async (fn, args, jwt) => {
    if (!/^[a-z_0-9]+$/.test(fn)) throw new Error("nombre de función no válido");
    if (!jwt) throw new ErrorIdentidad("Sesión no válida");
    const ttl = CACHEABLES[fn], clave = ttl ? `${fn}|${JSON.stringify(args)}|${jwt}` : "", t0 = performance.now();
    if (ttl) { const c = cache.get(clave); if (c && t0 - c.t < ttl) return c.v; if (cache.size > 200) cache.clear(); }
    try { return await llamar(fn, args, jwt, ttl ? (v) => cache.set(clave, { t: performance.now(), v }) : undefined); } finally { marcar(`fsys_${fn}`, performance.now() - t0); }
  };
  async function llamar(fn: string, args: Record<string, unknown>, jwt: string, guardar?: (v: unknown) => void): Promise<unknown> {
    const h: Record<string, string> = { "content-type": "application/json", "x-usuario-jwt": `Bearer ${jwt}` }; if (o.apikey) { h.apikey = o.apikey; h.authorization = `Bearer ${o.apikey}`; }   // la pasarela de funciones pide la llave PÚBLICA; la identidad real va en x-usuario-jwt
    const r = await f(base + RUTA_DELEGACION, { method: "POST", headers: h, body: JSON.stringify({ fn, args }) });
    const txt = await r.text(); let j: { resultado?: unknown; codigo?: string; mensaje?: string } = {}; try { j = txt ? JSON.parse(txt) : {}; } catch { /* respuesta ilegible */ }
    if (r.status === 401 || r.status === 403) throw new ErrorIdentidad(j.mensaje ?? "Sesión no válida", j.codigo === "identidad_distinta" ? "identidad_distinta" : "no_autorizado");
    if (!r.ok) throw new ErrorBd(j.mensaje ?? `Sistema ${r.status}`, j.codigo);
    const v = j.resultado ?? null; guardar?.(v); return v;
  }
}
