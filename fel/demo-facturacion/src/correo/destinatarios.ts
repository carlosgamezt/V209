// REGLA ÚNICA de destinatarios del correo de facturas de NEXA FEL. La usan los DOS caminos de envío:
//   · «digifact»: correo que Digifact envía al certificar (nodo Buyer.Contact.EmailList del NUC; formato estricto de 50 caracteres).
//   · «propio»: envío manual / reenvío del módulo propio (src/correo/servicio.ts; proveedor Resend o simulado).
// AMBIENTE (lo decide la BASE, por empresa, con `fel_sys_correo_contexto`; nunca el navegador):
//   · TEST        el destinatario necesita CONSENTIMIENTO DECLARADO vigente (M-X2): quien certifica confirma desde la pantalla que el titular aceptó recibir un documento de PRUEBA (30 días); sin él, 409 CONSENTIMIENTO_REQUERIDO.
//                 También valen (compatibilidad) las altas del administrador en `correo_destinatarios_prueba` y la lista base del entorno (FEL_*_DESTINATARIOS: solo semilla; ya no son necesarias). Una BAJA bloquea la dirección aunque haya tenido consentimiento.
//                 Topes de TEST: 3 envíos por destinatario y 20 por empresa al día (día de Guatemala), con contadores atómicos en la base.
//   · PRODUCCION  cualquier correo con formato válido (un solo destinatario, longitud), SIN lista, SIN consentimiento y SIN contadores de TEST (no se consulta ninguna de esas tablas). Siguen vigentes permisos, aislamiento por empresa, límites, duplicados, auditoría y `correo_ref`.
//   · cualquier otro valor, ausencia de la función o error de lectura ⇒ TEST (falla CERRADO).
// Hoy la base NO permite canales de producción habilitados (restricción `canal_solo_simulado_chk`), así que todas las empresas están en TEST: la rama PRODUCCION queda lista pero inactiva.
// Mensajes: el de rechazo en TEST no revela la lista; a quien puede administrarla le dice dónde agregar el correo.
import type { BdDemo } from "../bd.ts";

export type Ambiente = "TEST" | "PRODUCCION";
export type CaminoCorreo = "digifact" | "propio";
export type ProveedorCorreoEmpresa = "ninguno" | "digifact" | "resend" | "ambos";
export const PERMISO_DESTINATARIOS = "correos.destinatarios_prueba";
export const PERMISO_CONFIGURAR = "correos.configurar";
export const MAX_DESTINATARIOS_PRUEBA = 50;
/** Texto que la persona confirma en la pantalla (y su versión, que queda en la auditoría). Un solo lugar: la pantalla lo recibe del servidor. */
export const TEXTO_CONSENTIMIENTO = "Este correo recibirá un documento de PRUEBA de Digifact, sin valor fiscal. Confirmo que su titular aceptó recibirlo.";
export const VERSION_TEXTO_CONSENTIMIENTO = "v1";
/** Parámetros de plataforma de TEST (un solo lugar; el entorno puede cambiarlos): vigencia del consentimiento y topes por día. */
export interface ConfigTest { vigenciaDias: number; topeDestinatarioDia: number; topeEmpresaDia: number }
export const CONFIG_TEST_POR_OMISION: ConfigTest = { vigenciaDias: 30, topeDestinatarioDia: 3, topeEmpresaDia: 20 };
export function configTestDeEntorno(env: (k: string) => string | undefined): ConfigTest {
  const n = (k: string, min: number, max: number, def: number) => { const v = env(k); if (v === undefined || v === "") return def; const x = Number(v); return Number.isInteger(x) && x >= min && x <= max ? x : def; };
  return { vigenciaDias: n("FEL_CORREO_CONSENTIMIENTO_DIAS", 1, 365, CONFIG_TEST_POR_OMISION.vigenciaDias), topeDestinatarioDia: n("FEL_CORREO_TEST_TOPE_DESTINATARIO_DIA", 1, 1000, CONFIG_TEST_POR_OMISION.topeDestinatarioDia), topeEmpresaDia: n("FEL_CORREO_TEST_TOPE_EMPRESA_DIA", 1, 100000, CONFIG_TEST_POR_OMISION.topeEmpresaDia) };
}
/** Inicio del día de Guatemala (UTC−6, sin horario de verano) que contiene `ahora`. */
export function inicioDiaGuatemala(ahora: Date): Date { const D = 86_400_000, H6 = 6 * 3_600_000; return new Date(Math.floor((ahora.getTime() - H6) / D) * D + H6); }

