// Entorno de PRUEBAS de W6 (nunca producción): base PGlite con M-D…M-V + M-W0, GoTrue SIMULADO (ES256 + JWKS), emulador de PostgREST que verifica con ese JWKS, el BFF (src/auth_supabase.ts) y `crearApi` con FEL_AUTH.
// Lo usan tests/auth_supabase_test.ts (Deno) y tests/servidor_auth_supabase.ts (el servidor local del e2e de navegador). Todas las contraseñas y semillas son ficticias y solo existen aquí.
import { fileURLToPath } from "node:url";
import { crearBd } from "../src/bd_memoria.ts";
import { prepararBase } from "../src/aprovisionar.ts";
import { activarEstablecimientosLocal } from "../src/demo_establecimientos.ts";
import { PERSONAS } from "../src/mundo_practico.ts";
import { crearApi } from "../src/api.ts";
import { crearVerificadorJwt } from "../src/verificador_jwt.ts";
import { emularPostgrest } from "../src/emulador_postgrest.ts";
import { crearAuthSupabase, type OpcionesAuthSupabase } from "../src/auth_supabase.ts";
import { codigo as codigoTotp } from "../src/totp.ts";
import { crearGoTrueSimulado, type UsuarioSim } from "./gotrue_simulado.ts";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));
export const APIKEY = "llave-publica-de-prueba-w6", URL_BASE = "http://127.0.0.1:54321", URL_AUTH_BASE = "http://127.0.0.1:54399";
export const SEMILLAS: Record<string, string> = { ana: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", maestro: "KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU" };
export const claveDe = (k: string) => `Clave-${k}-de-prueba-W6`;
export const correoDe = async (bd: { filas: <T>(s: string, p?: unknown[]) => Promise<T[]> }, k: string) => (await bd.filas<{ email: string }>("select email from auth.users where id = $1", [PERSONAS[k].id]))[0].email;
export const totpAhora = (k: string, ms = Date.now()) => codigoTotp(SEMILLAS[k], ms);

export interface OpcionesEntorno { ahora?: () => number; vidaAccesoS?: number; reusoMs?: number; seguro?: boolean; auth?: Partial<OpcionesAuthSupabase>; sinApi?: boolean }
export async function entornoAuth(op: OpcionesEntorno = {}) {
  const ahora = op.ahora ?? (() => Date.now());
  const bd = await crearBd(); const mundo = await prepararBase(bd, { sembrar: true }); await activarEstablecimientosLocal(bd);
  const db = bd.db!; await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/M-W0_persona_auth.sql`));
  const usuarios: UsuarioSim[] = [], correos: Record<string, string> = {};
  for (const [k, p] of Object.entries(PERSONAS)) {
    const correo = await correoDe(bd, k); correos[k] = correo;
    const u: UsuarioSim = { id: p.id, correo, clave: claveDe(k), ...(SEMILLAS[k] ? { semillaTotp: SEMILLAS[k], factorId: crypto.randomUUID() } : {}) }; usuarios.push(u);
    await bd.ejecutar("update public.perfiles set nombre = $2 where user_id = $1", [p.id, p.nombre]);
    if (u.semillaTotp) await bd.ejecutar("insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [u.factorId, p.id]);
  }
  const gotrue = await crearGoTrueSimulado({ db, usuarios, apikey: APIKEY, url: URL_AUTH_BASE, ahora, vidaAccesoS: op.vidaAccesoS, reusoMs: op.reusoMs });
  const verificarJwt = crearVerificadorJwt({ jwks: async () => gotrue.jwks(), audiencia: "authenticated", emisor: gotrue.emisor, ahora });
  const emu = emularPostgrest(db, { secreto: "no-se-usa", apikey: APIKEY, verificarJwt });
  const fallas = new Set<string>();   // fragmentos de URL que «no responden» (simula caídas parciales de Auth)
  const contadores = { datos: 0, auth: 0 };   // peticiones SALIDAS hacia la Data API y hacia Auth (cuenta también las que luego se rechazan: sirve para probar que algo NO salió)
  const red = ((i: RequestInfo | URL, init?: RequestInit) => { const u = String(i instanceof Request ? i.url : i); for (const f of fallas) if (u.includes(f)) throw new TypeError("red caída (simulada)"); if (u.startsWith(URL_AUTH_BASE)) { contadores.auth++; return gotrue.fetch(i, init); } contadores.datos++; return emu.fetch(i, init); }) as typeof fetch;
  const auth = crearAuthSupabase({ urlAuth: `${URL_AUTH_BASE}/auth/v1`, urlDatos: URL_BASE, apikey: APIKEY, verificarJwt, fetch: red, ahora, seguro: op.seguro, ...op.auth });
  const api = op.sinApi ? null : crearApi(bd, mundo, { datosApi: { url: URL_BASE, apikey: APIKEY, fetch: red }, verificarJwt, jwtDe: auth.jwtDe, identidadSesion: true, auth, practico: true });
  return { bd, mundo, db, gotrue, emu, auth, api, verificarJwt, usuarios, correos, ahora, red, fallas, contadores };
}
export type EntornoAuth = Awaited<ReturnType<typeof entornoAuth>>;
