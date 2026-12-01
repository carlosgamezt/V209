// NEXA FEL como MÓDULO REMOTO de NEXA CORE (código `fel`): entrada por PASE DE MÓDULO con Supabase Auth (FEL_AUTH=supabase). APAGADO por defecto (FEL_CORE=1 lo enciende); con él apagado nada de esto se carga ni cambia lo existente.
// Contrato de CORE: core/docs/PASE-DE-MODULO.md (V209). Diseño y alternativas descartadas: docs/multiempresa/INTEGRACION-CORE.md §0.
//
// En una frase: la persona que entra por pase de CORE obtiene una sesión REAL de Supabase Auth (cookies fel_at/fel_rt, igual que quien entra con contraseña) abierta SIN contraseña permanente, y la BASE la trata como a cualquier otra
// (auth.uid(), sesión viva, empresa por membresía, permisos, RLS, MFA). Lo único añadido es un ARRENDAMIENTO de la concesión que impone la base (fel__sesion_viva) y que renuevan, tras verificar con CORE, este servidor (≤ techo) y el trabajador.
//   1. POST /api/core/pase {pase, verificador}  →  canje firmado (Ed25519) ante CORE  →  concesión + empresa + persona + PERMISOS REALES.
//   2. `fel_core_vinculo`: ¿la persona está vinculada? (si no, queda una SOLICITUD que un administrador de FEL decide; este servidor NO vincula ni crea usuarios de Auth).
//   3. `fel_core_credencial_abrir`: la base valida y genera una contraseña EFÍMERA (≤ 20 s) de la cuenta sintética de CORE; este servidor inicia sesión en Auth con la llave PÚBLICA (como en el login) y llama a `fel_core_credencial_confirmar`
//      (la base comprueba que la sesión de Auth es de ESA cuenta, la liga a la concesión y borra la contraseña). Cualquier fallo anula el intento.
//   4. Cada petición autenticada: si su sesión de Auth es de CORE, la concesión se verifica con CORE (caché de TTL; rutas sensibles ≤ 5 s) y se renueva el arrendamiento; CORE dice «no» → se revoca (se borra la sesión de Auth).
// NO sustituye el inicio de sesión independiente de FEL: convive. Las cuentas de CORE no tienen contraseña utilizable; un servidor sin este módulo deja caer las sesiones de CORE al vencer su arrendamiento.
import { ErrorBd, type Rpc } from "../../proveedores/src/rpc.ts";
import { ClienteCore, type PuertoCore } from "./core_sdk.ts";
import { COOKIE_ACCESO, COOKIE_REFRESCO, type ResultadoGoTrue, type Tokens } from "./auth_supabase.ts";
import { crearRpcDataApi } from "./puerto_datos.ts";
import { LimiteTasa } from "./limite.ts";

/** TABLA DE MAPEO (lista cerrada): permiso de CORE para el módulo `fel` → permisos de FEL. Un permiso de CORE que no esté aquí NO concede nada; sin ningún permiso traducido no hay acceso.
 *  Nunca se conceden por CORE los de gobierno de FEL: usuarios.* , conciliacion.aprobar, fiscal.conciliar, agentes.administrar, auditoria.ver, consumo.ver, facturacion.ver. La BASE vuelve a limitar a su propia LISTA PERMITIDA
 *  (`fel__core_permisos_permitidos`, M-CORE): una prueba comprueba que ambas son idénticas. */
