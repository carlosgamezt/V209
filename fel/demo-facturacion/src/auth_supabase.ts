// W6 · INICIO DE SESIÓN POR SUPABASE AUTH (BFF). APAGADO por defecto: solo existe con `FEL_AUTH=supabase` (ver nube/funcion.ts). Sin él, nada de este archivo se usa.
// El navegador NO habla con GoTrue ni guarda tokens en JavaScript: habla con este servidor (`nexa-api`), que lo hace por él y guarda los tokens en cookies `HttpOnly; Secure; SameSite=Strict`:
//   · POST /api/auth/login   correo + contraseña → GoTrue `/token?grant_type=password` (llave PÚBLICA). Si la cuenta tiene un factor TOTP verificado, la sesión queda en `aal1` y hace falta el paso siguiente.
//   · POST /api/auth/mfa     código de 6 dígitos → GoTrue `/factors/{id}/challenge` + `/verify` → sesión `aal2` (el servidor busca el factor; el navegador no lo conoce).
//   · POST /api/auth/logout  GoTrue `/logout?scope=local` (la sesión se elimina en `auth.sessions`: la base deja de servirla de inmediato) y borra las cookies.
//   · GET  /api/sesion       estado para la pantalla de acceso (sin datos sensibles).
//   · Renovación IMPLÍCITA: cuando al access token le falta poco para vencer (o venció) y hay refresh token, el servidor renueva (con rotación) y reenvía las cookies nuevas. UNA sola renovación compartida
//     por refresh token: dos peticiones simultáneas no se invalidan; un refresh token ya rotado se acepta solo dentro de una ventana corta (la misma que GoTrue llama «reuse interval») y luego GoTrue lo trata
//     como reutilizado y REVOCA la sesión completa (comportamiento de GoTrue, que aquí solo se respeta y se reporta como sesión terminada).
// Lo que este archivo NO decide: la identidad ni los permisos. El access token se verifica (firma, `exp`) y se reenvía como `x-usuario-jwt`; la persona, su empresa, la sesión viva y el MFA los decide la BASE
// (`api.mi_persona`, M-W0). Ninguna cookie propia (`fel_sid`), selector de personas (`x-demo-usuario`) ni cabecera `x-usuario-jwt` del cliente se acepta. NUNCA se registra ni se imprime un token o una contraseña.
import { AsyncLocalStorage } from "node:async_hooks";
import { LimiteTasa } from "./limite.ts";
import { crearRpcDataApi } from "./puerto_datos.ts";
import type { Claims } from "./verificador_jwt.ts";
import type { Persona } from "./almacen.ts";

export const COOKIE_ACCESO = "fel_at", COOKIE_REFRESCO = "fel_rt";
type Limite = { permitir(clave: string): { ok: boolean; reintentarEnS: number } | Promise<{ ok: boolean; reintentarEnS: number }> };
export interface Tokens { acceso: string; refresco: string; expiraEnS: number; factores: { id: string; tipo: string; estado: string }[] }
export type ResultadoGoTrue<T> = { ok: true; v: T } | { ok: false; estado: number; codigo: string };
/** Persona tal como la entrega la base (`api.mi_persona`). */
export interface PersonaAuth extends Persona { plataforma: boolean; aal2: boolean; mfaInscrito: boolean; mfaObligatoria: boolean }

const json = (x: unknown, status = 200, extra: [string, string][] = []) => { const h = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); for (const [k, v] of extra) h.append(k, v); return new Response(JSON.stringify(x), { status, headers: h }); };
const sha256 = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))), (x) => x.toString(16).padStart(2, "0")).join("");
const MSG_GENERICO = "Correo o contraseña incorrectos.";

