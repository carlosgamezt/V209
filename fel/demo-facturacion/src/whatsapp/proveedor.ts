// Proveedor de WhatsApp de NEXA FEL: una interfaz mínima y dos implementaciones (igual que el correo, src/correo/proveedor.ts).
//   · MetaWhatsApp: WhatsApp Cloud API de Meta (graph.facebook.com). Sube el PDF a Meta (/media, id válido 30 días) y envía la PLANTILLA aprobada con el PDF como encabezado,
//     o, sin plantilla, el PDF como documento libre (solo entrega si el cliente escribió en las últimas 24 h). Solo desde el SERVIDOR; el token es un secreto del servidor.
//   · WhatsAppSimulado: no sale nada a la red; guarda lo que «habría enviado» (pruebas y ensayo de la pantalla).
// Reglas de este archivo: el token nunca se registra ni se devuelve; los mensajes de error de Meta NO se reenvían tal cual (solo un código saneado); todo tiene tiempo máximo.
// Meta NO tiene clave de idempotencia: el servicio evita los duplicados con la base (una solicitud = una fila) y solo reintenta lo que Meta nunca aceptó.

export interface MensajeWhatsApp {
  /** E.164 sin «+», p. ej. 50255551234. */
  telefono: string;
  pdf: { nombre: string; contenido: Uint8Array };
  /** Plantilla aprobada por Meta (categoría Utilidad). Sin plantilla se envía como documento libre con `leyenda`. */
  plantilla?: { nombre: string; idioma: string; parametros: string[] };
  leyenda: string;
  /** Clave de la solicitud (solo para el simulado y la trazabilidad; Meta no la usa). */
  clave: string;
}
export type ResultadoWhatsApp =
  | { estado: "aceptado"; mensajeId: string }
  | { estado: "rechazado"; codigo: string }
  | { estado: "fallido"; codigo: string };
export interface ProveedorWhatsApp { readonly nombre: "meta" | "simulado"; enviar(m: MensajeWhatsApp): Promise<ResultadoWhatsApp> }