export const MAPEO_PERMISOS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "documentos.ver": ["empresa.ver", "clientes.ver", "conceptos.ver", "borradores.ver", "historial.ver", "fiscal.ver", "establecimientos.ver", "canales.ver", "artefactos.descargar"],
  "documentos.emitir": ["borradores.crear", "borradores.editar", "borradores.revisar", "borradores.archivar", "fiscal.certificar"],
  "documentos.anular": ["fiscal.anular"],
  "clientes.gestionar": ["clientes.ver", "clientes.escribir"],
  "conceptos.gestionar": ["conceptos.ver", "conceptos.escribir"],
  "configuracion.gestionar": ["empresa.editar", "establecimientos.ver", "establecimientos.gestionar", "canales.ver", "canales.configurar", "core.vincular"],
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
export const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Rutas que cambian estado importante: la concesión se comprueba AHORA (no se espera al TTL), sin repetir si ya se comprobó hace menos de ANTIGUEDAD_SENSIBLE_MS. */
const RUTAS_SENSIBLES = /^\/api\/(documentos\/guardar-certificar$|documentos\/[^/]+\/(certificar|certificar-todo|anular|digifact\/(certificar|certificar-todo|conciliar|anular|conciliar-anulacion))|usuarios|empresa|admin\/|tipos-documento|configuracion|canales|core\/)/;
export const ANTIGUEDAD_SENSIBLE_MS = 5000;
export const TTL_POR_OMISION_S = 60;
export const TECHO_POR_OMISION_S = 300;
/** Mínimo de vida del caché (anti-ráfaga dentro de UNA petición): con TTL 0 la revocación se ve en la siguiente petición, no se consulta varias veces por la misma. */
export const CACHE_MINIMO_MS = 250;
/** Arrendamiento por omisión: 3 × TTL (mínimo 120 s, máximo 600 s, el tope de la base). Debe superar con holgura el TTL: el servidor lo renueva al verificar. */
export const leasePorOmision = (ttlS: number) => Math.min(600, Math.max(120, 3 * ttlS));

const json = (x: unknown, status = 200, extra: [string, string][] = []) => { const h = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); for (const [k, v] of extra) h.append(k, v); return new Response(JSON.stringify(x), { status, headers: h }); };
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
/** Identificador de la cuenta de FEL derivado de (empresa, persona) de CORE: el mismo siempre, así un reintento no crea otra cuenta. Una persona de CORE en dos empresas tiene dos cuentas de FEL (una por empresa). */
export async function idFelDe(coreEmpresa: string, coreUser: string): Promise<string> {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`fel-core|${coreEmpresa.toLowerCase()}|${coreUser.toLowerCase()}`))).slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x80; b[8] = (b[8] & 0x3f) | 0x80;
  const h = hex(b); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** Correo SINTÉTICO de la cuenta de FEL de una persona de CORE: la base exige exactamente esta forma (core-<12 primeros hex del id>@fel.invalid) y que no tenga contraseña permanente. */
export const correoDeCuentaCore = (felId: string) => `core-${felId.replaceAll("-", "").slice(0, 12)}@fel.invalid`;

type ClienteAuth = { clave(correo: string, clave: string): Promise<ResultadoGoTrue<Tokens>>; cerrar(acceso: string): Promise<ResultadoGoTrue<Record<string, unknown>>> };
export interface OpcionesCoreAuth {
  /** Pasarela de CORE (firma Ed25519 con la clave privada del módulo; solo vive en el servidor). */ cliente: PuertoCore;
  /** Funciones `fel_core_*` (rol nexa_app): NO vinculan personas ni crean usuarios de Auth. */ rpc: Rpc;
  /** Supabase Auth con la llave PÚBLICA (la misma del inicio de sesión por contraseña). */ goTrue: ClienteAuth;
  /** Verifica FIRMA, `exp` y `sub` del JWT (verificador_jwt.ts). */ verificarJwt: (jwt: string) => Promise<(Record<string, unknown> & { sub: string; exp: number }) | null>;
  /** Data API para la administración de vínculos (`api.core_*`, con el JWT de la persona). Sin ella esas rutas no existen. */ datosApi?: { url: string; apikey: string; fetch?: typeof fetch };
  ttlMs?: number; leaseS?: number; techoS?: number; seguro?: boolean; vidaRefrescoS?: number;
  hostDe?: (req: Request) => string; ipDe?: (req: Request) => string; limitePase?: { permitir(clave: string): { ok: boolean; reintentarEnS: number } | Promise<{ ok: boolean; reintentarEnS: number }> };
  ahora?: () => number; avisar?: (m: string) => void;
}
export interface CoreAuth {
  readonly ttlMs: number; readonly leaseS: number; readonly techoS: number;
  /** POST /api/core/pase (no requiere sesión previa). */ pase(req: Request): Promise<Response>;
  /** Guardia + rutas /api/core/vinculos* de una petición YA autenticada (JWT verificado por el BFF). Devuelve null si no es asunto de CORE. Se conecta a `extras.core` de crearApi. */ alPeticion(req: Request, url: URL): Promise<Response | null>;
  /** Envuelve el autenticador de FEL: atiende `/api/core/pase` antes de exigir sesión y deja el resto igual. */ envolver<A extends { envolver(req: Request, siguiente: (r: Request) => Promise<Response>): Promise<Response> }>(auth: A): A;
}