/** Cliente mínimo de GoTrue (Supabase Auth). Solo lo que usa el BFF; la llave es la PÚBLICA (anon/publishable). */
export function crearClienteGoTrue(o: { url: string; apikey: string; fetch?: typeof fetch }) {
  const f = o.fetch ?? fetch, base = o.url.replace(/\/$/, "");
  if (!/^https:\/\/|^http:\/\/127\.0\.0\.1|^http:\/\/localhost/.test(base)) throw new Error("La dirección de Supabase Auth debe ser https (o local)");
  const pedir = async (metodo: string, ruta: string, cuerpo?: unknown, acceso?: string): Promise<ResultadoGoTrue<Record<string, unknown>>> => {
    let r: Response;
    try { r = await f(base + ruta, { method: metodo, headers: { "content-type": "application/json", apikey: o.apikey, ...(acceso ? { authorization: `Bearer ${acceso}` } : {}) }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), redirect: "manual" }); }
    catch { return { ok: false, estado: 0, codigo: "red" }; }
    const txt = await r.text(); let j: Record<string, unknown> = {}; try { j = txt ? JSON.parse(txt) : {}; } catch { /* respuesta sin JSON */ }
    if (r.status >= 200 && r.status < 300) return { ok: true, v: j };
    const cod = typeof j.error_code === "string" ? j.error_code : typeof j.error === "string" ? j.error : "error"; return { ok: false, estado: r.status, codigo: /^[a-z0-9_]{1,60}$/.test(cod) ? cod : "error" };   // solo el código: jamás el cuerpo (puede arrastrar datos)
  };
  const aTokens = (j: Record<string, unknown>): Tokens | null => {
    if (typeof j.access_token !== "string" || typeof j.refresh_token !== "string") return null;
    const u = (j.user ?? {}) as { factors?: { id?: unknown; factor_type?: unknown; status?: unknown }[] };
    return { acceso: j.access_token, refresco: j.refresh_token, expiraEnS: typeof j.expires_in === "number" && j.expires_in > 0 ? j.expires_in : 3600,
      factores: (Array.isArray(u.factors) ? u.factors : []).map((x) => ({ id: String(x.id), tipo: String(x.factor_type), estado: String(x.status) })) };
  };
  const conTokens = (r: ResultadoGoTrue<Record<string, unknown>>): ResultadoGoTrue<Tokens> => { if (!r.ok) return r; const t = aTokens(r.v); return t ? { ok: true, v: t } : { ok: false, estado: 502, codigo: "respuesta_invalida" }; };
  return {
    clave: async (correo: string, clave: string) => conTokens(await pedir("POST", "/token?grant_type=password", { email: correo, password: clave })),
    renovar: async (refresco: string) => conTokens(await pedir("POST", "/token?grant_type=refresh_token", { refresh_token: refresco })),
    usuario: async (acceso: string) => { const r = await pedir("GET", "/user", undefined, acceso); if (!r.ok) return r; const t = aTokens({ access_token: "x", refresh_token: "x", user: r.v }); return { ok: true, v: t!.factores } as ResultadoGoTrue<Tokens["factores"]>; },
    desafio: async (acceso: string, factor: string) => { const r = await pedir("POST", `/factors/${encodeURIComponent(factor)}/challenge`, {}, acceso); if (!r.ok) return r; return typeof r.v.id === "string" ? { ok: true, v: r.v.id } as ResultadoGoTrue<string> : { ok: false, estado: 502, codigo: "respuesta_invalida" } as ResultadoGoTrue<string>; },
    verificar: async (acceso: string, factor: string, desafio: string, codigo: string) => conTokens(await pedir("POST", `/factors/${encodeURIComponent(factor)}/verify`, { challenge_id: desafio, code: codigo }, acceso)),
    cerrar: async (acceso: string) => await pedir("POST", "/logout?scope=local", {}, acceso),
  };
}
export type ClienteGoTrue = ReturnType<typeof crearClienteGoTrue>;

