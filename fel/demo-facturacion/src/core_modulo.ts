// NEXA FEL como MÓDULO REMOTO de NEXA CORE (código `fel`): entrada por PASE DE MÓDULO. APAGADO por defecto (FEL_CORE=1 lo enciende); con él apagado nada de esto se carga ni cambia el comportamiento existente.
// Contrato de CORE: core/docs/PASE-DE-MODULO.md (V209). Aquí: canje del pase (firmado con Ed25519 desde ESTE servidor), traducción de permisos por una lista CERRADA, vínculo persona CORE ↔ persona FEL (tabla propia),
// sesión de FEL ligada a la concesión (sin contraseña) y verificación periódica de la concesión. NO sustituye el inicio de sesión independiente de FEL: lo convive (las cuentas de CORE no tienen contraseña utilizable).
// Esquema: docs/multiempresa/propuesta/M-CORE_integracion_core.sql (PROPUESTA; sin ella `coreDeEntorno` se niega a arrancar).
import type { Rpc } from "../../proveedores/src/rpc.ts";
import { Sesiones, type Sesion } from "./sesiones.ts";
import { ClienteCore, type PuertoCore } from "./core_sdk.ts";
import { AlmacenPg } from "./almacen.ts";

/** TABLA DE MAPEO (lista cerrada): permiso de CORE para el módulo `fel` → permisos de FEL. Un permiso de CORE que no esté aquí NO concede nada; sin ningún permiso traducido no hay acceso.
 *  Nunca se conceden por CORE los de gobierno de FEL: usuarios.* , conciliacion.aprobar, fiscal.conciliar, agentes.administrar, auditoria.ver, consumo.ver, facturacion.ver (la base también los excluye). */
export const MAPEO_PERMISOS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "documentos.ver": ["empresa.ver", "clientes.ver", "conceptos.ver", "borradores.ver", "historial.ver", "fiscal.ver", "establecimientos.ver", "canales.ver", "artefactos.descargar"],
  "documentos.emitir": ["borradores.crear", "borradores.editar", "borradores.revisar", "borradores.archivar", "fiscal.certificar"],
  "documentos.anular": ["fiscal.anular"],
  "clientes.gestionar": ["clientes.ver", "clientes.escribir"],
  "conceptos.gestionar": ["conceptos.ver", "conceptos.escribir"],
  "configuracion.gestionar": ["empresa.editar", "establecimientos.ver", "establecimientos.gestionar", "canales.ver", "canales.configurar"],
});
/** Permisos de CORE → permisos de FEL (ordenados, sin repetir). Todo lo que no sea una cadena conocida se ignora (permiso desconocido = sin acceso por ese permiso). */
export function traducirPermisos(permisosCore: unknown): string[] {
  if (!Array.isArray(permisosCore)) return [];
  const fel = new Set<string>();
  for (const p of permisosCore) if (typeof p === "string" && Object.hasOwn(MAPEO_PERMISOS, p)) for (const x of MAPEO_PERMISOS[p]) fel.add(x);
  return [...fel].sort();
}

/** Motivos de rechazo de CORE que se devuelven tal cual (no revelan nada a quien no tiene el pase); cualquier otro se devuelve como «rechazado». */
const MOTIVOS = new Set(["pase_invalido", "pase_reutilizado", "pase_vencido", "verificador_incorrecto", "sesion_terminada", "sin_acceso", "permisos_cambiaron"]);
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Cuentas de FEL nacidas de CORE: prefijo reservado. Una sesión con este prefijo SIEMPRE necesita su concesión vigente (si no, no sirve). */
export const RE_USUARIO_CORE = /^core_/;
/** Rutas que cambian estado importante: se comprueba la concesión AHORA (no se espera al TTL), sin repetir si ya se comprobó hace menos de ANTIGUEDAD_SENSIBLE_MS. */
const RUTAS_SENSIBLES = /^\/api\/(documentos\/[^/]+\/(certificar|certificar-todo|anular|digifact\/(certificar|certificar-todo|conciliar|anular|conciliar-anulacion))|usuarios|empresa|admin\/|tipos-documento|configuracion|canales)/;
export const ANTIGUEDAD_SENSIBLE_MS = 5000;
export const TTL_POR_OMISION_S = 60;
/** Mínimo de vida del caché (anti-ráfaga dentro de UNA petición): con TTL 0 la revocación se ve en la siguiente petición, no se consulta varias veces por la misma. */
export const CACHE_MINIMO_MS = 250;