export function crearCoreAuth(o: OpcionesCoreAuth): CoreAuth {
  const ahora = o.ahora ?? (() => Date.now()), ttlMs = Math.max(0, Math.min(o.ttlMs ?? TTL_POR_OMISION_S * 1000, 300_000)), leaseS = o.leaseS ?? leasePorOmision(Math.ceil(ttlMs / 1000)), techoS = o.techoS ?? TECHO_POR_OMISION_S;
  const seguro = o.seguro !== false, vidaRt = o.vidaRefrescoS ?? 8 * 3600, hostDe = o.hostDe ?? ((r: Request) => (r.headers.get("host") ?? new URL(r.url).host).toLowerCase()), ipDe = o.ipDe ?? ((r: Request) => r.headers.get("cf-connecting-ip") ?? r.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "?");
  const limitePase = o.limitePase ?? new LimiteTasa(20, 60_000, ahora), aviso = (m: string) => { try { o.avisar?.(m); } catch { /* sin efecto */ } };
  // sesión de Auth → lo que hay que verificar de su concesión (solo memoria de este proceso; otra instancia lo pregunta a la base). `null` = no es una sesión de CORE (se recuerda un rato)
  type Fila = { concesion: string; hasta: number; verificadoEn: number };
  const sesiones = new Map<string, Fila>(), noCore = new Map<string, number>(), enVuelo = new Map<string, Promise<"ok" | "revocada" | "no_disponible">>();
  const atributos = `Path=/; HttpOnly; SameSite=Strict${seguro ? "; Secure" : ""}`;
  const poner = (t: Tokens): [string, string][] => [["set-cookie", `${COOKIE_ACCESO}=${t.acceso}; ${atributos}; Max-Age=${Math.max(1, Math.floor(t.expiraEnS))}`], ["set-cookie", `${COOKIE_REFRESCO}=${t.refresco}; ${atributos}; Max-Age=${vidaRt}`]];
  const borrar = (): [string, string][] => [["set-cookie", `${COOKIE_ACCESO}=; ${atributos}; Max-Age=0`], ["set-cookie", `${COOKIE_REFRESCO}=; ${atributos}; Max-Age=0`]];
  const podar = () => { const t = ahora(); if (sesiones.size > 5000) for (const [k, v] of sesiones) if (v.hasta < t - 3_600_000) sesiones.delete(k); if (noCore.size > 5000) for (const [k, h] of noCore) if (h < t) noCore.delete(k); };

  // ------------------------------------------------------------------ verificación de la concesión de una sesión de CORE (una consulta a la vez por sesión; sin repetirla si el caché sirve)
  async function verificar(sid: string, f: Fila, forzar: boolean): Promise<"ok" | "revocada" | "no_disponible"> {
    const t = ahora();
    if (f.hasta > t && !(forzar && t - f.verificadoEn >= ANTIGUEDAD_SENSIBLE_MS)) return "ok";
    const previa = enVuelo.get(sid); if (previa) return await previa;
    const p = (async (): Promise<"ok" | "revocada" | "no_disponible"> => {
      let r; try { r = await o.cliente.verificarConcesion(f.concesion, true); } catch { aviso("core: la verificación de la concesión falló (red)"); return "no_disponible"; }
      if (r.status !== 200) { aviso(`core: la pasarela respondió ${r.status} al verificar la concesión`); return "no_disponible"; }   // sin respuesta fiable: se niega AHORA sin destruir la sesión (puede volver); si dura más que el arrendamiento, la base la corta sola
      const revocar = async (motivo: string) => { sesiones.delete(sid); try { await o.rpc("fel_core_revocar", { p_auth_session: sid, p_motivo: motivo }); } catch { aviso("core: no se pudo revocar la sesión (el arrendamiento la cortará)"); } return "revocada" as const; };
      if (r.json?.ok !== true) return await revocar(typeof r.json?.motivo === "string" && MOTIVOS.has(r.json.motivo) ? r.json.motivo : "revocada");
      let res; try { res = await o.rpc("fel_core_lease_renovar", { p_auth_session: sid, p_permisos: traducirPermisos(r.json.permisos), p_lease_s: leaseS }) as { ok?: boolean } | null; } catch { aviso("core: no se pudo renovar el arrendamiento"); return "no_disponible"; }
      if (res?.ok !== true) { sesiones.delete(sid); return "revocada"; }   // la base la cerró (permisos distintos, techo sin confirmación del sistema, vínculo o empresa no vigentes)
      sesiones.set(sid, { concesion: f.concesion, hasta: ahora() + Math.max(ttlMs, CACHE_MINIMO_MS), verificadoEn: ahora() });
      return "ok";
    })();
    enVuelo.set(sid, p);
    try { return await p; } finally { enVuelo.delete(sid); }
  }
  async function fila(sid: string): Promise<Fila | null> {
    const f = sesiones.get(sid); if (f) return f;
    const t = ahora(), n = noCore.get(sid); if (n && n > t) return null;
    let d; try { d = await o.rpc("fel_core_sesion_de_auth", { p_auth_session: sid }) as { concesion?: string; verificada_en_ms?: number; ahora_ms?: number } | null; } catch { aviso("core: no se pudo consultar la sesión"); throw new ErrorBd("FEL_NO_AUTORIZADO: no se pudo comprobar la sesión"); }
    if (!d || typeof d.concesion !== "string") { podar(); noCore.set(sid, t + 600_000); return null; }
    const edad = Math.max(0, (d.ahora_ms ?? 0) - (d.verificada_en_ms ?? 0)), nueva = { concesion: d.concesion, hasta: t - 1, verificadoEn: t - edad };   // otra instancia la abrió: se verifica en esta primera petición
    podar(); sesiones.set(sid, nueva); return nueva;
  }
  const sidDe = async (req: Request): Promise<string | null> => {
    const jwt = /^Bearer (\S+)$/.exec(req.headers.get("x-usuario-jwt") ?? "")?.[1]; if (!jwt) return null;
    const c = await o.verificarJwt(jwt); return typeof c?.session_id === "string" && RE_UUID.test(c.session_id) ? c.session_id : null;
  };
  async function guardia(req: Request, url: URL): Promise<Response | null> {
    const sid = await sidDe(req); if (!sid) return null;
    let f: Fila | null; try { f = await fila(sid); } catch { return json({ codigo: "core_no_disponible", mensaje: "No se pudo comprobar tu sesión de NEXA. Inténtalo de nuevo." }, 503); }
    if (!f) return null;   // no es una sesión de CORE: ni gasta una consulta ni cambia nada
    const sensible = req.method !== "GET" && req.method !== "HEAD" && RUTAS_SENSIBLES.test(url.pathname);
    const v = await verificar(sid, f, sensible);
    if (v === "ok") return null;
    if (v === "revocada") return json({ codigo: "no_sesion", mensaje: "Tu acceso desde NEXA terminó. Entra de nuevo desde NEXA." }, 401, borrar());
    return json({ codigo: "core_no_disponible", mensaje: "NEXA CORE no está disponible. Inténtalo de nuevo." }, 503);
  }

  // ------------------------------------------------------------------ POST /api/core/pase
  const rechazar = async (motivo: string, status: number, codigo: string, mensaje: string, extra: Record<string, unknown> = {}) => { try { await o.rpc("fel_core_rechazo_registrar", { p_motivo: motivo }); } catch { /* la auditoría no debe tumbar la respuesta */ } return json({ codigo, mensaje, motivo, ...extra }, status); };
  const indisponible = () => json({ codigo: "core_no_disponible", mensaje: "NEXA CORE no está disponible. Inténtalo de nuevo." }, 502);
  async function pase(req: Request): Promise<Response> {
    if (req.method !== "POST") return json({ codigo: "metodo", mensaje: "Método no permitido" }, 405);
    if (req.headers.get("x-demo") !== "1") return json({ codigo: "no_autorizado", mensaje: "Falta la cabecera de la aplicación" }, 403);   // cabecera propia: obliga a la comprobación previa de CORS (una página ajena no puede iniciar una sesión ajena)
    const origen = req.headers.get("origin"); if (origen) { try { if (new URL(origen).host.toLowerCase() !== hostDe(req)) return json({ codigo: "no_autorizado", mensaje: "Petición no permitida." }, 403); } catch { return json({ codigo: "no_autorizado", mensaje: "Petición no permitida." }, 403); } }
    if (!/^application\/json/i.test(req.headers.get("content-type") ?? "")) return json({ codigo: "entrada_invalida", mensaje: "Se esperaba JSON" }, 400);
    const crudo = await req.text(); if (crudo.length > 2048) return json({ codigo: "entrada_invalida", mensaje: "Solicitud demasiado grande" }, 413);
    let b: { pase?: unknown; verificador?: unknown }; try { b = JSON.parse(crudo); } catch { b = {}; }
    if (typeof b.pase !== "string" || b.pase.length < 16 || b.pase.length > 200 || typeof b.verificador !== "string" || b.verificador.length < 8 || b.verificador.length > 200) return json({ codigo: "entrada_invalida", mensaje: "Pase o verificador no válidos" }, 400);
    const lim = await limitePase.permitir(`core-pase:${ipDe(req)}`); if (!lim.ok) return json({ codigo: "limite", mensaje: "Demasiados intentos. Espera un momento e inténtalo de nuevo." }, 429, [["retry-after", String(lim.reintentarEnS)]]);
    let r; try { r = await o.cliente.canjearPase(b.pase, b.verificador); } catch { aviso("core: el canje falló (red)"); return indisponible(); }
    if (r.status !== 200) { aviso(`core: la pasarela respondió ${r.status} al canjear`); return indisponible(); }   // 401 aquí = firma/clave del módulo mal configurada: NO se confunde con un pase malo
    const c = r.json;
    if (c?.ok !== true) return await rechazar(typeof c?.motivo === "string" && MOTIVOS.has(c.motivo) ? c.motivo : "rechazado", 401, "core_rechazado", "No se pudo abrir la sesión desde NEXA.");
    // forma de la respuesta de CORE (si no cuadra, no se abre nada)
    const empresa = c.empresa?.id, usuario = c.usuario?.id;
    if (!RE_UUID.test(String(c.concesion)) || !RE_UUID.test(String(empresa)) || !RE_UUID.test(String(usuario)) || !Array.isArray(c.permisos)) return await rechazar("respuesta_invalida", 502, "core_no_disponible", "Respuesta inesperada de NEXA CORE.");
    const permisos = traducirPermisos(c.permisos);
    if (permisos.length === 0) return await rechazar("sin_permisos_de_fel", 403, "sin_acceso", "Tu usuario no tiene permisos para NEXA FEL en esta empresa.");
    let v; try { v = await o.rpc("fel_core_vinculo", { p_core_empresa: empresa, p_core_user: usuario }) as { empresa: boolean; estado?: string; vinculo?: { estado: string } | null; solicitud?: string | null }; } catch { aviso("core: no se pudo consultar el vínculo"); return indisponible(); }
    if (!v?.empresa) return await rechazar("empresa_no_aprovisionada", 403, "empresa_no_aprovisionada", "La empresa todavía no está activada en NEXA FEL.");
    if (v.estado !== "activa") return await rechazar("empresa_suspendida", 403, "empresa_suspendida", "La empresa está suspendida en NEXA FEL.");
    if (!v.vinculo) {   // sin vínculo no hay acceso: queda una solicitud para el administrador (no se crea cuenta ni se da acceso)
      try { await o.rpc("fel_core_solicitud_registrar", { p_core_empresa: empresa, p_core_user: usuario, p_nombre: typeof c.usuario?.nombre === "string" ? c.usuario.nombre : "", p_correo: typeof c.usuario?.email === "string" ? c.usuario.email : null, p_puede_administrar: (c.permisos as unknown[]).includes("configuracion.gestionar") }); } catch { /* la respuesta es la misma */ }
      return await rechazar("sin_vinculo", 403, "sin_vinculo", "Tu persona de NEXA no está vinculada a NEXA FEL en esta empresa. Se avisó al administrador para que la apruebe.");
    }
    if (v.vinculo.estado !== "activo") return await rechazar("vinculo_revocado", 403, "vinculo_revocado", "Tu acceso a NEXA FEL en esta empresa fue revocado. Contacta al administrador.");
    // la base valida y entrega la contraseña EFÍMERA de la cuenta sintética; el servidor inicia sesión en Auth con la llave pública
    let a; try { a = await o.rpc("fel_core_credencial_abrir", { p_core_empresa: empresa, p_core_user: usuario, p_concesion: c.concesion, p_permisos: permisos, p_techo_s: techoS }) as { ref: string; correo: string; clave: string }; }
    catch { return await rechazar("no_se_pudo_abrir", 403, "sin_acceso", "No se pudo abrir la sesión de NEXA FEL."); }
    const anular = async () => { try { await o.rpc("fel_core_credencial_anular", { p_ref: a.ref }); } catch { aviso("core: no se pudo anular la apertura (la limpieza la borrará)"); } };
    const g = await o.goTrue.clave(a.correo, a.clave);
    if (!g.ok) { await anular(); aviso(`core: el inicio de sesión en Auth falló (${g.estado})`); return json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible. Inténtalo de nuevo en un momento." }, 503); }
    const claims = await o.verificarJwt(g.v.acceso), sid = claims?.session_id;
    if (!claims || typeof sid !== "string" || !RE_UUID.test(sid)) { await anular(); try { await o.goTrue.cerrar(g.v.acceso); } catch { /* sin efecto */ } return json({ codigo: "no_disponible", mensaje: "El servicio de acceso no está disponible." }, 503); }
    let conf; try { conf = await o.rpc("fel_core_credencial_confirmar", { p_ref: a.ref, p_auth_session: sid, p_lease_s: leaseS }) as { ok?: boolean; nombre?: string; rol?: string } | null; } catch { conf = null; }
    if (conf?.ok !== true) { await anular(); try { await o.goTrue.cerrar(g.v.acceso); } catch { /* sin efecto */ } return await rechazar("no_se_pudo_abrir", 403, "sin_acceso", "No se pudo abrir la sesión de NEXA FEL."); }
    podar(); sesiones.set(sid, { concesion: c.concesion, hasta: ahora() + Math.max(ttlMs, CACHE_MINIMO_MS), verificadoEn: ahora() });
    return json({ autenticado: true, nombre: conf.nombre ?? "", rol: conf.rol ?? "", modo: "supabase", origen: "core" }, 200, poner(g.v));
  }

  // ------------------------------------------------------------------ administración de vínculos (la identidad y los permisos los decide la BASE por el JWT; aquí solo se reenvía)
  async function vinculos(req: Request, url: URL): Promise<Response> {
    const jwt = /^Bearer (\S+)$/.exec(req.headers.get("x-usuario-jwt") ?? "")?.[1]; if (!jwt || !o.datosApi) return json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);
    const da = crearRpcDataApi(o.datosApi, () => jwt);
    const errores = (e: unknown) => { const m = e instanceof Error ? e.message : ""; const status = /FEL_NO_AUTORIZADO/.test(m) ? 403 : /FEL_NO_ENCONTRADO/.test(m) ? 404 : /FEL_REGLA/.test(m) ? 409 : 500; return json({ codigo: /^FEL_[A-Z_]+/.exec(m)?.[0] ?? "interno", mensaje: m.replace(/^FEL_[A-Z_]+:\s*/, "").slice(0, 200) || "Error interno" }, status); };
    try {
      if (url.pathname === "/api/core/vinculos" && req.method === "GET") return json(await da("core_vinculos_listar", {}));
      if (url.pathname === "/api/core/vinculos/decidir" && req.method === "POST") {
        const t = await req.text(); let b: { core_user?: unknown; decision?: unknown } = {}; if (t.length <= 1024) { try { b = JSON.parse(t); } catch { /* inválido */ } }
        if (typeof b.core_user !== "string" || !RE_UUID.test(b.core_user) || typeof b.decision !== "string" || !["aprobar", "rechazar", "revocar", "reactivar"].includes(b.decision)) return json({ codigo: "entrada_invalida", mensaje: "Datos no válidos" }, 400);
        return json(await da("core_vinculo_decidir", { p_core_user: b.core_user, p_decision: b.decision }));
      }
    } catch (e) { return errores(e); }
    return json({ codigo: "no_encontrado", mensaje: "Ruta no encontrada" }, 404);
  }

  return {
    ttlMs, leaseS, techoS, pase,
    async alPeticion(req, url) {
      if (url.pathname === "/api/core/pase") return json({ codigo: "metodo", mensaje: "Método no permitido" }, 405);   // el pase se atiende ANTES de exigir sesión (envolver)
      const g = await guardia(req, url); if (g) return g;
      return url.pathname.startsWith("/api/core/") ? await vinculos(req, url) : null;
    },
    envolver(auth) { return { ...auth, envolver: (req: Request, siguiente: (r: Request) => Promise<Response>) => new URL(req.url).pathname === "/api/core/pase" ? pase(req) : auth.envolver(req, siguiente) } as typeof auth; },
  };
}