export const TIEMPO_MAXIMO_WHATSAPP_MS = 20_000;
/** Meta admite documentos de hasta 100 MB; una factura ocupa decenas de KB. */
export const TAMANO_MAXIMO_PDF = 5 * 1024 * 1024;
export const RE_TELEFONO = /^[1-9][0-9]{7,14}$/;
const SIN_CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;
const codigoSeguro = (s: unknown, defecto: string) => { const t = String(s ?? "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50); return t || defecto; };

/** Códigos de error de la Cloud API que conviene explicar en palabras (el resto se guarda como meta_<código>). */
export const ERRORES_META: Record<number, string> = {
  131026: "no_tiene_whatsapp", 131030: "telefono_no_autorizado_en_prueba", 131047: "ventana_24h_cerrada", 132001: "plantilla_no_existe", 132000: "plantilla_parametros", 132007: "plantilla_contenido",
  132015: "plantilla_pausada", 132016: "plantilla_desactivada", 131051: "tipo_no_admitido", 131052: "pdf_no_descargable", 131053: "pdf_no_subido", 190: "token_no_valido", 10: "permiso_denegado", 200: "permiso_denegado",
  131031: "cuenta_bloqueada", 131042: "pago_pendiente", 131056: "demasiados_al_mismo_numero", 130429: "limite_de_tasa", 80007: "limite_de_tasa", 4: "limite_de_tasa", 131048: "limite_por_spam",
};
/** Errores transitorios: incierto o se puede reintentar más tarde. */
const TRANSITORIOS = new Set([130429, 80007, 4, 131056, 131000, 1, 2]);

export function mensajeSeguro(m: MensajeWhatsApp): boolean {
  if (!RE_TELEFONO.test(m.telefono)) return false;
  if (!/^[A-Za-z0-9._-]{1,120}\.pdf$/.test(m.pdf.nombre)) return false;
  if (m.plantilla && (!/^[a-z0-9_]{1,512}$/.test(m.plantilla.nombre) || !/^[a-z]{2}(_[A-Z]{2})?$/.test(m.plantilla.idioma) || m.plantilla.parametros.some((p) => !p || p.length > 1024 || /[\n\t]| {5,}/.test(p) || SIN_CONTROL.test(p)))) return false;   // Meta rechaza saltos, tabulaciones y 5+ espacios en parámetros
  return m.leyenda.length <= 1024;
}

export interface OpcionesMeta { token: string; numeroId: string; fetchImpl?: typeof fetch; baseUrl?: string; version?: string; tiempoMaximoMs?: number }
export class MetaWhatsApp implements ProveedorWhatsApp {
  readonly nombre = "meta" as const;
  readonly #token: string; readonly #numero: string; readonly #fetch: typeof fetch; readonly #base: string; readonly #ms: number;
  constructor(o: OpcionesMeta) {
    if (!/^[A-Za-z0-9_\-]{40,1000}$/.test(o.token)) throw new Error("token de Meta con formato no válido");   // sin mostrar el token
    if (!/^[0-9]{5,30}$/.test(o.numeroId)) throw new Error("identificador del número de WhatsApp no válido");
    this.#token = o.token; this.#numero = o.numeroId; this.#fetch = o.fetchImpl ?? fetch; this.#ms = o.tiempoMaximoMs ?? TIEMPO_MAXIMO_WHATSAPP_MS;
    this.#base = `${(o.baseUrl ?? "https://graph.facebook.com").replace(/\/+$/, "")}/${o.version ?? "v25.0"}`;
  }
  async #llamar(ruta: string, cuerpo: BodyInit, json: boolean): Promise<{ status: number; j: Record<string, unknown> }> {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), this.#ms);
    try {
      const r = await this.#fetch(`${this.#base}/${this.#numero}/${ruta}`, { method: "POST", signal: ctl.signal, body: cuerpo,
        headers: { authorization: `Bearer ${this.#token}`, "user-agent": "nexa-fel/1", ...(json ? { "content-type": "application/json" } : {}) } });
      let j: Record<string, unknown> = {}; try { j = await r.json() as Record<string, unknown>; } catch { /* sin cuerpo JSON */ }
      return { status: r.status, j };
    } finally { clearTimeout(t); }
  }
  #error(status: number, j: Record<string, unknown>): ResultadoWhatsApp {
    const e = (j.error ?? {}) as { code?: unknown }, code = Number(e.code);
    const codigo = ERRORES_META[code] ?? (Number.isFinite(code) && code > 0 ? `meta_${code}` : `http_${status}`);
    return status === 429 || status >= 500 || TRANSITORIOS.has(code) ? { estado: "fallido", codigo: codigoSeguro(codigo, "fallido") } : { estado: "rechazado", codigo: codigoSeguro(codigo, "rechazado") };
  }
  async enviar(m: MensajeWhatsApp): Promise<ResultadoWhatsApp> {
    if (!mensajeSeguro(m)) return { estado: "rechazado", codigo: "mensaje_invalido" };
    if (m.pdf.contenido.length > TAMANO_MAXIMO_PDF) return { estado: "rechazado", codigo: "pdf_demasiado_grande" };
    try {
      // 1) el PDF a Meta (no hay enlace público al PDF: Meta lo guarda 30 días con su propio id)
      const f = new FormData(); f.append("messaging_product", "whatsapp"); f.append("type", "application/pdf");
      f.append("file", new Blob([m.pdf.contenido as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), m.pdf.nombre);
      const s = await this.#llamar("media", f, false);
      if (s.status < 200 || s.status >= 300) return this.#error(s.status, s.j);   // nada salió al cliente: se puede reintentar sin duplicar
      const mediaId = typeof s.j.id === "string" && /^[0-9]{1,40}$/.test(s.j.id) ? s.j.id : null; if (!mediaId) return { estado: "fallido", codigo: "media_sin_identificador" };
      // 2) el mensaje: plantilla aprobada con el PDF de encabezado, o documento libre (ventana de 24 h)
      const documento = { id: mediaId, filename: m.pdf.nombre };
      const cuerpo = m.plantilla
        ? { messaging_product: "whatsapp", recipient_type: "individual", to: m.telefono, type: "template", template: { name: m.plantilla.nombre, language: { code: m.plantilla.idioma },
            components: [{ type: "header", parameters: [{ type: "document", document: documento }] }, ...(m.plantilla.parametros.length ? [{ type: "body", parameters: m.plantilla.parametros.map((text) => ({ type: "text", text })) }] : [])] } }
        : { messaging_product: "whatsapp", recipient_type: "individual", to: m.telefono, type: "document", document: { ...documento, caption: m.leyenda } };
      const r = await this.#llamar("messages", JSON.stringify(cuerpo), true);
      if (r.status >= 200 && r.status < 300) {
        const id = (r.j.messages as { id?: unknown }[] | undefined)?.[0]?.id;
        return typeof id === "string" && /^[A-Za-z0-9_.=:-]{1,200}$/.test(id) ? { estado: "aceptado", mensajeId: id } : { estado: "fallido", codigo: "respuesta_sin_identificador" };
      }
      return this.#error(r.status, r.j);
    } catch (e) {
      return { estado: "fallido", codigo: (e as Error)?.name === "AbortError" ? "tiempo_agotado" : "red" };
    }
  }
}

/** No envía nada: registra lo que se habría enviado. `siguiente` fuerza el resultado del próximo envío (para probar errores). */
export class WhatsAppSimulado implements ProveedorWhatsApp {
  readonly nombre = "simulado" as const;
  readonly enviados: MensajeWhatsApp[] = [];
  siguiente: ResultadoWhatsApp | null = null;
  #claves = new Map<string, ResultadoWhatsApp>();
  enviar(m: MensajeWhatsApp): Promise<ResultadoWhatsApp> {
    if (!mensajeSeguro(m)) return Promise.resolve({ estado: "rechazado", codigo: "mensaje_invalido" });
    const previo = this.#claves.get(m.clave); if (previo) return Promise.resolve(previo);
    const r: ResultadoWhatsApp = this.siguiente ?? { estado: "aceptado", mensajeId: `wamid.SIM${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}` }; this.siguiente = null;
    if (r.estado === "aceptado") { this.enviados.push(m); this.#claves.set(m.clave, r); }
    return Promise.resolve(r);
  }
}
