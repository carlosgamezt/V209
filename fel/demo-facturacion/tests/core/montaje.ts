// Montaje común de las pruebas de la integración con NEXA CORE (v2: sesión REAL de Supabase Auth): FEL real (API + BFF de Supabase Auth + Data API emulada + PGlite con las MISMAS propuestas M-D…M-W0, M-Y, M-Y2 y M-CORE)
// frente a un CORE SIMULADO con la pasarela REAL (vendorizada) en proceso, y un GoTrue SIMULADO (el de tests/gotrue_simulado.ts) al que se le enseña el inicio de sesión por contraseña de las cuentas de CORE leyendo el hash que
// guarda la base (`auth.users.encrypted_password`, verificado con crypt como lo haría GoTrue). Todo local y simulado: sin red, sin CORE real, sin Supabase real.
import { fileURLToPath } from "node:url";
import { entornoAuth, APIKEY, URL_AUTH_BASE, URL_BASE, type EntornoAuth } from "../entorno_auth.ts";
import { crearApi } from "../../src/api.ts";
import { crearClienteGoTrue } from "../../src/auth_supabase.ts";
import { ClienteCore } from "../../src/core_sdk.ts";
import { crearCoreAuth, type CoreAuth, type OpcionesCoreAuth } from "../../src/core_modulo.ts";
import type { BdDemo } from "../../src/bd.ts";
import { CoreSimulado } from "./core_simulado.ts";

const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
export const PROPUESTA = `${RAIZ}docs/multiempresa/propuesta/M-CORE_integracion_core.sql`;
export const REVERSION = `${RAIZ}docs/multiempresa/propuesta/M-CORE_reversion.sql`;
export const ORIGEN = "http://127.0.0.1:8787";
export const todos = ["documentos.ver", "documentos.emitir", "documentos.anular", "clientes.gestionar", "conceptos.gestionar", "configuracion.gestionar"];