/** Configuración desde el entorno. Devuelve null si FEL_CORE no es «1» (todo apagado). Nombres (valores NUNCA se imprimen): FEL_CORE, FEL_CORE_URL, FEL_CORE_KID, FEL_CORE_CLAVE_PRIVADA, FEL_CORE_MODULO, FEL_CORE_TTL_S, FEL_CORE_LEASE_S, FEL_CORE_TECHO_S,
 *  FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN (solo el trabajador la usa). */
export interface ConfigCore { modulo: string; kid: string; clavePrivada: string; url: string; ttlMs: number; leaseS: number; techoS: number; autovincular: boolean }
export function configCoreDeEntorno(env: (k: string) => string | undefined): ConfigCore | null {
  if (env("FEL_CORE") !== "1") return null;
  const url = env("FEL_CORE_URL"), kid = env("FEL_CORE_KID"), clavePrivada = env("FEL_CORE_CLAVE_PRIVADA"), modulo = env("FEL_CORE_MODULO") ?? "fel";
  if (!url || !kid || !clavePrivada) throw new Error("FEL_CORE=1 exige FEL_CORE_URL, FEL_CORE_KID y FEL_CORE_CLAVE_PRIVADA");
  if (!/^[a-z][a-z0-9_]{1,19}$/.test(modulo)) throw new Error("FEL_CORE_MODULO no válido");
  const u = new URL(url); if (u.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error("FEL_CORE_URL debe ser https (o local)");
  const ttlS = Number(env("FEL_CORE_TTL_S") ?? TTL_POR_OMISION_S); if (!Number.isFinite(ttlS) || ttlS < 0 || ttlS > 300) throw new Error("FEL_CORE_TTL_S debe estar entre 0 y 300");
  const leaseS = Number(env("FEL_CORE_LEASE_S") ?? leasePorOmision(ttlS)); if (!Number.isFinite(leaseS) || leaseS < 30 || leaseS > 600 || leaseS < 2 * ttlS) throw new Error("FEL_CORE_LEASE_S debe estar entre 30 y 600 y ser al menos el doble de FEL_CORE_TTL_S");
  const techoS = Number(env("FEL_CORE_TECHO_S") ?? TECHO_POR_OMISION_S); if (!Number.isFinite(techoS) || techoS < 60 || techoS > 900 || techoS < leaseS) throw new Error("FEL_CORE_TECHO_S debe estar entre 60 y 900 y no ser menor que FEL_CORE_LEASE_S");
  return { modulo, kid, clavePrivada, url, ttlMs: ttlS * 1000, leaseS, techoS, autovincular: env("FEL_CORE_AUTOVINCULAR_PRIMER_ADMIN") === "1" };
}
/** ¿Está aplicada la propuesta M-CORE (v2) en esta base? */
export async function coreListoEnBd(bd: { filas: <T = Record<string, unknown>>(sql: string, p?: unknown[]) => Promise<T[]> }): Promise<boolean> {
  const [x] = await bd.filas<{ ok: boolean }>("select to_regclass('public.fel_core_sesiones') is not null and to_regprocedure('public.fel_core_credencial_abrir(uuid,uuid,uuid,text[],integer)') is not null and to_regprocedure('public.fel__sesion_viva()') is not null as ok");
  return x?.ok === true;
}
/** Arma el módulo para la función de nube. null con FEL_CORE apagado. Lanza si falta la configuración o la propuesta M-CORE. Exige Supabase Auth (el llamador ya comprobó FEL_AUTH=supabase). */
export async function coreDeEntorno(env: (k: string) => string | undefined, d: Omit<OpcionesCoreAuth, "cliente" | "ttlMs" | "leaseS" | "techoS"> & { bd: Parameters<typeof coreListoEnBd>[0]; cliente?: PuertoCore }): Promise<(CoreAuth & { config: ConfigCore; cliente: PuertoCore }) | null> {
  const cfg = configCoreDeEntorno(env); if (!cfg) return null;
  if (!(await coreListoEnBd(d.bd))) throw new Error("FEL_CORE=1 pero la base no tiene la propuesta M-CORE (docs/multiempresa/propuesta/M-CORE_integracion_core.sql)");
  const cliente = d.cliente ?? new ClienteCore({ modulo: cfg.modulo, kid: cfg.kid, clavePrivada: cfg.clavePrivada, url: cfg.url });
  const { bd: _bd, cliente: _c, ...resto } = d;
  const core = crearCoreAuth({ ...resto, cliente, ttlMs: cfg.ttlMs, leaseS: cfg.leaseS, techoS: cfg.techoS });
  return Object.assign(core, { config: cfg, cliente });
}
