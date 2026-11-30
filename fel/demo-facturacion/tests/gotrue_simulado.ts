// GoTrue (Supabase Auth) SIMULADO para las pruebas de W6 — SOLO PRUEBAS, nunca producción. Reproduce el CONTRATO que usa el BFF (src/auth_supabase.ts):
//   · POST /auth/v1/token?grant_type=password  → tokens + usuario con sus factores; contraseña mala o cuenta inexistente → 400 `invalid_credentials` (idéntico: no enumera).
//   · POST /auth/v1/token?grant_type=refresh_token → ROTACIÓN del refresh token; uno ya usado se acepta solo dentro del «reuse interval» (devuelve el MISMO hijo, como GoTrue);
//     fuera de él se trata como REUTILIZADO y se REVOCA la sesión completa (borra la fila de `auth.sessions`) → 400 `refresh_token_already_used`.
//   · GET /auth/v1/user · POST /auth/v1/factors/{id}/challenge · POST /auth/v1/factors/{id}/verify (TOTP real con src/totp.ts; sube la sesión a `aal2` en `auth.sessions` y emite tokens aal2 con el MISMO session_id)
//   · POST /auth/v1/logout?scope=local → elimina la sesión (efecto inmediato en la base)
//   · GET /auth/v1/.well-known/jwks.json → llave pública ES256 (kid); los access tokens van firmados ES256 con claims `sub, role, aal, session_id, exp, iss, aud` como los de Supabase.
// El estado de sesiones vive en `auth.sessions` de la MISMA base local que usa el emulador de PostgREST: lo que GoTrue crea o borra es exactamente lo que la base comprueba.
import type { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { verificar as verificarTotp } from "../src/totp.ts";

const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const aleatorio = (n: number) => b64u(crypto.getRandomValues(new Uint8Array(n)));
export interface UsuarioSim { id: string; correo: string; clave?: string; semillaTotp?: string; factorId?: string; /** gestión de cuenta: factores TOTP aún sin verificar (inscripción en curso) */ pendientes?: { id: string; semilla: string; nombre: string }[]; confirmado?: boolean }
export interface OpcionesGoTrue { db: PGlite; usuarios: UsuarioSim[]; apikey: string; url: string; ahora?: () => number; vidaAccesoS?: number; reusoMs?: number;
  /** Extensión (tests/gotrue_cuentas.ts): recibe los internos del simulador y devuelve un manejador que se consulta ANTES que las rutas base; `null` = no es suya */ extender?: (x: InternosGoTrue) => (req: Request, u: URL, ruta: string) => Promise<Response | null> }
/** Lo que el simulador comparte con su extensión (gestión de cuenta): el mismo estado de sesiones, refrescos y usuarios, y los mismos emisores de tokens. */
export interface InternosGoTrue {
  db: PGlite; apikey: string; usuarios: UsuarioSim[]; porCorreo: Map<string, UsuarioSim>; porId: Map<string, UsuarioSim>;
  sesiones: Map<string, { userId: string; aal: "aal1" | "aal2"; /** métodos de autenticación de la sesión con su instante (claim `amr`); se conservan al renovar el token, como en GoTrue */ amr?: { method: string; timestamp: number }[] }>; refrescos: Map<string, Refresco>; desafios: Map<string, { factor: string; userId: string; hasta: number }>; ahora: () => number; vida: number; emisor: string;
  json: (st: number, x: unknown) => Response; error: (st: number, codigo: string) => Response; aleatorio: (n: number) => string;
  emitir: (sid: string, refresco: string) => Promise<Response>; nuevaSesion: (userId: string) => Promise<{ sid: string; rt: string }>;
  sesionDe: (req: Request) => Promise<{ userId: string; sid: string } | null>; revocar: (sid: string) => Promise<void>; llamadas: Record<string, number>;
  usuarioJson: (u: UsuarioSim) => unknown;
}
export interface Refresco { sid: string; usado: boolean; usadoEn?: number; hijo?: string }

export async function crearGoTrueSimulado(o: OpcionesGoTrue) {
  const ahora = o.ahora ?? (() => Date.now()), vida = o.vidaAccesoS ?? 3600, reuso = o.reusoMs ?? 10_000, emisor = `${o.url.replace(/\/$/, "")}/auth/v1`;
  const generar = async (kid: string) => { const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair; const pub = await crypto.subtle.exportKey("jwk", k.publicKey); return { kid, privada: k.privateKey, publica: { ...pub, kid, alg: "ES256", use: "sig" } as JsonWebKey & { kid: string } }; };
  const llave = await generar("llave-sim-1"), ajena = await generar("llave-sim-1");   // «ajena»: MISMO kid, otra clave (quien no es Supabase Auth)
  const firmarCon = async (k: typeof llave, claims: Record<string, unknown>, alg = "ES256") => {
    const h = b64u(new TextEncoder().encode(JSON.stringify({ alg, typ: "JWT", kid: k.kid }))), p = b64u(new TextEncoder().encode(JSON.stringify(claims)));
    return `${h}.${p}.${b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.privada, new TextEncoder().encode(`${h}.${p}`)))}`;
  };
  const porCorreo = new Map(o.usuarios.map((u) => [u.correo.toLowerCase(), u])), porId = new Map(o.usuarios.map((u) => [u.id, u]));
  const sesiones = new Map<string, { userId: string; aal: "aal1" | "aal2"; /** métodos de autenticación de la sesión con su instante (claim `amr`); se conservan al renovar el token, como en GoTrue */ amr?: { method: string; timestamp: number }[] }>(), refrescos = new Map<string, Refresco>(), desafios = new Map<string, { factor: string; userId: string; hasta: number }>();
  const llamadas = { clave: 0, refresh: 0, usuario: 0, desafio: 0, verificar: 0, cerrar: 0, rechazadasPorKey: 0 };
  const json = (st: number, x: unknown) => new Response(st === 204 ? null : JSON.stringify(x), { status: st, headers: { "content-type": "application/json" } });
  const error = (st: number, codigo: string) => json(st, { code: st, error_code: codigo, msg: codigo });
  const claimsAcceso = (userId: string, sid: string, aal: string) => { const t = Math.floor(ahora() / 1000), u = porId.get(userId)!; return { iss: emisor, aud: "authenticated", sub: userId, role: "authenticated", email: u.correo, session_id: sid, aal, amr: sesiones.get(sid)?.amr ?? [{ method: aal === "aal2" ? "totp" : "password", timestamp: t }], iat: t, exp: t + vida, app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {}, is_anonymous: false }; };
  const usuarioJson = (u: UsuarioSim) => ({ id: u.id, email: u.correo, aud: "authenticated", role: "authenticated", factors: [...(u.semillaTotp ? [{ id: u.factorId, factor_type: "totp", status: "verified", friendly_name: "movil", created_at: new Date(ahora()).toISOString() }] : []), ...(u.pendientes ?? []).map((x) => ({ id: x.id, factor_type: "totp", status: "unverified", friendly_name: x.nombre, created_at: new Date(ahora()).toISOString() }))] });
  const emitir = async (sid: string, refresco: string) => { const s = sesiones.get(sid)!, u = porId.get(s.userId)!; return json(200, { access_token: await firmarCon(llave, claimsAcceso(s.userId, sid, s.aal)), token_type: "bearer", expires_in: vida, expires_at: Math.floor(ahora() / 1000) + vida, refresh_token: refresco, user: usuarioJson(u) }); };
  const revocar = async (sid: string) => { sesiones.delete(sid); for (const [t, r] of refrescos) if (r.sid === sid) refrescos.delete(t); await o.db.query("delete from auth.sessions where id = $1", [sid]); };
  /** Valida un access token como lo haría GoTrue: firma propia, vigencia y sesión viva. */
  const sesionDe = async (req: Request) => {
    const t = /^Bearer (\S+)$/.exec(req.headers.get("authorization") ?? "")?.[1]; if (!t) return null;
    try { const [h, p, s] = t.split("."); const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await crypto.subtle.importKey("jwk", llave.publica, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]), deB64u(s), new TextEncoder().encode(`${h}.${p}`)); if (!ok) return null;
      const c = JSON.parse(new TextDecoder().decode(deB64u(p))) as { sub: string; exp: number; session_id: string }; if (c.exp * 1000 < ahora() || !sesiones.has(c.session_id)) return null; return { userId: c.sub, sid: c.session_id }; } catch { return null; }
  };
  const nuevaSesion = async (userId: string) => { const sid = crypto.randomUUID(); sesiones.set(sid, { userId, aal: "aal1" }); await o.db.query("insert into auth.sessions (id, user_id, aal) values ($1, $2, 'aal1')", [sid, userId]); const rt = aleatorio(9); refrescos.set(rt, { sid, usado: false }); return { sid, rt }; };

  let ext: ((req: Request, u: URL, ruta: string) => Promise<Response | null>) | undefined;
  const manejar = async (entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(entrada, init), u = new URL(req.url); if (!u.pathname.startsWith("/auth/v1/")) return json(404, { msg: "no existe" });
    const ruta = u.pathname.slice("/auth/v1".length);
    if (ruta === "/.well-known/jwks.json" && req.method === "GET") return json(200, { keys: [llave.publica] });
    if (ext) { const r = await ext(req, u, ruta); if (r) return r; }   // gestión de cuenta (invitar, recuperar, inscribir factores…): solo si el entorno la carga
    if (req.headers.get("apikey") !== o.apikey) { llamadas.rechazadasPorKey++; return json(401, { message: "No API key found in request" }); }
    const cuerpo = async () => { try { return JSON.parse((await req.text()) || "{}") as Record<string, unknown>; } catch { return {}; } };
    if (ruta === "/token" && req.method === "POST") {
      const b = await cuerpo(), tipo = u.searchParams.get("grant_type");
      if (tipo === "password") {
        llamadas.clave++; const x = porCorreo.get(String(b.email ?? "").toLowerCase()); if (!x || x.clave !== b.password) return error(400, "invalid_credentials");
        const { sid, rt } = await nuevaSesion(x.id); return emitir(sid, rt);
      }
      if (tipo === "refresh_token") {
        llamadas.refresh++; const r = refrescos.get(String(b.refresh_token ?? "")); if (!r) return error(400, "refresh_token_not_found");
        if (!sesiones.has(r.sid)) return error(400, "session_not_found");
        if (r.usado) {
          if (r.hijo && refrescos.has(r.hijo) && ahora() - (r.usadoEn ?? 0) <= reuso) return emitir(r.sid, r.hijo);   // dentro del «reuse interval»: el MISMO hijo
          await revocar(r.sid); return error(400, "refresh_token_already_used");   // reutilización: se revoca la sesión entera
        }
        r.usado = true; r.usadoEn = ahora(); r.hijo = aleatorio(9); refrescos.set(r.hijo, { sid: r.sid, usado: false }); return emitir(r.sid, r.hijo);
      }
      return error(400, "unsupported_grant_type");
    }
    const s = await sesionDe(req);
    if (ruta === "/user" && req.method === "GET") { llamadas.usuario++; return s ? json(200, usuarioJson(porId.get(s.userId)!)) : error(401, "bad_jwt"); }
    if (ruta === "/logout" && req.method === "POST") { llamadas.cerrar++; if (!s) return error(401, "bad_jwt"); await revocar(s.sid); return json(204, null); }
    const f = /^\/factors\/([^/]+)\/(challenge|verify)$/.exec(ruta);
    if (f && req.method === "POST") {
      if (!s) return error(401, "bad_jwt"); const x = porId.get(s.userId)!; if (!x.semillaTotp || x.factorId !== f[1]) return error(404, "mfa_factor_not_found");
      if (f[2] === "challenge") { llamadas.desafio++; const id = crypto.randomUUID(); desafios.set(id, { factor: f[1], userId: s.userId, hasta: ahora() + 300_000 }); return json(200, { id, type: "totp", expires_at: Math.floor(ahora() / 1000) + 300 }); }
      llamadas.verificar++; const b = await cuerpo(), d = desafios.get(String(b.challenge_id ?? ""));
      if (!d || d.userId !== s.userId || d.factor !== f[1] || d.hasta < ahora()) return error(400, "mfa_challenge_expired");
      desafios.delete(String(b.challenge_id));   // un desafío es de un solo uso
      if (!(await verificarTotp(x.semillaTotp, String(b.code ?? ""), ahora()))) return error(400, "mfa_verification_failed");
      sesiones.get(s.sid)!.aal = "aal2"; await o.db.query("update auth.sessions set aal = 'aal2' where id = $1", [s.sid]);   // la base lo ve de inmediato
      for (const [t, r] of refrescos) if (r.sid === s.sid) refrescos.delete(t);   // rotación: el refresh token anterior de esta sesión deja de valer
      const rt = aleatorio(9); refrescos.set(rt, { sid: s.sid, usado: false }); return emitir(s.sid, rt);
    }
    return json(404, { msg: "ruta no simulada" });
  };
  const internos = { db: o.db, apikey: o.apikey, usuarios: o.usuarios, porCorreo, porId, sesiones, refrescos, desafios, ahora, vida, emisor, json, error, aleatorio, b64u, emitir, nuevaSesion, sesionDe, revocar, usuarioJson, claimsAcceso, llamadas, firmarCon: (claims: Record<string, unknown>) => firmarCon(llave, claims) };
  ext = o.extender?.(internos as unknown as InternosGoTrue);
  return {
    internos, fetch: manejar as typeof fetch, url: o.url, emisor, llamadas, jwks: () => ({ keys: [llave.publica] }), sesiones, refrescos,
    /** Un access token firmado por la llave PROPIA (para forjar casos: claims arbitrarios) o por una AJENA (mismo kid, otra clave). */
    firmar: (claims: Record<string, unknown>, o2: { ajena?: boolean } = {}) => firmarCon(o2.ajena ? ajena : llave, claims),
    claims: claimsAcceso,
    crearSesion: async (userId: string, aal: "aal1" | "aal2" = "aal1") => { const sid = crypto.randomUUID(); sesiones.set(sid, { userId, aal }); await o.db.query("insert into auth.sessions (id, user_id, aal) values ($1, $2, $3)", [sid, userId, aal]); return sid; },
    revocar,
  };
}
export type GoTrueSimulado = Awaited<ReturnType<typeof crearGoTrueSimulado>>;
