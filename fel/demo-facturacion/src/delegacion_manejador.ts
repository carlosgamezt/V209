// W5 · DELEGACIÓN de los pasos fiscales del sistema — LADO DE `nexa-sys`. Solo lo importa `nube/sistema.ts` (jamás la función de usuarios).
// `POST /api/sys/v1/fiscal` con `x-usuario-jwt`: (1) verifica el JWT en el servidor (ES256/RS256, JWKS); (2) pregunta a la base, con ESE JWT por la Data API, a qué empresa pertenece la sesión (la base comprueba sesión viva y MFA ahora);
// (3) acepta solo funciones de una lista cerrada; (4) rechaza cualquier `p_empresa` distinto al verificado y retira `p_sesion`/`p_actor` (el actor de FN_CON_ACTOR sale del `sub` verificado); (5) ejecuta `fel_sys_<fn>(p_empresa verificada, …)` con la conexión de sistema.
// Una petición sin JWT válido, de otra empresa, con sesión revocada o con una función fuera de la lista no llega a la base de sistema. Errores sin detalles internos (solo mensajes `FEL_*` pensados para personas).
import type { BdDemo } from "./bd.ts";
import { SYS_CON_SESION, SYS_SOLO_DELEGADAS } from "./identidad_sesion.ts";
import type { Claims } from "./verificador_jwt.ts";

/** Nombres SIN el prefijo `fel_sys_` (SYS_CON_SESION los guarda con prefijo). */
export const FN_DELEGABLES: ReadonlySet<string> = new Set([...[...SYS_CON_SESION, ...SYS_SOLO_DELEGADAS].map((n) => n.replace(/^fel_sys_/, "")), "bolson_cuenta_simulada"]);
/** Delegables cuya firma lleva `p_actor` (quién actúa): jamás lo aporta el cliente; nexa-sys lo toma del `sub` del JWT YA VERIFICADO (la persona de la sesión). El resto sigue sin actor. */
export const FN_CON_ACTOR: ReadonlySet<string> = new Set(["digifact_anulacion_iniciar", "whatsapp_registrar"]);
export const RUTA_FISCAL = /^(?:\/functions\/v1)?(?:\/nexa-sys)?\/api\/sys\/v1\/fiscal$/;   // ANCLADA, con o sin el prefijo de la función
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, MAX_BYTES = 8 * 1024 * 1024;
export interface OpcionesFiscal {
  sys: () => BdDemo; verificarJwt: (jwt: string) => Promise<Claims | null>;
  /** Empresa de la sesión según la BASE (api.empresa_contexto con el JWT de la persona). Debe lanzar si la sesión no es válida. */
  empresaDe: (jwt: string) => Promise<string | null>;
  /** Vigencia (ms) de la empresa ya resuelta para el MISMO JWT; 0 = consultar a la base en cada paso (revocación inmediata). Una certificación hace varios pasos seguidos: un valor pequeño ahorra viajes a costa de esa latencia de revocación. */
  ttlEmpresaMs?: number; ahora?: () => number;
}
export function crearManejadorFiscal(o: OpcionesFiscal): (req: Request) => Promise<Response> {
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  const ttl = o.ttlEmpresaMs ?? 0, ahora = o.ahora ?? (() => Date.now()), cache = new Map<string, { t: number; sub: string; empresa: string }>();
  const huella = async (jwt: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(jwt))), (b) => b.toString(16).padStart(2, "0")).join("");
  return async (req) => {
    if (req.method !== "POST") return json({ codigo: "no_encontrado" }, 404);
    const jwt = /^Bearer (\S+)$/.exec(req.headers.get("x-usuario-jwt") ?? "")?.[1]; if (!jwt) return json({ codigo: "no_autorizado", mensaje: "Sesión no válida" }, 401);
    const claims = await o.verificarJwt(jwt); if (!claims) return json({ codigo: "no_autorizado", mensaje: "Sesión no válida" }, 401);
    const largo = Number(req.headers.get("content-length") ?? "0"); if (largo > MAX_BYTES) return json({ codigo: "demasiado_grande" }, 413);
    let cuerpo: { fn?: unknown; args?: unknown }; try { const t = await req.text(); if (t.length > MAX_BYTES) return json({ codigo: "demasiado_grande" }, 413); cuerpo = JSON.parse(t); } catch { return json({ codigo: "solicitud_invalida" }, 400); }
    const fn = cuerpo.fn, args = cuerpo.args ?? {};
    if (typeof fn !== "string" || !/^[a-z_0-9]+$/.test(fn) || !FN_DELEGABLES.has(fn)) return json({ codigo: "no_permitida", mensaje: "Función no permitida" }, 403);
    if (typeof args !== "object" || args === null || Array.isArray(args) || !Object.keys(args).every((k) => /^p_[a-z_0-9]+$/.test(k))) return json({ codigo: "solicitud_invalida" }, 400);
    let empresa: string | null = null; const h = ttl > 0 ? await huella(jwt) : "", previo = ttl > 0 ? cache.get(h) : undefined;
    if (previo && ahora() - previo.t < ttl && previo.sub === claims.sub) empresa = previo.empresa;
    else { try { empresa = await o.empresaDe(jwt); } catch { return json({ codigo: "no_autorizado", mensaje: "Sesión no válida" }, 401); } }
    if (!empresa || !UUID.test(empresa)) return json({ codigo: "no_autorizado", mensaje: "Sesión no válida" }, 401);
    if (ttl > 0) { if (cache.size > 500) cache.clear(); cache.set(h, { t: ahora(), sub: claims.sub, empresa }); }
    const { p_empresa, p_sesion: _s, p_actor: _a, ...resto } = args as Record<string, unknown>;
    if (p_empresa !== undefined && String(p_empresa).toLowerCase() !== empresa.toLowerCase()) return json({ codigo: "identidad_distinta", mensaje: "La empresa de la llamada no es la de la sesión" }, 403);
    try { return json({ resultado: await o.sys().rpc(`fel_sys_${fn}`, { p_empresa: empresa, ...resto, ...(FN_CON_ACTOR.has(fn) ? { p_actor: claims.sub } : {}) }) ?? null }); }
    catch (e) { const m = (e as Error).message ?? ""; const c = (e as { codigo?: string; code?: string }); return json({ codigo: String(c.codigo ?? c.code ?? "error_bd").slice(0, 20), mensaje: /^FEL_/.test(m) ? m.slice(0, 300) : "Error de base de datos" }, 400); }   // jamás detalles de la base
  };
}
