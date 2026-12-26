// Monitor de WhatsApp · cliente mínimo de la Graph API de Meta (Cloud API). Mide cada llamada en milisegundos. El token nunca se registra ni se devuelve.
// Usa los MISMOS valores que ya tiene el proyecto para enviar facturas (FEL_WHATSAPP_TOKEN, FEL_WHATSAPP_NUMERO_ID) y los identificadores NO secretos de la app «Nexa FEL»
// (cuenta de WhatsApp y app; por omisión los de fel/tools/whatsapp-fel-test.ids, se pueden cambiar con FEL_WHATSAPP_WABA_ID / FEL_WHATSAPP_APP_ID).
export type Entorno = (k: string) => string | undefined;
export interface Resp { status: number; j: Record<string, unknown>; ms: number }
export interface Meta {
  get(ruta: string): Promise<Resp>;
  post(ruta: string, body: BodyInit, json: boolean, extra?: Record<string, string>): Promise<Resp>;
  /** Carga reanudable (ejemplo de la plantilla): Meta pide «OAuth <token>» y file_offset. */
  subir(sesion: string, bytes: Uint8Array): Promise<Resp>;
  numero: string; waba: string; app: string; prod: boolean; lista: Set<string>; plantillaActual: string;
}
export const VERSION = "v25.0";
const WABA_OMISION = "1649460140199193", APP_OMISION = "2197436094141235";

export function metaDesdeEntorno(env: Entorno, fetchImpl: typeof fetch = fetch): Meta | { motivo: string } {
  if (env("FEL_WHATSAPP") !== "habilitado") return { motivo: "WhatsApp no está habilitado en el servidor." };
  const token = env("FEL_WHATSAPP_TOKEN") ?? "", numero = env("FEL_WHATSAPP_NUMERO_ID") ?? "";
  const waba = env("FEL_WHATSAPP_WABA_ID") || WABA_OMISION, app = env("FEL_WHATSAPP_APP_ID") || APP_OMISION;
  if (!/^[A-Za-z0-9_\-]{40,1000}$/.test(token) || !/^[0-9]{5,30}$/.test(numero)) return { motivo: "Faltan los datos de WhatsApp en el servidor." };
  if (!/^[0-9]{5,30}$/.test(waba) || !/^[0-9]{5,30}$/.test(app)) return { motivo: "Identificadores de Meta no válidos." };
  const prod = (env("FEL_WHATSAPP_AMBIENTE") ?? "PRUEBAS").toUpperCase() === "PRODUCCION";
  const lista = new Set((env("FEL_WHATSAPP_TELEFONOS") ?? "").split(",").map((t) => t.replace(/\D/g, "")).filter(Boolean).map((t) => t.length === 8 ? "502" + t : t));
  const llamar = async (metodo: "GET" | "POST", ruta: string, body?: BodyInit, json = false, extra: Record<string, string> = {}): Promise<Resp> => {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25_000), t0 = performance.now();
    try {
      const r = await fetchImpl(`https://graph.facebook.com/${VERSION}/${ruta}`, { method: metodo, signal: ctl.signal, ...(body !== undefined ? { body } : {}),
        headers: { authorization: `Bearer ${token}`, "user-agent": "nexa-wa-monitor/1", ...(json ? { "content-type": "application/json" } : {}), ...extra } });
      let j: Record<string, unknown> = {}; try { j = await r.json() as Record<string, unknown>; } catch { /* sin JSON */ }
      return { status: r.status, j, ms: Math.round(performance.now() - t0) };
    } catch { return { status: 0, j: {}, ms: Math.round(performance.now() - t0) }; }
    finally { clearTimeout(t); }
  };
  return {
    get: (ruta) => llamar("GET", ruta),
    post: (ruta, body, json, extra) => llamar("POST", ruta, body, json, extra),
    subir: (sesion, bytes) => llamar("POST", sesion, bytes as unknown as BodyInit, false, { authorization: `OAuth ${token}`, file_offset: "0" }),
    numero, waba, app, prod, lista, plantillaActual: env("FEL_WHATSAPP_PLANTILLA") ?? "",
  };
}
/** Error de Meta reducido a algo legible (sin datos internos). */
export function errorMeta(r: Resp): string {
  if (r.status === 0) return "Sin respuesta de Meta (tiempo agotado o red).";
  const e = (r.j.error ?? {}) as { code?: unknown; error_subcode?: unknown; error_user_msg?: unknown; error_user_title?: unknown; message?: unknown };
  const msg = String(e.error_user_msg ?? e.error_user_title ?? e.message ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, 240);
  return `Meta respondió ${r.status}${e.code ? ` (código ${e.code}${e.error_subcode ? "/" + e.error_subcode : ""})` : ""}${msg ? ": " + msg : ""}`;
}