const json = (x: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (t: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))));
/** Identificador de la persona de FEL derivado de (empresa, persona) de CORE: el mismo siempre, así un reintento no crea otra persona. */
export async function idFelDe(coreEmpresa: string, coreUser: string): Promise<string> {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`fel-core|${coreEmpresa.toLowerCase()}|${coreUser.toLowerCase()}`))).slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x80; b[8] = (b[8] & 0x3f) | 0x80;
  const h = hex(b); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface OpcionesCoreModulo {
  cliente: PuertoCore; sesiones: Sesiones; rpc: Rpc;
  /** Alta de la persona en Auth de FEL (en local: fila en auth.users; hospedado: API de administración). Idempotente. */
  crearUsuario: (id: string, email: string) => Promise<void>;
  /** Cada cuántos ms se revalida la concesión con CORE (latencia MÁXIMA de revocación sin tráfico sensible). 0 = en cada petición. */
  ttlMs?: number;
  /** Primera persona con permiso de administración de una empresa aprovisionada y sin vínculos: se vincula sola. APAGADO por omisión. */
  autovincularPrimerAdmin?: boolean;
  ahora?: () => number; avisar?: (m: string) => void;
}
export interface CoreModulo {
  /** Rutas /api/core/* y comprobación inmediata de rutas sensibles. Devuelve null si la petición no es asunto de CORE. */
  alPeticion(req: Request, url: URL): Promise<Response | null>;
  /** ¿La sesión (ligada a CORE) sigue vigente? `forzar`: no se fía del caché corto. */
  vigente(s: Sesion, o?: { forzar?: boolean }): Promise<boolean>;
  readonly ttlMs: number;
}