export interface OpcionesAuthSupabase {
  /** Supabase Auth, p. ej. `https://<ref>.supabase.co/auth/v1` */ urlAuth: string;
  /** Data API (para `api.mi_persona`), p. ej. `https://<ref>.supabase.co` */ urlDatos: string;
  /** Llave PÚBLICA del proyecto */ apikey: string;
  /** Verifica FIRMA (ES256/RS256 por JWKS), `exp` y `sub` (ver verificador_jwt.ts) */ verificarJwt: (jwt: string) => Promise<Claims | null>;
  fetch?: typeof fetch; ahora?: () => number;
  /** Cookies `Secure` (siempre en producción; solo las pruebas locales sin HTTPS lo apagan) */ seguro?: boolean;
  /** Margen para renovar antes del vencimiento (s) */ margenRenovarS?: number;
  /** Ventana en que un refresh token ya rotado se resuelve con la MISMA respuesta (ms); ≤ el «reuse interval» de GoTrue */ graciaMs?: number;
  /** Vida de la cookie de refresco (s) */ vidaRefrescoS?: number;
  limiteCorreo?: Limite; limiteIp?: Limite; limiteMfa?: Limite;
  /** Host público con el que la persona llegó (para comparar con `Origin`); por omisión, la cabecera Host */ hostDe?: (req: Request) => string;
  ipDe?: (req: Request) => string;
  /** Eventos sin secretos (nombre y números): para vigilancia y pruebas */ registrar?: (evento: string, d?: Record<string, string | number | boolean>) => void;
}
interface Ambito { jwt: string; claims: Claims; persona: Promise<PersonaAuth> }
type Renovacion = { promesa: Promise<ResultadoGoTrue<Tokens>>; hasta: number };

