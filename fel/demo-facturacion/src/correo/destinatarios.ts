// REGLA ÚNICA de destinatarios del correo de facturas de NEXA FEL. La usan los DOS caminos de envío:
//   · «digifact»: correo que Digifact envía al certificar (nodo Buyer.Contact.EmailList del NUC; formato estricto de 50 caracteres).
//   · «propio»: envío manual / reenvío del módulo propio (src/correo/servicio.ts; proveedor Resend o simulado).
// AMBIENTE (lo decide la BASE, por empresa, con `fel_sys_correo_contexto`; nunca el navegador):
//   · TEST        el destinatario debe estar en la lista de destinatarios de PRUEBA de la empresa (administrable en caliente, tabla `correo_destinatarios_prueba`)
//                 o en la lista base del entorno (FEL_CORREO_DESTINATARIOS / FEL_DIGIFACT_CORREO_DESTINATARIOS: solo semilla/compatibilidad).
//   · PRODUCCION  cualquier correo con formato válido (un solo destinatario, longitud), SIN lista. Siguen vigentes permisos, aislamiento por empresa, límites, duplicados, auditoría y `correo_ref`.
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
}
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
  };
}

export interface CtxDestinatario { empresaId: string; permisos: readonly string[] }
export type Veredicto = { ok: true; ambiente: Ambiente } | { ok: false; ambiente: Ambiente; codigo: "CORREO_INVALIDO" | "DESTINATARIO_NO_AUTORIZADO"; mensaje: string; status: 400 | 403 };
export const MSG_INVALIDO = (camino: CaminoCorreo) => camino === "digifact" ? "El correo electrónico no es válido (hasta 50 caracteres)." : "El correo electrónico no es válido.";
export const MSG_TEST_PUEDE_ADMIN = "Ambiente de pruebas: este correo no está en la lista de destinatarios de prueba de tu empresa. Agrégalo en Configuración → Correo de facturas → Destinatarios de prueba.";
export const MSG_TEST_SIN_ADMIN = "Ambiente de pruebas: este correo no está en la lista de destinatarios de prueba de tu empresa. Pide a un administrador que lo agregue.";

export class ReglaDestinatarios {
  readonly #fuente: FuenteCorreo | null; readonly #entorno: Partial<Record<CaminoCorreo, ((c: string) => boolean) | null>>;
  /** @param listaEntorno listas base del entorno, UNA POR CAMINO (semilla/compatibilidad; cada camino conserva la suya, no se mezclan). */
  constructor(o: { fuente?: FuenteCorreo; listaEntorno?: Partial<Record<CaminoCorreo, ((c: string) => boolean) | null>> } = {}) {
    this.#fuente = o.fuente ?? null; this.#entorno = o.listaEntorno ?? {};
  }
  get fuente() { return this.#fuente; }
  async contexto(empresa: string): Promise<ContextoCorreoEmpresa | null> { try { return this.#fuente ? await this.#fuente.contexto(empresa) : null; } catch { return null; } }   // falla cerrado
  async ambiente(empresa: string): Promise<Ambiente> { return (await this.contexto(empresa))?.ambiente ?? "TEST"; }
  /** Decide si `correo` puede recibir la factura de la empresa. La empresa y los permisos vienen SIEMPRE de la sesión. */
  async evaluar(ctx: CtxDestinatario, correo: string, camino: CaminoCorreo): Promise<Veredicto> {
    const ambiente = await this.ambiente(ctx.empresaId), c = String(correo ?? "").trim();
    if (!formatoValido(c, camino)) return { ok: false, ambiente, codigo: "CORREO_INVALIDO", mensaje: MSG_INVALIDO(camino), status: 400 };
    if (ambiente === "PRODUCCION") return { ok: true, ambiente };
    const k = c.toLowerCase();
    if (this.#entorno[camino]?.(k)) return { ok: true, ambiente };
    if (this.#fuente && await this.#fuente.permite(ctx.empresaId, k).catch(() => false)) return { ok: true, ambiente };
    return { ok: false, ambiente, codigo: "DESTINATARIO_NO_AUTORIZADO", mensaje: ctx.permisos.includes(PERMISO_DESTINATARIOS) ? MSG_TEST_PUEDE_ADMIN : MSG_TEST_SIN_ADMIN, status: 403 };
  }
}

/** Lista del entorno (correos exactos y/o «@dominio», hasta 50) → función; null si falta o algún elemento es inválido (falla cerrado). */
export function listaDeTexto(texto: string | undefined): ((correo: string) => boolean) | null {
  const items = (texto ?? "").split(",").map((x) => x.trim()).filter(Boolean); if (!items.length || items.length > MAX_DESTINATARIOS_PRUEBA) return null;
  const n = items.map(entradaListaValida); if (n.some((x) => x === null)) return null;
  const set = new Set(n as string[]); return (c) => { const k = c.trim().toLowerCase(); return set.has(k) || set.has(k.slice(k.lastIndexOf("@"))); };
}
/** La regla ÚNICA del servidor: lista de la base (administrable) + listas base del entorno (compatibilidad, una por camino). */
export function crearReglaDesdeEntorno(env: (k: string) => string | undefined, bd?: BdDemo): ReglaDestinatarios {
  return new ReglaDestinatarios({ ...(bd ? { fuente: fuenteDesdeBd(bd) } : {}), listaEntorno: { digifact: listaDeTexto(env("FEL_DIGIFACT_CORREO_DESTINATARIOS")), propio: listaDeTexto(env("FEL_CORREO_DESTINATARIOS")) } });
}
/** ¿Tiene el formato que acepta el NUC (una sola dirección, hasta 50 caracteres)? Lo usa también la API para no ofrecer como destinatario un correo registrado que Digifact no aceptaría. */
export const correoConFormatoNuc = (c: string): boolean => formatoValido(c, "digifact");