export function crearCoreModulo(o: OpcionesCoreModulo): CoreModulo {
  const S = o.sesiones, ahora = o.ahora ?? (() => Date.now()), ttlMs = Math.max(0, Math.min(o.ttlMs ?? TTL_POR_OMISION_S * 1000, 300_000));
  const caché = new Map<string, { hasta: number; verificadoEn: number }>();   // id de sesión → vigente hasta (solo en memoria de este proceso)
  const enVuelo = new Map<string, Promise<boolean>>();                       // una sola verificación a la vez por sesión (sin consultas redundantes)
  const seguro = (req: Request) => S.forzarSeguro || new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const aviso = (m: string) => { try { o.avisar?.(m); } catch { /* sin efecto */ } };

  const cerrar = async (id: string, motivo: string) => {
    caché.delete(id);
    try { await o.rpc("fel_core_sesion_cerrar", { p_token_hash: await sha256(id), p_motivo: motivo }); } catch (e) { aviso(`core: no se pudo cerrar la sesión (${(e as Error).name})`); }
    try { await S.almacen.borrarSesion(id); } catch { /* ya no existe */ }
    S.olvidar();
  };

  async function verificar(s: Sesion, forzar: boolean): Promise<boolean> {
    const t = ahora(), c = caché.get(s.id);
    if (c && c.hasta > t && !(forzar && t - c.verificadoEn >= ANTIGUEDAD_SENSIBLE_MS)) return true;
    const previa = enVuelo.get(s.id); if (previa) return await previa;
    const p = (async () => {
      const th = await sha256(s.id);
      const fila = await o.rpc("fel_core_sesion_leer", { p_token_hash: th }) as { concesion: string; permisos: string[] } | null;
      if (!fila) { await cerrar(s.id, "sin_concesion"); return false; }   // cuenta de CORE sin su concesión registrada (p. ej. sesión huérfana): no sirve
      let r;
      try { r = await o.cliente.verificarConcesion(fila.concesion, true); } catch { aviso("core: la verificación de la concesión falló (red)"); return false; }
      if (r.status !== 200) { aviso(`core: la pasarela respondió ${r.status} al verificar la concesión`); return false; }   // sin respuesta fiable: se niega ahora, sin destruir la sesión (puede volver)
      if (r.json?.ok !== true) { await cerrar(s.id, typeof r.json?.motivo === "string" && MOTIVOS.has(r.json.motivo) ? r.json.motivo : "revocada"); return false; }
      const nuevos = traducirPermisos(r.json.permisos), previos = [...(fila.permisos ?? [])].sort();
      if (nuevos.length === 0 || nuevos.join("|") !== previos.join("|")) { await cerrar(s.id, "permisos_cambiaron"); return false; }   // los permisos cambiaron: hay que entrar de nuevo con un pase (nunca se amplían en silencio)
      try { await o.rpc("fel_core_sesion_tocar", { p_token_hash: th }); } catch { /* solo trazabilidad */ }
      caché.set(s.id, { hasta: ahora() + Math.max(ttlMs, CACHE_MINIMO_MS), verificadoEn: ahora() });
      return true;
    })();
    enVuelo.set(s.id, p);
    try { return await p; } finally { enVuelo.delete(s.id); }
  }
  const vigente = (s: Sesion, op: { forzar?: boolean } = {}) => verificar(s, op.forzar === true);

  async function pase(req: Request): Promise<Response> {
    if (req.method !== "POST") return json({ codigo: "metodo", mensaje: "Método no permitido" }, 405);
    if (req.headers.get("x-demo") !== "1") return json({ codigo: "no_autorizado", mensaje: "Falta la cabecera de la aplicación" }, 403);   // cabecera propia: obliga a la comprobación previa de CORS (una página ajena no puede iniciar una sesión ajena)
    if (!/^application\/json/i.test(req.headers.get("content-type") ?? "")) return json({ codigo: "entrada_invalida", mensaje: "Se esperaba JSON" }, 400);
    const crudo = await req.text(); if (crudo.length > 2048) return json({ codigo: "entrada_invalida", mensaje: "Solicitud demasiado grande" }, 413);
    let b: { pase?: unknown; verificador?: unknown }; try { b = JSON.parse(crudo); } catch { b = {}; }
    if (typeof b.pase !== "string" || b.pase.length < 16 || b.pase.length > 200 || typeof b.verificador !== "string" || b.verificador.length < 8 || b.verificador.length > 200) return json({ codigo: "entrada_invalida", mensaje: "Pase o verificador no válidos" }, 400);
    const rechazo = async (motivo: string, status: number, codigo: string, mensaje: string) => { try { await S.auditar("core_rechazado", "core", { motivo }); } catch { /* sin efecto */ } return json({ codigo, mensaje, motivo }, status); };
    let r; try { r = await o.cliente.canjearPase(b.pase, b.verificador); } catch { aviso("core: el canje falló (red)"); return json({ codigo: "core_no_disponible", mensaje: "NEXA CORE no está disponible. Inténtalo de nuevo." }, 502); }
    if (r.status !== 200) { aviso(`core: la pasarela respondió ${r.status} al canjear`); return json({ codigo: "core_no_disponible", mensaje: "NEXA CORE no está disponible. Inténtalo de nuevo." }, 502); }   // 401 aquí = firma/clave del módulo mal configurada: NO se confunde con un pase malo
    const c = r.json;
    if (c?.ok !== true) { const m = typeof c?.motivo === "string" && MOTIVOS.has(c.motivo) ? c.motivo : "rechazado"; return await rechazo(m, 401, "core_rechazado", "No se pudo abrir la sesión desde NEXA."); }
    // forma de la respuesta de CORE (si no cuadra, no se abre nada)
    const empresa = c.empresa?.id, usuario = c.usuario?.id;
    if (!RE_UUID.test(String(c.concesion)) || !RE_UUID.test(String(empresa)) || !RE_UUID.test(String(usuario)) || !Array.isArray(c.permisos)) return await rechazo("respuesta_invalida", 502, "core_no_disponible", "Respuesta inesperada de NEXA CORE.");
    const permisos = traducirPermisos(c.permisos);
    if (permisos.length === 0) return await rechazo("sin_permisos_de_fel", 403, "sin_acceso", "Tu usuario no tiene permisos para NEXA FEL en esta empresa.");
    let v = await o.rpc("fel_core_vinculo", { p_core_empresa: empresa, p_core_user: usuario }) as { empresa: boolean; estado?: string; hay_vinculos?: boolean; vinculo?: { usuario: string } | null };
    if (!v?.empresa) return await rechazo("empresa_no_aprovisionada", 403, "empresa_no_aprovisionada", "La empresa todavía no está activada en NEXA FEL.");
    if (v.estado !== "activa") return await rechazo("empresa_suspendida", 403, "empresa_suspendida", "La empresa está suspendida en NEXA FEL.");
    if (!v.vinculo) {
      if (!(o.autovincularPrimerAdmin && v.hay_vinculos === false && (c.permisos as unknown[]).includes("configuracion.gestionar"))) return await rechazo("sin_vinculo", 403, "sin_vinculo", "Tu persona de NEXA no está vinculada a NEXA FEL en esta empresa. Pide al administrador que la vincule.");
      try {
        const felId = await idFelDe(empresa, usuario);
        await o.crearUsuario(felId, `core-${felId.replaceAll("-", "").slice(0, 12)}@fel.invalid`);
        await o.rpc("fel_core_vincular", { p_core_empresa: empresa, p_core_user: usuario, p_fel_user: felId, p_nombre: typeof c.usuario?.nombre === "string" ? c.usuario.nombre : "", p_origen: "primer_admin", p_solo_primero: true });
      } catch { return await rechazo("sin_vinculo", 403, "sin_vinculo", "Tu persona de NEXA no está vinculada a NEXA FEL en esta empresa. Pide al administrador que la vincule."); }   // incluye perder la carrera del primer administrador
      v = await o.rpc("fel_core_vinculo", { p_core_empresa: empresa, p_core_user: usuario }) as typeof v;
      if (!v?.vinculo) return await rechazo("sin_vinculo", 403, "sin_vinculo", "No se pudo vincular tu persona.");
    }
    const id = hex(crypto.getRandomValues(new Uint8Array(32))), th = await sha256(id);
    try { await o.rpc("fel_core_sesion_abrir", { p_token_hash: th, p_core_empresa: empresa, p_core_user: usuario, p_concesion: c.concesion, p_permisos: permisos }); }
    catch { return await rechazo("no_se_pudo_abrir", 403, "sin_acceso", "No se pudo abrir la sesión de NEXA FEL."); }
    const t = Date.now(), s: Sesion = { id, usuario: v.vinculo.usuario, creada: t, ultima: t, recordar: false };
    try { await S.almacen.crearSesion(s); } catch { await o.rpc("fel_core_sesion_cerrar", { p_token_hash: th, p_motivo: "no_se_pudo_crear" }).catch(() => {}); return json({ codigo: "interno", mensaje: "No se pudo abrir la sesión" }, 500); }
    caché.set(id, { hasta: ahora() + Math.max(ttlMs, CACHE_MINIMO_MS), verificadoEn: ahora() });
    const persona = await S.persona(s.usuario);
    return json({ autenticado: true, usuario: s.usuario, nombre: persona?.nombre, origen: "core" }, 200, { "set-cookie": Sesiones.cookie(s, seguro(req)) });
  }

  return {
    ttlMs, vigente,
    async alPeticion(req, url) {
      if (url.pathname === "/api/core/pase" || url.pathname.startsWith("/api/core/")) return url.pathname === "/api/core/pase" ? await pase(req) : json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);
      if (req.method === "GET" || req.method === "HEAD" || !RUTAS_SENSIBLES.test(url.pathname)) return null;
      // ruta sensible con sesión de CORE: la concesión se comprueba ahora (la ruta decide lo demás; aquí solo se corta si ya no vale)
      const id = Sesiones.idDeCookie(req); if (!id) return null;
      const s = await S.validar(id); if (!s || !RE_USUARIO_CORE.test(s.usuario)) return null;   // `validar` ya aplica el caché corto; sin sesión o sin cuenta de CORE no es asunto nuestro
      if (!(await verificar(s, true))) return json({ codigo: "no_sesion", mensaje: "Inicia sesión para continuar" }, 401, { "set-cookie": Sesiones.cookie(null, seguro(req)) });
      return null;
    },
  };
}

