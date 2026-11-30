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
import { crearExtensionCuentas, type OpcionesCuentasSim } from "./gotrue_cuentas.ts";
import { crearRegistroAcceso } from "../src/registro_acceso.ts";
import { crearRpcDataApi } from "../src/puerto_datos.ts";
import { crearAdminGoTrue, crearClienteInvitaciones, crearManejadorInvitaciones } from "../src/auth_invitaciones.ts";
import { LimiteTasa } from "../src/limite.ts";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));
export const APIKEY = "llave-publica-de-prueba-w6", URL_BASE = "http://127.0.0.1:54321", URL_AUTH_BASE = "http://127.0.0.1:54399", URL_SISTEMA = "http://127.0.0.1:54398", APP_URL = "http://127.0.0.1:8787";
export const CLAVE_ADMIN = "llave-de-administracion-de-prueba-w6-0123456789";   // FICTICIA: solo existe en estas pruebas
export const SEMILLAS: Record<string, string> = { ana: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", maestro: "KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU" };
export const claveDe = (k: string) => `Clave-${k}-de-prueba-W6`;
export const correoDe = async (bd: { filas: <T>(s: string, p?: unknown[]) => Promise<T[]> }, k: string) => (await bd.filas<{ email: string }>("select email from auth.users where id = $1", [PERSONAS[k].id]))[0].email;
export const totpAhora = (k: string, ms = Date.now()) => codigoTotp(SEMILLAS[k], ms);

export interface OpcionesEntorno { ahora?: () => number; vidaAccesoS?: number; reusoMs?: number; seguro?: boolean; auth?: Partial<OpcionesAuthSupabase>; sinApi?: boolean;
  /** gestión de cuenta: exige MFA a los roles administrativos (política de la base, M-Y2). Apagado por omisión para no cambiar las pruebas de W6; las de cuentas lo encienden. */ mfaRol?: boolean;
  /** dirección pública de los enlaces de los correos (por omisión, APP_URL) */ appUrl?: string;
  /** política de autenticación por rol (M-Z2 nivel/reforzada, M-Z3 dispositivos, M-Z4 límites del correo): se aplican sobre la base; `reforzada` enciende la regla `auth_reforzada_correo`, `emisorAal1` el parámetro de la excepción del emisor (M-Z2; sin el permiso de certificar, que concede el script de activación) */ politica?: { reforzada?: boolean; emisorAal1?: boolean; sinLimites?: boolean };
  /** sin invitaciones (nexa-sys no configurado) */ sinInvitaciones?: boolean; cuentasSim?: Partial<OpcionesCuentasSim>; limiteInvitar?: { permitir(c: string): { ok: boolean; reintentarEnS: number } } }
export async function entornoAuth(op: OpcionesEntorno = {}) {
  const ahora = op.ahora ?? (() => Date.now());
  const bd = await crearBd(); const mundo = await prepararBase(bd, { sembrar: true }); await activarEstablecimientosLocal(bd);
  const db = bd.db!; for (const f of ["M-W0_persona_auth", "M-Y_auditar_jwt", "M-Y2_cuentas_auth"]) await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/${f}.sql`));   // W6 + registro de accesos y auditoría con JWT (M-Y) + cuentas (M-Y2)
  if (op.politica) {
    for (const f of ["M-Z2_nivel_autenticacion", "M-Z3_dispositivos", ...(op.politica.sinLimites ? [] : ["M-Z4_limites_correo_autenticacion"])]) await db.exec(await Deno.readTextFile(`${RAIZ}docs/multiempresa/propuesta/${f}.sql`));
    if (op.politica.reforzada) await db.exec("update public.plataforma_parametros set valor = 1 where clave = 'auth_reforzada_correo'");
    if (op.politica.emisorAal1) await db.exec("update public.plataforma_parametros set valor = 1 where clave = 'auth_emisor_certifica_aal1'");
    await db.exec("update public.plataforma_parametros set valor = 0 where clave = 'auth_correos_espera_base_s'");   // las pruebas fijan su propia espera; por omisión sin espera para no depender del reloj
  }
  const usuarios: UsuarioSim[] = [], correos: Record<string, string> = {};
  for (const [k, p] of Object.entries(PERSONAS)) {
    const correo = await correoDe(bd, k); correos[k] = correo;
    const u: UsuarioSim = { id: p.id, correo, clave: claveDe(k), ...(SEMILLAS[k] ? { semillaTotp: SEMILLAS[k], factorId: crypto.randomUUID() } : {}) }; usuarios.push(u);
    await bd.ejecutar("update public.perfiles set nombre = $2 where user_id = $1", [p.id, p.nombre]);
    if (u.semillaTotp) await bd.ejecutar("insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [u.factorId, p.id]);
  }
  const cuentasSim = crearExtensionCuentas({ claveAdmin: CLAVE_ADMIN, ...op.cuentasSim });
  const gotrue = await crearGoTrueSimulado({ db, usuarios, apikey: APIKEY, url: URL_AUTH_BASE, ahora, vidaAccesoS: op.vidaAccesoS, reusoMs: op.reusoMs, extender: cuentasSim.extender });
  const verificarJwt = crearVerificadorJwt({ jwks: async () => gotrue.jwks(), audiencia: "authenticated", emisor: gotrue.emisor, ahora });
  const emu = emularPostgrest(db, { secreto: "no-se-usa", apikey: APIKEY, verificarJwt });
  const salidasAcceso: string[] = [];
  const fallas = new Set<string>();   // fragmentos de URL que «no responden» (simula caídas parciales de Auth)
  const contadores = { datos: 0, auth: 0, sistema: 0 };   // peticiones SALIDAS hacia la Data API y hacia Auth (cuenta también las que luego se rechazan: sirve para probar que algo NO salió)
  const red = ((i: RequestInfo | URL, init?: RequestInit) => { const u = String(i instanceof Request ? i.url : i); for (const f of fallas) if (u.includes(f)) throw new TypeError("red caída (simulada)"); if (u.startsWith(URL_AUTH_BASE)) { contadores.auth++; return gotrue.fetch(i, init); } contadores.datos++; return emu.fetch(i, init); }) as typeof fetch;
  const dataApiDe = (jwt: string) => crearRpcDataApi({ url: URL_BASE, apikey: APIKEY, fetch: red }, () => jwt);
  // nexa-sys SIMULADO (lado de la llave de administración): el cliente de la función de usuarios le reenvía el JWT; aquí el «servidor» es el propio manejador, en proceso
  const manejadorInvitaciones = crearManejadorInvitaciones({ verificarJwt, dataApi: dataApiDe, admin: crearAdminGoTrue({ url: `${URL_AUTH_BASE}/auth/v1`, claveServicio: CLAVE_ADMIN, fetch: red }), appUrl: op.appUrl ?? APP_URL, limite: op.limiteInvitar });
  const redSistema = ((i: RequestInfo | URL, init?: RequestInit) => { const r = new Request(i, init); contadores.sistema++; return manejadorInvitaciones(r); }) as typeof fetch;
  const invitar = op.sinInvitaciones ? undefined : crearClienteInvitaciones({ url: URL_SISTEMA, fetch: redSistema });
  const registroAcceso = crearRegistroAcceso({ dataApi: dataApiDe, bd });
  const eventosAcceso: { evento: string; conJwt: boolean }[] = [];   // lo que el BFF intentó registrar (para comprobar que no hay secretos ni correos)
  const auth = crearAuthSupabase({ urlAuth: `${URL_AUTH_BASE}/auth/v1`, urlDatos: URL_BASE, apikey: APIKEY, verificarJwt, fetch: red, ahora, seguro: op.seguro, appUrl: op.appUrl ?? APP_URL, invitar, exigirMfaRol: op.mfaRol === true, salHuella: "sal-de-prueba",
    auditar: async (e) => { eventosAcceso.push({ evento: e.evento, conJwt: !!e.jwt }); salidasAcceso.push(JSON.stringify(e.datos ?? {})); await registroAcceso(e); }, ...op.auth });
  const api = op.sinApi ? null : crearApi(bd, mundo, { datosApi: { url: URL_BASE, apikey: APIKEY, fetch: red }, verificarJwt, jwtDe: auth.jwtDe, identidadSesion: true, auth, practico: true });
  return { bd, mundo, db, gotrue, emu, auth, api, verificarJwt, usuarios, correos, ahora, red, fallas, contadores, cuentasSim, correosSim: cuentasSim.correos, eventosAcceso, salidasAcceso, manejadorInvitaciones, dataApiDe };
}
export type EntornoAuth = Awaited<ReturnType<typeof entornoAuth>>;
