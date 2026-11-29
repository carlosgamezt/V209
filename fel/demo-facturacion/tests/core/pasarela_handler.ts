// COPIA VENDORIZADA de la pasarela de NEXA CORE (V209: supabase/functions/core-modulos/handler.ts, sin cambios). Es la pasarela REAL en proceso: verifica firma Ed25519, fecha, nonce y lista cerrada de acciones.
// Solo se usa en pruebas. Si el contrato de CORE cambia, se vuelve a copiar (se comprueba con: diff <este archivo sin esta cabecera> handler.ts de V209).
// NEXA CORE · pasarela para módulos REMOTOS (p. ej. FEL). Manejador PURO: no conoce HTTP ni PostgreSQL (se inyectan), para probarlo sin red.
// Seguridad: el módulo firma cada petición con Ed25519 (su clave privada solo vive en su servidor). Se verifica firma, fecha (±60 s) y nonce (anti-repetición) ANTES de ejecutar nada.
// La pasarela nunca devuelve detalles internos y nunca recibe permisos del cliente: los permisos los calcula CORE (core_sys.*).
export const MAX_CUERPO = 16 * 1024;
export const VENTANA_SEGUNDOS = 60;

export interface Tx {
  claveObtener(kid: string): Promise<string | null>;
  nonceUsar(kid: string, nonce: string, ts: number): Promise<boolean>;
  llamar(funcion: string, args: unknown[]): Promise<unknown>;
}
export interface Db { transaccion<T>(modulo: string, fn: (tx: Tx) => Promise<T>): Promise<T>; }
export interface Entrada { headers: (k: string) => string | null; cuerpo: string; }
export interface Salida { status: number; json: unknown; }

// Lista cerrada de operaciones y de sus argumentos (nada de SQL dinámico ni de nombres de función elegidos por el módulo).
const ACCIONES: Record<string, { fn: string; args: (c: Record<string, unknown>) => unknown[] | null }> = {
  pase_canjear: { fn: "pase_canjear", args: (c) => str(c.pase, 16, 200) && str(c.verificador, 8, 200) ? [c.pase, c.verificador] : null },
  concesion_verificar: { fn: "concesion_verificar", args: (c) => uuid(c.concesion) ? [c.concesion, c.renovar === true] : null },
  verificar_acceso: { fn: "verificar_acceso", args: (c) => uuid(c.empresa) && uuid(c.user) && str(c.permiso, 2, 60) ? [c.empresa, c.user, c.permiso] : null },
  empresa_contexto: { fn: "empresa_contexto", args: (c) => uuid(c.empresa) ? [c.empresa] : null },
  aprov_tomar: { fn: "aprov_tomar", args: (c) => [Math.min(Math.max(Number(c.max ?? 5) | 0, 1), 20)] },
  aprov_completar: { fn: "aprov_completar", args: (c) => uuid(c.id) && typeof c.ok === "boolean" ? [c.id, c.ok, typeof c.error === "string" ? c.error.slice(0, 500) : null] : null },
  eventos_leer: { fn: "eventos_leer", args: (c) => [Math.max(Number(c.desde ?? 0) | 0, 0), Math.min(Math.max(Number(c.limite ?? 100) | 0, 1), 200)] },
  eventos_confirmar: { fn: "eventos_confirmar", args: (c) => Number.isFinite(Number(c.hasta)) ? [Math.max(Number(c.hasta) | 0, 0)] : null },
};
const str = (v: unknown, min: number, max: number) => typeof v === "string" && v.length >= min && v.length <= max;
const uuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const RECHAZO: Salida = { status: 401, json: { error: "no_autorizado" } };
const b64uBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const enc = new TextEncoder();
export async function sha256Hex(t: string) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join(""); }
/** Cadena que firma el módulo: versión, módulo, kid, fecha, nonce y huella del cuerpo (la firma cubre TODO el cuerpo). */
export async function cadenaAFirmar(modulo: string, kid: string, ts: string, nonce: string, cuerpo: string) { return `v1\n${modulo}\n${kid}\n${ts}\n${nonce}\n${await sha256Hex(cuerpo)}`; }

async function firmaValida(claveB64u: string, firmaB64u: string, mensaje: string): Promise<boolean> {
  try {
    const clave = await crypto.subtle.importKey("raw", b64uBytes(claveB64u), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", clave, b64uBytes(firmaB64u), enc.encode(mensaje));
  } catch { return false; }
}

/** Defensa contra abuso: tras demasiados rechazos de autenticación se responde 429 SIN tocar la base, y las claves desconocidas se recuerdan 30 s. */
export interface Estado { fallos: number[]; desconocidas: Map<string, number> }
export const estadoNuevo = (): Estado => ({ fallos: [], desconocidas: new Map() });
export const MAX_FALLOS = 60, VENTANA_FALLOS_MS = 60_000, CACHE_NEGATIVA_MS = 30_000;
const ESTADO = estadoNuevo();
export async function manejar(e: Entrada, db: Db, ahoraMs: () => number = Date.now, estado: Estado = ESTADO): Promise<Salida> {
  if (e.cuerpo.length > MAX_CUERPO) return { status: 413, json: { error: "cuerpo_demasiado_grande" } };
  const modulo = e.headers("x-core-modulo"), kid = e.headers("x-core-kid"), ts = e.headers("x-core-ts"), nonce = e.headers("x-core-nonce"), firma = e.headers("x-core-firma");
  if (!modulo || !kid || !ts || !nonce || !firma || !/^[a-z][a-z0-9_]{1,19}$/.test(modulo) || !/^[a-zA-Z0-9_.-]{3,40}$/.test(kid) || !/^\d{10}$/.test(ts) || !/^[A-Za-z0-9_-]{16,80}$/.test(nonce) || firma.length > 120) return RECHAZO;
  const tsN = Number(ts); if (Math.abs(ahoraMs() / 1000 - tsN) > VENTANA_SEGUNDOS) return RECHAZO;
  const ahora = ahoraMs(); estado.fallos = estado.fallos.filter((t) => ahora - t < VENTANA_FALLOS_MS);
  if (estado.fallos.length >= MAX_FALLOS) return { status: 429, json: { error: "demasiadas_solicitudes" } };
  const clk = modulo + "|" + kid; if ((estado.desconocidas.get(clk) ?? 0) > ahora) { estado.fallos.push(ahora); return RECHAZO; }
  let cmd: Record<string, unknown>;
  try { cmd = JSON.parse(e.cuerpo); if (typeof cmd !== "object" || cmd === null || Array.isArray(cmd)) throw 0; } catch { cmd = {}; }
  const accion = typeof cmd.accion === "string" ? cmd.accion : "";
  const def = ACCIONES[accion];
  try {
    const r = await db.transaccion(modulo, async (tx) => {
      const clave = await tx.claveObtener(kid);
      if (!clave) { estado.desconocidas.set(clk, ahora + CACHE_NEGATIVA_MS); return RECHAZO; }
      if (!(await firmaValida(clave, firma, await cadenaAFirmar(modulo, kid, ts, nonce, e.cuerpo)))) return RECHAZO;
      if (!(await tx.nonceUsar(kid, nonce, tsN))) return RECHAZO;   // repetición (replay) o reloj fuera de ventana
      if (!def) return { status: 400, json: { error: "accion_desconocida" } };
      const args = def.args(cmd);
      if (!args) return { status: 400, json: { error: "parametros_invalidos" } };
      return { status: 200, json: await tx.llamar(def.fn, args) };
    });
    if (r.status === 401) estado.fallos.push(ahora);
    return r;
  } catch { return { status: 500, json: { error: "error_interno" } }; }   // sin detalles
}