export interface RespuestaHttp { status: number; json: any; cookie: string | null; cookies: string[]; borra: boolean } // deno-lint-ignore no-explicit-any
export interface Montaje {
  e: EntornoAuth; bd: BdDemo; core: CoreSimulado; cliente: ClienteCore; privada: string; kid: string; mod: CoreAuth; api: (req: Request) => Promise<Response>; avisos: string[];
  /** Inicios de sesión por contraseña de cuentas de CORE que llegaron al GoTrue simulado. */ pwLogins: { n: number };
  /** Inicio de sesión por contraseña DIRECTO (como lo haría quien capturara una contraseña): devuelve la respuesta de GoTrue. */ fetchAuth: (correo: string, clave: string) => Promise<Response>;
  cerrar: () => Promise<void>;
  /** Llama a la API de FEL con (o sin) cookies (cadena `fel_at=…; fel_rt=…`). Si la respuesta trae cookies nuevas, `cookie` las compone. */
  http: (m: string, ruta: string, cuerpo?: unknown, cookie?: string, cab?: Record<string, string>) => Promise<RespuestaHttp>;
}
export async function montar(o: { propuesta?: boolean; conCore?: boolean; ttlMs?: number; leaseS?: number; techoS?: number; seguro?: boolean; mfaRol?: boolean; cliente?: Partial<ConstructorParameters<typeof ClienteCore>[0]>; core?: Partial<OpcionesCoreAuth> } = {}): Promise<Montaje> {
  const core = new CoreSimulado();
  const e = await entornoAuth({ ahora: () => core.ahora, sinApi: true, mfaRol: o.mfaRol });
  if (o.propuesta !== false) await e.db.exec(await Deno.readTextFile(PROPUESTA));
  const kid = "kid-fel-1", privada = await core.registrarModulo("fel", kid), avisos: string[] = [], pwLogins = { n: 0 };
  const cliente = new ClienteCore({ modulo: "fel", kid, clavePrivada: privada, url: core.url, fetch: core.fetch, ahora: () => core.ahora, ...o.cliente });
  // inicio de sesión por contraseña de las cuentas de CORE: el simulador no las conoce de antemano; se comprueba el hash que dejó la base (crypt), como haría GoTrue con auth.users.encrypted_password
  const gi = e.gotrue.internos;
  const red = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(entrada, init), u = new URL(req.url);
    for (const f of e.fallas) if (req.url.includes(f)) throw new TypeError("red caída (simulada)");   // misma inyección de fallos que usa el resto de las pruebas
    if (u.origin + u.pathname === `${URL_AUTH_BASE}/auth/v1/token` && u.searchParams.get("grant_type") === "password" && req.method === "POST") {
      const b = JSON.parse(await req.clone().text() || "{}") as { email?: string; password?: string }, correo = String(b.email ?? "").toLowerCase();
      if (/@fel\.invalid$/.test(correo)) {
        if (req.headers.get("apikey") !== APIKEY) return gi.json(401, { message: "No API key found in request" });
        pwLogins.n++;
        const [x] = await e.bd.filas<{ id: string; ok: boolean }>("select id, coalesce(encrypted_password, '') <> '' and extensions.crypt($2, encrypted_password) = encrypted_password and email_confirmed_at is not null as ok from auth.users where lower(email) = $1", [correo, String(b.password ?? "")]);
        if (!x?.ok) return gi.error(400, "invalid_credentials");
        gi.porId.set(x.id, { id: x.id, correo }); const { sid, rt } = await gi.nuevaSesion(x.id); return gi.emitir(sid, rt);
      }
    }
    return e.red(entrada, init);
  }) as typeof fetch;
  const goTrue = crearClienteGoTrue({ url: `${URL_AUTH_BASE}/auth/v1`, apikey: APIKEY, fetch: red });
  const mod = crearCoreAuth({ cliente, rpc: e.bd.rpc, goTrue, verificarJwt: e.verificarJwt, datosApi: { url: URL_BASE, apikey: APIKEY, fetch: e.red }, ttlMs: o.ttlMs ?? 60_000, leaseS: o.leaseS, techoS: o.techoS, ahora: () => core.ahora, avisar: (m) => avisos.push(m), seguro: o.seguro ?? false, ...o.core });
  const conCore = o.conCore !== false;
  const auth = conCore ? mod.envolver(e.auth) : e.auth;
  const api = crearApi(e.bd, e.mundo, { datosApi: { url: URL_BASE, apikey: APIKEY, fetch: e.red }, verificarJwt: e.verificarJwt, jwtDe: auth.jwtDe, identidadSesion: true, auth, practico: true, ...(conCore ? { core: mod } : {}) });
  const http: Montaje["http"] = async (m, ruta, cuerpo, cookie, cab = {}) => {
    const seguro = m === "GET" || m === "HEAD";
    const r = await api(new Request(ORIGEN + ruta, { method: m, headers: { host: "127.0.0.1:8787", ...(seguro ? {} : { "x-demo": "1", origin: ORIGEN, "content-type": "application/json" }), ...(cookie ? { cookie } : {}), ...cab }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }));
    const t = await r.text(); let json = null; try { json = JSON.parse(t); } catch { /* sin cuerpo */ }
    const cookies = r.headers.getSetCookie(), nuevas = new Map<string, string>(); let borra = false;
    for (const s of cookies) { const [par] = s.split(";"), i = par.indexOf("="), k = par.slice(0, i), v = par.slice(i + 1); if (/Max-Age=0/i.test(s) || v === "") borra = true; else nuevas.set(k, v); }
    return { status: r.status, json, cookies, borra, cookie: nuevas.size ? [...nuevas].map(([k, v]) => `${k}=${v}`).join("; ") : null };
  };
  const fetchAuth = (correo: string, clave: string) => red(`${URL_AUTH_BASE}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: APIKEY, "content-type": "application/json" }, body: JSON.stringify({ email: correo, password: clave }) });
  return { e, bd: e.bd, core, cliente, privada, kid, mod, api, avisos, pwLogins, fetchAuth, http, cerrar: async () => { await e.bd.cerrar(); } };
}

/** Datos de una empresa de CORE con el módulo FEL activo y personas con permisos. */
export function empresaCore(m: Montaje, n: number, o: { nit?: string } = {}) {
  const id = `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  m.core.empresa({ id, nombre_comercial: `Empresa CORE ${n}`, razon_social: `Empresa CORE ${n}, S.A.`, nit: o.nit ?? `55500${n}0-${n}` }); m.core.activarModulo(id, "fel");
  return id;
}
export function personaCore(m: Montaje, empresa: string, n: number, permisos: string[], nombre = `Persona Core ${n}`) {
  const id = `b0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  m.core.persona(id, nombre); m.core.miembro(empresa, id, "fel", permisos);
  return { id, sesionCore: m.core.iniciarSesionCore(id) };
}
/** Recorrido del navegador: pide el pase a CORE (con su sesión) y lo presenta a FEL. */
export async function entrarPorPase(m: Montaje, empresa: string, p: { id: string; sesionCore: string }, over: { verificador?: string; pase?: string } = {}) {
  const x = await m.core.emitirPase(p.id, empresa, "fel", p.sesionCore);
  return await m.http("POST", "/api/core/pase", { pase: over.pase ?? x.pase, verificador: over.verificador ?? x.verificador });
}
/** Cuenta de FEL (usuario de Auth) de una persona de CORE en una empresa. */
export async function felUserDe(m: Montaje, coreEmpresa: string, coreUser: string) { return (await m.bd.filas<{ fel_user_id: string }>("select fel_user_id from public.core_vinculos where core_empresa_id = $1 and core_user_id = $2", [coreEmpresa, coreUser]))[0]?.fel_user_id; }

/** Persona NATIVA de FEL (con contraseña y TOTP, como el resto de cuentas de FEL) propietaria de una empresa de CORE: entra por el inicio de sesión de siempre y llega a aal2. Devuelve sus credenciales FICTICIAS. */
export async function crearNativa(m: Montaje, empresa: string, nombre = "Nativa Propietaria") {
  const id = crypto.randomUUID(), correo = `nativa-${id.slice(0, 8)}@demo.example`, clave = "Clave-nativa-de-prueba-1234", semilla = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", factor = crypto.randomUUID();
  await m.bd.crearUsuario(id, correo); await m.bd.ejecutar("insert into public.perfiles (user_id, nombre) values ($1, $2)", [id, nombre]);
  await m.bd.ejecutar("insert into public.miembros (empresa_id, user_id, rol) values ($1, $2, 'propietario')", [empresa, id]);
  await m.bd.ejecutar("insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [factor, id]);
  const u = { id, correo, clave, semillaTotp: semilla, factorId: factor }; m.e.gotrue.internos.porCorreo.set(correo.toLowerCase(), u); m.e.gotrue.internos.porId.set(id, u);
  return { id, correo, clave, semilla };
}