/** Hace que una sesión de FEL de una cuenta de CORE deje de servir cuando su concesión no vale (y que SALIR cierre también su registro). Las demás cuentas no cambian ni gastan una consulta. */
export function protegerSesiones(S: Sesiones, core: CoreModulo, rpc: Rpc): void {
  const validarOriginal = S.validar.bind(S), salirOriginal = S.salir.bind(S);
  S.validar = async (id) => {
    const s = await validarOriginal(id); if (!s) return null;
    if (!RE_USUARIO_CORE.test(s.usuario)) return s;
    return (await core.vigente(s)) ? s : null;
  };
  S.salir = async (id) => {
    if (id) { try { await rpc("fel_core_sesion_cerrar", { p_token_hash: await sha256(id), p_motivo: "salida" }); } catch { /* sin efecto */ } }
    await salirOriginal(id);
  };
}

/** Configuración desde el entorno. Devuelve null si FEL_CORE no es «1» (todo apagado). Nombres (valores NUNCA se imprimen): FEL_CORE, FEL_CORE_URL, FEL_CORE_KID, FEL_CORE_CLAVE_PRIVADA, FEL_CORE_MODULO, FEL_CORE_TTL_S, FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN. */
export interface ConfigCore { modulo: string; kid: string; clavePrivada: string; url: string; ttlMs: number; autovincular: boolean }
export function configCoreDeEntorno(env: (k: string) => string | undefined): ConfigCore | null {
  if (env("FEL_CORE") !== "1") return null;
  const url = env("FEL_CORE_URL"), kid = env("FEL_CORE_KID"), clavePrivada = env("FEL_CORE_CLAVE_PRIVADA"), modulo = env("FEL_CORE_MODULO") ?? "fel";
  if (!url || !kid || !clavePrivada) throw new Error("FEL_CORE=1 exige FEL_CORE_URL, FEL_CORE_KID y FEL_CORE_CLAVE_PRIVADA");
  if (!/^[a-z][a-z0-9_]{1,19}$/.test(modulo)) throw new Error("FEL_CORE_MODULO no válido");
  const u = new URL(url); if (u.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error("FEL_CORE_URL debe ser https (o local)");
  const ttlS = Number(env("FEL_CORE_TTL_S") ?? TTL_POR_OMISION_S); if (!Number.isFinite(ttlS) || ttlS < 0 || ttlS > 300) throw new Error("FEL_CORE_TTL_S debe estar entre 0 y 300");
  return { modulo, kid, clavePrivada, url, ttlMs: ttlS * 1000, autovincular: env("FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN") === "1" };
}
/** ¿Está aplicada la propuesta M-CORE en esta base? */
export async function coreListoEnBd(bd: { filas: <T = Record<string, unknown>>(sql: string, p?: unknown[]) => Promise<T[]> }): Promise<boolean> {
  const [x] = await bd.filas<{ ok: boolean }>("select to_regclass('public.core_vinculos') is not null and to_regprocedure('public.fel_core_sesion_abrir(text,uuid,uuid,uuid,text[])') is not null as ok");
  return x?.ok === true;
}
/** Arma el módulo y protege las sesiones. null con FEL_CORE apagado. Lanza si falta la configuración o la propuesta M-CORE. */
export async function coreDeEntorno(env: (k: string) => string | undefined, bd: Parameters<typeof coreListoEnBd>[0] & { rpc: Rpc; crearUsuario: (id: string, email: string) => Promise<void> }, sesiones: Sesiones | undefined, avisar?: (m: string) => void): Promise<(CoreModulo & { config: ConfigCore; cliente: ClienteCore }) | null> {
  const cfg = configCoreDeEntorno(env); if (!cfg) return null;
  if (!sesiones) throw new Error("FEL_CORE=1 exige el inicio de sesión de FEL (sin él no hay dónde abrir la sesión)");
  if (!(sesiones.almacen instanceof AlmacenPg)) throw new Error("FEL_CORE=1 exige el almacén de sesiones en la base de datos (AlmacenPg): las cuentas de CORE viven en ella");
  if (!(await coreListoEnBd(bd))) throw new Error("FEL_CORE=1 pero la base no tiene la propuesta M-CORE (docs/multiempresa/propuesta/M-CORE_integracion_core.sql)");
  const cliente = new ClienteCore({ modulo: cfg.modulo, kid: cfg.kid, clavePrivada: cfg.clavePrivada, url: cfg.url });
  const core = crearCoreModulo({ cliente, sesiones, rpc: bd.rpc, crearUsuario: bd.crearUsuario, ttlMs: cfg.ttlMs, autovincularPrimerAdmin: cfg.autovincular, avisar });
  protegerSesiones(sesiones, core, bd.rpc);
  return Object.assign(core, { config: cfg, cliente });
}