export const normalizarAmbiente = (x: unknown): Ambiente => (x === "PRODUCCION" ? "PRODUCCION" : "TEST");   // falla cerrado
const FORMATO_NUC = /^[^\s@<>,;'"()\[\]\\]{1,40}@[A-Za-z0-9.-]{1,40}\.[A-Za-z]{2,10}$/;   // la regla estricta del NUC (hasta 50 caracteres)
const FORMATO_PROPIO = /^[^\s@<>,;'"()\[\]\\]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const SIN_CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;
/** Formato de UN solo destinatario: ASCII (los dominios IDN se rechazan), sin espacios, comas, punto y coma, ángulos ni saltos de línea (cabeceras). */
export function formatoValido(c: string, camino: CaminoCorreo): boolean {
  const x = String(c ?? "").trim();
  if (!x || SIN_CONTROL.test(x) || /[^\x21-\x7e]/.test(x)) return false;
  const okFormato = camino === "digifact" ? x.length <= 50 && FORMATO_NUC.test(x) : x.length <= 254 && FORMATO_PROPIO.test(x);
  return okFormato && x.slice(x.lastIndexOf("@") + 1).split(".").every((l) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(l));   // etiquetas del dominio válidas (sin «..», sin guion al borde)
}
/** Entrada de la lista de pruebas: correo exacto o «@dominio». Devuelve la forma normalizada (minúsculas) o null. */
export function entradaListaValida(t: unknown): string | null {
  const x = String(t ?? "").trim().toLowerCase();
  if (x.startsWith("@")) return /^@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/.test(x) && !x.includes("..") ? x : null;
  return formatoValido(x, "propio") && !/[*?%]/.test(x) ? x : null;   // sin comodines: solo correo exacto o @dominio
}

export interface ContextoCorreoEmpresa {
  ambiente: Ambiente; proveedor: ProveedorCorreoEmpresa; /** true = la empresa tiene una elección guardada; false = rigen las variables de entorno antiguas */ fijado: boolean;
  replyTo: string | null; automatico: boolean;
}
/** Lo que la regla necesita de la base (por funciones `fel_sys_correo_*`; nunca SQL directo). Un error devuelve null/false: falla cerrado. */
export interface FuenteCorreo {
  contexto(empresa: string): Promise<ContextoCorreoEmpresa | null>;
  permite(empresa: string, correo: string): Promise<boolean>;
  /** TEST (M-X2): estado de la dirección (permitido | vencido | baja | consentimiento_requerido); null = la base aún no tiene M-X2 (rige la lista antigua). */
  estadoTest?(empresa: string, correo: string, ahora: Date): Promise<EstadoTest | null>;
  /** TEST (M-X2): reserva atómica de una solicitud (topes por día); null = sin M-X2 (no se cuenta). */
  reservarTest?(empresa: string, correo: string, ahora: Date, desde: Date, topeDest: number, topeEmp: number): Promise<{ ok: true; id: string } | { ok: false; motivo: string; usado?: number; tope?: number } | null>;
  cerrarTest?(empresa: string, id: string, aceptado: boolean, ahora: Date): Promise<void>;
}
export interface EstadoTest { estado: "permitido" | "vencido" | "baja" | "consentimiento_requerido"; vence_en?: string }
export function fuenteDesdeBd(bd: BdDemo): FuenteCorreo {
  return {
    async contexto(empresa) {
      try {
        const x = await bd.rpc("fel_sys_correo_contexto", { p_empresa: empresa }) as Record<string, unknown> | null; if (!x) return null;
        const o = typeof x === "string" ? JSON.parse(x) as Record<string, unknown> : x;
        const prov = ["ninguno", "digifact", "resend", "ambos"].includes(String(o.proveedor)) ? String(o.proveedor) as ProveedorCorreoEmpresa : "ninguno";
        return { ambiente: normalizarAmbiente(o.ambiente), proveedor: prov, fijado: o.fijado === true, replyTo: typeof o.reply_to === "string" ? o.reply_to : null, automatico: o.automatico === true };
      } catch { return null; }
    },
    async permite(empresa, correo) { try { return (await bd.rpc("fel_sys_correo_dest_permite", { p_empresa: empresa, p_correo: correo.trim().toLowerCase() })) === true; } catch { return false; } },
    async estadoTest(empresa, correo, ahora) {
      try {
        const x = await bd.rpc("fel_sys_correo_test_estado", { p_empresa: empresa, p_correo: correo.trim().toLowerCase(), p_ahora: ahora.toISOString() }); const o = (typeof x === "string" ? JSON.parse(x) : x) as Record<string, unknown> | null;
        return o && ["permitido", "vencido", "baja", "consentimiento_requerido"].includes(String(o.estado)) ? { estado: o.estado as EstadoTest["estado"], ...(typeof o.vence_en === "string" ? { vence_en: o.vence_en } : {}) } : null;
      } catch { return null; }
    },
    async reservarTest(empresa, correo, ahora, desde, topeDest, topeEmp) {
      try {
        const x = await bd.rpc("fel_sys_correo_test_reservar", { p_empresa: empresa, p_correo: correo.trim().toLowerCase(), p_ahora: ahora.toISOString(), p_desde: desde.toISOString(), p_tope_dest: topeDest, p_tope_emp: topeEmp }); const o = (typeof x === "string" ? JSON.parse(x) : x) as Record<string, unknown> | null; if (!o) return null;
        return o.ok === true && typeof o.id === "string" ? { ok: true, id: o.id } : { ok: false, motivo: String(o.motivo ?? "tope"), ...(typeof o.usado === "number" ? { usado: o.usado } : {}), ...(typeof o.tope === "number" ? { tope: o.tope } : {}) };
      } catch { return null; }
    },
    async cerrarTest(empresa, id, aceptado, ahora) { try { await bd.rpc("fel_sys_correo_test_cerrar", { p_empresa: empresa, p_id: id, p_estado: aceptado ? "aceptado" : "liberado", p_ahora: ahora.toISOString() }); } catch { /* el contador se corrige solo al día siguiente */ } },
  };
}

export interface CtxDestinatario { empresaId: string; permisos: readonly string[] }
/** Lo mínimo que la pantalla necesita para pedir la confirmación (la dirección solo enmascarada). */
export interface DatosConsentimiento { destinatario: string; motivo: "nuevo" | "vencido" | "baja"; texto: string; textoVersion: string; vigenciaDias: number }
export type Veredicto = { ok: true; ambiente: Ambiente } | { ok: false; ambiente: Ambiente; codigo: "CORREO_INVALIDO" | "DESTINATARIO_NO_AUTORIZADO"; mensaje: string; status: 400 | 403 }
  | { ok: false; ambiente: Ambiente; codigo: "CONSENTIMIENTO_REQUERIDO"; mensaje: string; status: 409; consentimiento: DatosConsentimiento };
/** Resultado de `estado`: permitido / no aplica (producción) o el mismo rechazo que `evaluar`. */
export type EstadoDestinatario = { ok: true; ambiente: Ambiente; estado: "permitido" | "no_aplica"; vence_en?: string } | Exclude<Veredicto, { ok: true }>;
export const MSG_CONSENTIMIENTO = { nuevo: "Ambiente de pruebas: confirma que el titular de este correo aceptó recibir un documento de PRUEBA.", vencido: "Ambiente de pruebas: el consentimiento de este correo venció. Confirma de nuevo que su titular acepta recibir un documento de PRUEBA.",
  baja: "Este correo fue dado de baja y no recibe documentos de prueba. Solo se reactiva si confirmas de nuevo, de forma explícita, que su titular aceptó recibirlos." };
export const enmascararCorreo = (c: string) => { const [u, d] = c.split("@"); return `${(u ?? "").slice(0, 1)}***@${(d ?? "").toLowerCase()}`; };
export type ResultadoReserva = { ok: true; id: string | null } | { ok: false; codigo: "TOPE_DESTINATARIO_DIA" | "TOPE_EMPRESA_DIA"; status: 429; mensaje: string };
export const MSG_INVALIDO = (camino: CaminoCorreo) => camino === "digifact" ? "El correo electrónico no es válido (hasta 50 caracteres)." : "El correo electrónico no es válido.";
export const MSG_TEST_PUEDE_ADMIN = "Ambiente de pruebas: este correo no está en la lista de destinatarios de prueba de tu empresa. Agrégalo en Configuración → Correo de facturas → Destinatarios de prueba.";
export const MSG_TEST_SIN_ADMIN = "Ambiente de pruebas: este correo no está en la lista de destinatarios de prueba de tu empresa. Pide a un administrador que lo agregue.";

export class ReglaDestinatarios {
  readonly #fuente: FuenteCorreo | null; readonly #entorno: Partial<Record<CaminoCorreo, ((c: string) => boolean) | null>>; readonly #ahora: () => Date; readonly config: ConfigTest;
  /** @param listaEntorno listas base del entorno, UNA POR CAMINO (semilla/compatibilidad; cada camino conserva la suya, no se mezclan). @param ahora reloj (inyectable en pruebas). @param config vigencia y topes de TEST. */
  constructor(o: { fuente?: FuenteCorreo; listaEntorno?: Partial<Record<CaminoCorreo, ((c: string) => boolean) | null>>; ahora?: () => Date; config?: Partial<ConfigTest>; /** caché del contexto de la empresa en ms (0 = apagada, por omisión) */ cacheContextoMs?: number } = {}) {
    this.#ttlMs = Math.max(0, Math.min(60_000, Number(o.cacheContextoMs ?? 0) || 0));
    this.#fuente = o.fuente ?? null; this.#entorno = o.listaEntorno ?? {}; this.#ahora = o.ahora ?? (() => new Date()); this.config = { ...CONFIG_TEST_POR_OMISION, ...(o.config ?? {}) };
  }
  ahora(): Date { return this.#ahora(); }
  /** Topes de TEST por día (3 por destinatario, 20 por empresa; día de Guatemala): reserva ATÓMICA en la base. En PRODUCCION no se consulta nada (ni contadores ni consentimientos). */
  async reservar(ctx: CtxDestinatario, correo: string): Promise<ResultadoReserva> {
    if ((await this.ambiente(ctx.empresaId, ctx)) === "PRODUCCION" || !this.#fuente?.reservarTest) return { ok: true, id: null };
    const ahora = this.#ahora(), r = await this.#fuente.reservarTest(ctx.empresaId, correo.trim().toLowerCase(), ahora, inicioDiaGuatemala(ahora), this.config.topeDestinatarioDia, this.config.topeEmpresaDia).catch(() => null);
    if (!r) return { ok: true, id: null };   // sin M-X2 no hay contadores
    if (r.ok) return { ok: true, id: r.id };
    return r.motivo === "tope_empresa_dia" ? { ok: false, codigo: "TOPE_EMPRESA_DIA", status: 429, mensaje: `Se alcanzó el máximo de ${this.config.topeEmpresaDia} envíos de prueba por día de la empresa. Se reinicia a medianoche (hora de Guatemala).` }
      : { ok: false, codigo: "TOPE_DESTINATARIO_DIA", status: 429, mensaje: `Se alcanzó el máximo de ${this.config.topeDestinatarioDia} envíos de prueba por día a este correo. Se reinicia a medianoche (hora de Guatemala).` };
  }
  /** Cierra una reserva: aceptada (la solicitud a Digifact salió) o liberada (no salió: no cuenta). */
  async cerrar(ctx: CtxDestinatario, id: string | null, aceptado: boolean): Promise<void> { if (id && this.#fuente?.cerrarTest) await this.#fuente.cerrarTest(ctx.empresaId, id, aceptado, this.#ahora()); }
  get fuente() { return this.#fuente; }
  /** Una petición lleva UN solo objeto `ctx`: el contexto de la empresa (ambiente y proveedor) se lee UNA vez por petición aunque la habilitación, la validación y la reserva lo pidan (antes eran 3 lecturas seguidas a la base). Sin `memo` se lee siempre (comportamiento anterior). */
  readonly #memo = new WeakMap<object, Promise<ContextoCorreoEmpresa | null>>();
  readonly #cacheCtx = new Map<string, { t: number; v: ContextoCorreoEmpresa }>(); readonly #ttlMs: number;
  /** Olvida el contexto guardado (tras cambiar el proveedor o el ambiente de la empresa). */
  invalidarContexto(empresa?: string): void { if (empresa) this.#cacheCtx.delete(empresa); else this.#cacheCtx.clear(); }
  async contexto(empresa: string, memo?: object): Promise<ContextoCorreoEmpresa | null> {
    const leerBase = async () => { try { return this.#fuente ? await this.#fuente.contexto(empresa) : null; } catch { return null; } };   // falla cerrado
    // Caché CORTA por empresa (solo lecturas que SÍ devolvieron el contexto; los fallos nunca se guardan): ahorra un viaje a la base en cada acción de correo. El ambiente y el proveedor cambian rara vez; en el modo hospedado se aplica por omisión (10 s).
    const leer = async () => { if (this.#ttlMs <= 0) return await leerBase(); const ahora = performance.now(), c = this.#cacheCtx.get(empresa); if (c && ahora - c.t < this.#ttlMs) return c.v; const v = await leerBase(); if (v) this.#cacheCtx.set(empresa, { t: ahora, v }); return v; };
    if (!memo) return await leer();
    const k = memo as { empresaId?: string }; if (k.empresaId !== undefined && k.empresaId !== empresa) return await leer();   // el memo solo vale para la empresa de ESE ctx
    let p = this.#memo.get(memo); if (!p) { p = leer(); this.#memo.set(memo, p); } return await p;
  }
  async ambiente(empresa: string, memo?: object): Promise<Ambiente> { return (await this.contexto(empresa, memo))?.ambiente ?? "TEST"; }
  /** Estado del destinatario para la PANTALLA (solo lectura, sin efectos): permite que el formulario sepa ANTES de certificar si hace falta confirmar. Es la misma lógica de `evaluar` (una sola fuente de verdad). */
  async estado(ctx: CtxDestinatario, correo: string, camino: CaminoCorreo = "digifact"): Promise<EstadoDestinatario> {
    const ambiente = await this.ambiente(ctx.empresaId, ctx), c = String(correo ?? "").trim();
    if (!formatoValido(c, camino)) return { ok: false, ambiente, codigo: "CORREO_INVALIDO", mensaje: MSG_INVALIDO(camino), status: 400 };
    if (ambiente === "PRODUCCION") return { ok: true, ambiente, estado: "no_aplica" };   // producción: sin prerregistro ni consentimiento; no se consulta ninguna tabla de TEST
    const k = c.toLowerCase();
    if (this.#entorno[camino]?.(k)) return { ok: true, ambiente, estado: "permitido" };
    const est = this.#fuente?.estadoTest ? await this.#fuente.estadoTest(ctx.empresaId, k, this.#ahora()).catch(() => null) : null;   // TEST con M-X2: consentimiento declarado
    if (est) {
      if (est.estado === "permitido") return { ok: true, ambiente, estado: "permitido", ...(est.vence_en ? { vence_en: est.vence_en } : {}) };
      const motivo = est.estado === "vencido" ? "vencido" : est.estado === "baja" ? "baja" : "nuevo";
      return { ok: false, ambiente, codigo: "CONSENTIMIENTO_REQUERIDO", status: 409, mensaje: MSG_CONSENTIMIENTO[motivo], consentimiento: { destinatario: enmascararCorreo(c), motivo, texto: TEXTO_CONSENTIMIENTO, textoVersion: VERSION_TEXTO_CONSENTIMIENTO, vigenciaDias: this.config.vigenciaDias } };
    }
    if (this.#fuente && await this.#fuente.permite(ctx.empresaId, k).catch(() => false)) return { ok: true, ambiente, estado: "permitido" };   // sin M-X2: la lista antigua
    return { ok: false, ambiente, codigo: "DESTINATARIO_NO_AUTORIZADO", mensaje: ctx.permisos.includes(PERMISO_DESTINATARIOS) ? MSG_TEST_PUEDE_ADMIN : MSG_TEST_SIN_ADMIN, status: 403 };
  }
  /** Decide si `correo` puede recibir la factura de la empresa. La empresa y los permisos vienen SIEMPRE de la sesión. */
  async evaluar(ctx: CtxDestinatario, correo: string, camino: CaminoCorreo): Promise<Veredicto> {
    const e = await this.estado(ctx, correo, camino);
    return e.ok ? { ok: true, ambiente: e.ambiente } : e;
  }
}

/** Lista del entorno (correos exactos y/o «@dominio», hasta 50) → función; null si falta o algún elemento es inválido (falla cerrado). */
export function listaDeTexto(texto: string | undefined): ((correo: string) => boolean) | null {
  const items = (texto ?? "").split(",").map((x) => x.trim()).filter(Boolean); if (!items.length || items.length > MAX_DESTINATARIOS_PRUEBA) return null;
  const n = items.map(entradaListaValida); if (n.some((x) => x === null)) return null;
  const set = new Set(n as string[]); return (c) => { const k = c.trim().toLowerCase(); return set.has(k) || set.has(k.slice(k.lastIndexOf("@"))); };
}
/** La regla ÚNICA del servidor: lista de la base (administrable) + listas base del entorno (compatibilidad, una por camino). */
export function crearReglaDesdeEntorno(env: (k: string) => string | undefined, bd?: BdDemo, o: { ahora?: () => Date } = {}): ReglaDestinatarios {
  const ttl = env("FEL_CORREO_CACHE_CONTEXTO_MS"), cacheContextoMs = ttl !== undefined && ttl !== "" ? Number(ttl) : env("FEL_AUTH") === "supabase" ? 10_000 : 0;   // hospedado (Supabase Auth): 10 s por omisión; en local y pruebas, apagada
  return new ReglaDestinatarios({ ...(bd ? { fuente: fuenteDesdeBd(bd) } : {}), cacheContextoMs, config: configTestDeEntorno(env), ...(o.ahora ? { ahora: o.ahora } : {}), listaEntorno: { digifact: listaDeTexto(env("FEL_DIGIFACT_CORREO_DESTINATARIOS")), propio: listaDeTexto(env("FEL_CORREO_DESTINATARIOS")) } });
}
/** ¿Tiene el formato que acepta el NUC (una sola dirección, hasta 50 caracteres)? Lo usa también la API para no ofrecer como destinatario un correo registrado que Digifact no aceptaría. */
export const correoConFormatoNuc = (c: string): boolean => formatoValido(c, "digifact");