const MAX_CUERPO = 4096;
export function crearAuthSupabase(o: OpcionesAuthSupabase) {
  const ahora = o.ahora ?? (() => Date.now()), seguro = o.seguro !== false, margen = o.margenRenovarS ?? 60, gracia = o.graciaMs ?? 10_000, vidaRt = o.vidaRefrescoS ?? 8 * 3600;
  const go = crearClienteGoTrue({ url: o.urlAuth, apikey: o.apikey, fetch: o.fetch });
  const limCorreo = o.limiteCorreo ?? new LimiteTasa(5, 60_000, ahora), limIp = o.limiteIp ?? new LimiteTasa(30, 60_000, ahora), limMfa = o.limiteMfa ?? new LimiteTasa(5, 60_000, ahora);
  const hostDe = o.hostDe ?? ((r: Request) => (r.headers.get("host") ?? new URL(r.url).host).toLowerCase()), ipDe = o.ipDe ?? ((r: Request) => r.headers.get("cf-connecting-ip") ?? r.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "?");
  const reg = o.registrar ?? (() => {}), ambito = new AsyncLocalStorage<Ambito>();
  const dataApi = (jwt: string) => crearRpcDataApi({ url: o.urlDatos, apikey: o.apikey, fetch: o.fetch }, () => jwt);

  // ---------------------------------------------------------------- cookies
  const atributos = `Path=/; HttpOnly; SameSite=Strict${seguro ? "; Secure" : ""}`;
  const cookieDe = (req: Request, n: string): string | null => { const m = new RegExp(`(?:^|;\\s*)${n}=([A-Za-z0-9._~-]{1,4096})(?=;|\\s*$)`).exec(req.headers.get("cookie") ?? ""); return m ? m[1] : null; };
  const poner = (t: Tokens): [string, string][] => [["set-cookie", `${COOKIE_ACCESO}=${t.acceso}; ${atributos}; Max-Age=${Math.max(1, Math.floor(t.expiraEnS))}`], ["set-cookie", `${COOKIE_REFRESCO}=${t.refresco}; ${atributos}; Max-Age=${vidaRt}`]];
  const borrar = (): [string, string][] => [["set-cookie", `${COOKIE_ACCESO}=; ${atributos}; Max-Age=0`], ["set-cookie", `${COOKIE_REFRESCO}=; ${atributos}; Max-Age=0`]];

  // ---------------------------------------------------------------- renovación con UNA sola llamada compartida por refresh token
  const renovaciones = new Map<string, Renovacion>();
  async function renovar(refresco: string): Promise<ResultadoGoTrue<Tokens>> {
    const k = await sha256(refresco), t = ahora();
    if (renovaciones.size > 500) for (const [c, v] of renovaciones) if (v.hasta <= t) renovaciones.delete(c);
    const previa = renovaciones.get(k); if (previa && previa.hasta > t) return previa.promesa;
    const entrada: Renovacion = { promesa: go.renovar(refresco), hasta: Number.POSITIVE_INFINITY };   // mientras se resuelve, quien llegue espera la MISMA promesa
    renovaciones.set(k, entrada);
    entrada.promesa.then((r) => { entrada.hasta = ahora() + gracia; reg(r.ok ? "renovacion_ok" : "renovacion_rechazada", { estado: r.ok ? 200 : r.estado }); }, () => renovaciones.delete(k));
    return entrada.promesa;
  }

  // ---------------------------------------------------------------- autenticar una petición (cookies → access token verificado, con renovación implícita)
  type Auth = { ok: true; jwt: string; claims: Claims; cookies: [string, string][] } | { ok: false; respuesta: Response };
  const sinSesion = (codigo = "no_sesion", mensaje = "Inicia sesión para continuar", status = 401) => json({ codigo, mensaje }, status, borrar());
  async function autenticar(req: Request): Promise<Auth> {
    const at = cookieDe(req, COOKIE_ACCESO), rt = cookieDe(req, COOKIE_REFRESCO);
    let jwt = at, claims = at ? await o.verificarJwt(at) : null, cookies: [string, string][] = [];
    if ((!claims || claims.exp - ahora() / 1000 < margen) && rt) {
      const r = await renovar(rt);
      if (r.ok) { const c2 = await o.verificarJwt(r.v.acceso); if (c2) { jwt = r.v.acceso; claims = c2; cookies = poner(r.v); } }
      else if (r.estado !== 0 && r.estado < 500) return { ok: false, respuesta: sinSesion() };   // GoTrue rechazó el refresh token (vencido, reutilizado, sesión revocada): no hay sesión
      else if (!claims) return { ok: false, respuesta: json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible. Inténtalo de nuevo en un momento." }, 503) };
    }
    if (!claims || !jwt) return { ok: false, respuesta: sinSesion() };
    return { ok: true, jwt, claims, cookies };
  }
  /** Persona según la BASE (memorizada durante la petición). Lanza si la sesión ya no está viva. */
  function leerPersona(jwt: string): Promise<PersonaAuth> {
    return (async () => {
      const j = await dataApi(jwt)("mi_persona", {}) as { user_id?: string; nombre?: string; plataforma?: boolean; empresa_id?: string | null; rol?: string | null; aal2?: boolean; mfa_inscrito?: boolean; mfa_obligatoria?: boolean } | null;
      if (!j || typeof j.user_id !== "string") throw new Error("persona no válida");
      return { id: j.user_id, nombre: j.nombre ?? "", rol: j.rol ?? "", descripcion: "", empresa: j.empresa_id ?? null, plataforma: j.plataforma === true, aal2: j.aal2 === true, mfaInscrito: j.mfa_inscrito === true, mfaObligatoria: j.mfa_obligatoria === true };
    })();
  }
  const esRechazoDeSesion = (e: unknown) => e instanceof Error && /FEL_NO_AUTORIZADO/.test(e.message);   // la base (o la pasarela) dijo «sesión no válida / cuenta desactivada»
  /** «ok» · «requerida» (hay factor verificado, o la plataforma lo exige, y la sesión sigue en aal1) · «no_configurada» (se exige y no hay factor) */
  const nivelMfa = (p: PersonaAuth): "ok" | "requerida" | "no_configurada" => p.aal2 ? "ok" : p.mfaInscrito ? "requerida" : p.mfaObligatoria ? "no_configurada" : "ok";

  // ---------------------------------------------------------------- comprobaciones de la petición
  const esSegura = (m: string) => m === "GET" || m === "HEAD" || m === "OPTIONS";
  function origenInvalido(req: Request): boolean {
    if (esSegura(req.method)) return false;
    if (req.headers.get("x-demo") !== "1") return true;   // cabecera propia: un formulario de otro sitio no puede ponerla, y un fetch de otro origen exigiría un preflight que no se concede
    const origen = req.headers.get("origin"); if (!origen) return false;   // los navegadores lo envían en POST; sin él solo vale con la cabecera propia
    try { return new URL(origen).host.toLowerCase() !== hostDe(req); } catch { return true; }
  }
  async function cuerpo(req: Request): Promise<Record<string, unknown> | null> {
    const t = await req.text(); if (t.length > MAX_CUERPO) return null;
    try { const x = t ? JSON.parse(t) : {}; return x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null; } catch { return null; }
  }
  const entradaInvalida = () => json({ codigo: "entrada_invalida", mensaje: "Los datos enviados no son válidos." }, 400);
  const limitado = (s: number) => json({ codigo: "limite", mensaje: "Demasiados intentos. Espera un momento e inténtalo de nuevo." }, 429, [["retry-after", String(s)]]);

  async function estadoSesion(req: Request): Promise<Response> {
    const a = await autenticar(req); if (!a.ok) return a.respuesta.status === 401 ? json({ autenticado: false, modo: "supabase" }, 200, a.respuesta.headers.getSetCookie().map((c) => ["set-cookie", c] as [string, string])) : a.respuesta;
    try {
      const p = await leerPersona(a.jwt), n = nivelMfa(p);
      if (n !== "ok") return json({ autenticado: false, modo: "supabase", mfa_requerido: n === "requerida", mfa_no_configurada: n === "no_configurada" }, 200, a.cookies);
      return json({ autenticado: true, modo: "supabase", nombre: p.nombre, rol: p.rol }, 200, a.cookies);
    } catch (e) { if (esRechazoDeSesion(e)) return json({ autenticado: false, modo: "supabase" }, 200, borrar()); reg("persona_error"); return json({ codigo: "no_disponible", mensaje: "El servicio no está disponible." }, 503); }
  }
  async function login(req: Request): Promise<Response> {
    const b = await cuerpo(req); const correo = typeof b?.correo === "string" ? b.correo.trim().toLowerCase() : "", clave = typeof b?.clave === "string" ? b.clave : "";
    if (!b || correo.length < 3 || correo.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(correo) || clave.length < 1 || clave.length > 200) return entradaInvalida();
    const li = await limIp.permitir(`auth-ip:${ipDe(req)}`), lc = await limCorreo.permitir(`auth-correo:${correo}`);   // el límite por correo vale igual exista o no la cuenta: no revela nada
    if (!li.ok || !lc.ok) { reg("login_limitado"); return limitado(Math.max(li.reintentarEnS, lc.reintentarEnS)); }
    const r = await go.clave(correo, clave);
    if (!r.ok) { reg("login_fallido", { estado: r.estado }); return r.estado === 0 || r.estado >= 500 ? json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible. Inténtalo de nuevo en un momento." }, 503) : r.estado === 429 ? limitado(60) : json({ codigo: "credenciales", mensaje: MSG_GENERICO }, 401); }
    const claims = await o.verificarJwt(r.v.acceso); if (!claims) { reg("login_token_invalido"); return json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible." }, 503); }
    return await responderSesion(r.v, 200);
  }
  /** Pone las cookies de los tokens y responde con el estado (qué sigue: entrar, código TOTP o aviso). */
  async function responderSesion(t: Tokens, status: number): Promise<Response> {
    const c = poner(t);
    try {
      const p = await leerPersona(t.acceso), n = nivelMfa(p);
      if (n === "requerida") return json({ autenticado: false, mfa_requerido: true, modo: "supabase" }, status, c);
      if (n === "no_configurada") { await go.cerrar(t.acceso); return json({ codigo: "mfa_no_configurada", mensaje: "Tu cuenta debe tener la verificación en dos pasos configurada. Contacta al administrador de la plataforma.", autenticado: false }, 403, borrar()); }   // no se deja una sesión huérfana en Auth
      if (!p.plataforma && !p.empresa) { await go.cerrar(t.acceso); return json({ codigo: "sin_acceso", mensaje: "Tu cuenta no tiene una empresa asignada (o pertenece a varias y debe elegir una). Contacta al administrador." }, 403, borrar()); }
      return json({ autenticado: true, nombre: p.nombre, rol: p.rol, modo: "supabase" }, status, c);
    } catch (e) { if (esRechazoDeSesion(e)) return json({ codigo: "credenciales", mensaje: MSG_GENERICO }, 401, borrar()); reg("persona_error"); return json({ codigo: "no_disponible", mensaje: "El servicio no está disponible." }, 503); }
  }
  async function mfa(req: Request): Promise<Response> {
    const a = await autenticar(req); if (!a.ok) return a.respuesta;
    const b = await cuerpo(req); const codigo = typeof b?.codigo === "string" ? b.codigo.trim() : "";
    if (!b || !/^\d{6}$/.test(codigo)) return json({ codigo: "mfa_incorrecto", mensaje: "El código no es correcto o venció. Inténtalo con el siguiente." }, 401, a.cookies);
    const l = await limMfa.permitir(`auth-mfa:${a.claims.sub}`); if (!l.ok) { reg("mfa_limitado"); return limitado(l.reintentarEnS); }
    const fs = await go.usuario(a.jwt); if (!fs.ok) return fs.estado === 401 ? sinSesion() : json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible." }, 503);
    const factor = fs.v.find((x) => x.tipo === "totp" && x.estado === "verified"); if (!factor) return json({ codigo: "mfa_no_configurada", mensaje: "Tu cuenta no tiene la verificación en dos pasos configurada." }, 403, a.cookies);
    const d = await go.desafio(a.jwt, factor.id); if (!d.ok) return d.estado === 401 ? sinSesion() : json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible." }, 503);
    const v = await go.verificar(a.jwt, factor.id, d.v, codigo);
    if (!v.ok) { reg("mfa_fallido", { estado: v.estado }); return v.estado === 400 || v.estado === 422 ? json({ codigo: "mfa_incorrecto", mensaje: "El código no es correcto o venció. Inténtalo con el siguiente." }, 401, a.cookies) : v.estado === 401 ? sinSesion() : json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible." }, 503); }
    if (!(await o.verificarJwt(v.v.acceso))) return json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible." }, 503);
    return await responderSesion(v.v, 200);
  }
  async function logout(req: Request): Promise<Response> {
    let at = cookieDe(req, COOKIE_ACCESO); const rt = cookieDe(req, COOKIE_REFRESCO);
    if ((!at || !(await o.verificarJwt(at))) && rt) { const r = await renovar(rt); at = r.ok ? r.v.acceso : null; }   // sin access token vigente, se renueva solo para poder revocar la sesión
    let revocada = !at;   // sin ninguna credencial no hay nada que revocar
    if (at) { const r = await go.cerrar(at); revocada = r.ok || r.estado === 401 || r.estado === 403 || r.estado === 404; reg("logout", { revocada }); }
    return json(revocada ? { ok: true } : { codigo: "cierre_incompleto", mensaje: "Cerramos tu sesión en este navegador, pero no pudimos confirmar el cierre en el servidor." }, revocada ? 200 : 502, borrar());
  }

  return {
    /** Atiende `/api/auth/*` y `/api/sesion`; deja la petición ya autenticada (con `x-usuario-jwt` interno) para el resto y añade las cookies renovadas. */
    async envolver(req: Request, siguiente: (r: Request) => Promise<Response>): Promise<Response> {
      const url = new URL(req.url), ruta = url.pathname, m = req.method;
      if (ruta.startsWith("/api/sesion") && ruta !== "/api/sesion") return json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);   // el inicio de sesión propio no existe con FEL_AUTH=supabase
      if (ruta === "/api/sesion") return m === "GET" ? await estadoSesion(req) : json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);
      if (ruta.startsWith("/api/auth/")) {
        if (origenInvalido(req)) return json({ codigo: "no_autorizado", mensaje: "Petición no permitida." }, 403);
        if (m !== "POST" || !["/api/auth/login", "/api/auth/mfa", "/api/auth/logout"].includes(ruta)) return json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);
        return ruta === "/api/auth/login" ? await login(req) : ruta === "/api/auth/mfa" ? await mfa(req) : await logout(req);
      }
      if (req.headers.has("x-demo-usuario")) return json({ codigo: "entrada_invalida", mensaje: "Cabecera no admitida." }, 400);   // el selector de personas de la demostración no existe con Supabase Auth
      if (origenInvalido(req)) return json({ codigo: "no_autorizado", mensaje: "Petición no permitida." }, 403);
      const a = await autenticar(req); if (!a.ok) return a.respuesta;
      const persona = leerPersona(a.jwt); persona.catch(() => {});
      try {
        const p = await persona, n = nivelMfa(p);
        if (n === "requerida") return json({ codigo: "mfa_requerido", mensaje: "Escribe el código de 6 dígitos de tu aplicación de autenticación." }, 401, a.cookies);
        if (n === "no_configurada") return json({ codigo: "mfa_no_configurada", mensaje: "Tu cuenta debe tener la verificación en dos pasos configurada." }, 403, a.cookies);
        if (!p.plataforma && !p.empresa) return json({ codigo: "sin_acceso", mensaje: "Tu cuenta no tiene una empresa asignada (o pertenece a varias y debe elegir una)." }, 403, a.cookies);
      } catch (e) { if (esRechazoDeSesion(e)) return sinSesion(); reg("persona_error"); return json({ codigo: "no_disponible", mensaje: "El servicio no está disponible." }, 503); }
      // petición interna: SOLO lo que el servidor verificó (se descartan cookie, authorization y x-usuario-jwt del cliente)
      const h = new Headers(req.headers); h.delete("cookie"); h.delete("authorization"); h.set("x-usuario-jwt", `Bearer ${a.jwt}`);
      const interna = new Request(req, { headers: h });
      const r = await ambito.run({ jwt: a.jwt, claims: a.claims, persona }, () => siguiente(interna));
      if (!a.cookies.length) return r;
      const hr = new Headers(r.headers); for (const [k, v] of a.cookies) hr.append(k, v);
      return new Response(r.body, { status: r.status, statusText: r.statusText, headers: hr });
    },
    /** La persona de ESTA petición (ya verificada por la base). `clave`: «maestro» para la plataforma; en otro caso, su identificador. */
    async actor(): Promise<{ clave: string; id: string }> { const x = ambito.getStore(); if (!x) throw new Error("sin petición autenticada"); const p = await x.persona; return { clave: p.plataforma ? "maestro" : p.id, id: p.id }; },
    async persona(): Promise<PersonaAuth> { const x = ambito.getStore(); if (!x) throw new Error("sin petición autenticada"); return await x.persona; },
    /** El access token interno de la petición (solo existe después de `envolver`). */
    jwtDe: (req: Request): string | null => /^Bearer (\S+)$/.exec(req.headers.get("x-usuario-jwt") ?? "")?.[1] ?? null,
    /** Marca no vacía para el código heredado que espera «un token de sesión» (la base lo ignora: la identidad es el JWT). */
    tokenDe: (req: Request): string | null => req.headers.has("x-usuario-jwt") ? "auth" : null,
    verificarJwt: o.verificarJwt,
  };
}
export type AuthSupabase = ReturnType<typeof crearAuthSupabase>;
