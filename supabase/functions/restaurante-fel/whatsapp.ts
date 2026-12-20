// Envío por WhatsApp (Cloud API de Meta) para NEXA Restaurantes: sube el PDF y manda la PLANTILLA aprobada de NEXA FEL (PDF de encabezado y 5 parámetros:
// cliente, emisor, serie, número, total). Usa los MISMOS secretos de función que ya tiene el proyecto para NEXA FEL (FEL_WHATSAPP, FEL_WHATSAPP_TOKEN, FEL_WHATSAPP_NUMERO_ID,
// FEL_WHATSAPP_PLANTILLA/_IDIOMA, FEL_WHATSAPP_AMBIENTE, FEL_WHATSAPP_TELEFONOS). El token nunca se registra ni se devuelve; los errores de Meta se reducen a un código.
// RESTAURANTE_WHATSAPP=apagado lo apaga solo para Restaurantes.
export interface EnvioWa { telefono: string; pdf: { nombre: string; contenido: Uint8Array }; parametros: string[]; leyenda: string }
export type ResultadoWa = { estado: "aceptado"; mensajeId: string } | { estado: "rechazado" | "fallido"; codigo: string };
export interface Whatsapp { enviar(m: EnvioWa): Promise<ResultadoWa> }
type Entorno = (k: string) => string | undefined;

const ERR: Record<number, string> = { 131026: "no_tiene_whatsapp", 131030: "telefono_no_autorizado_en_prueba", 131047: "ventana_24h_cerrada", 132001: "plantilla_no_existe", 132000: "plantilla_parametros",
  132015: "plantilla_pausada", 132016: "plantilla_desactivada", 190: "token_no_valido", 10: "permiso_denegado", 200: "permiso_denegado", 130429: "limite_de_tasa", 80007: "limite_de_tasa", 131056: "demasiados_al_mismo_numero" };
const limpio = (s: string) => s.replace(/[\u0000-\u001f\u007f\n\t]/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 200) || "-";

export function whatsappDesdeEntorno(env: Entorno, fetchImpl: typeof fetch = fetch): Whatsapp | { motivo: string } {
  if (env("RESTAURANTE_WHATSAPP") === "apagado") return { motivo: "El envío por WhatsApp está apagado para Restaurantes." };
  if (env("FEL_WHATSAPP") !== "habilitado") return { motivo: "WhatsApp no está habilitado en el servidor." };
  const token = env("FEL_WHATSAPP_TOKEN") ?? "", numero = env("FEL_WHATSAPP_NUMERO_ID") ?? "", plantilla = env("FEL_WHATSAPP_PLANTILLA") ?? "", idioma = env("FEL_WHATSAPP_IDIOMA") || "es";
  if (!/^[A-Za-z0-9_\-]{40,1000}$/.test(token) || !/^[0-9]{5,30}$/.test(numero)) return { motivo: "Faltan los datos de WhatsApp en el servidor." };
  if (!/^[a-z0-9_]{1,512}$/.test(plantilla)) return { motivo: "Falta la plantilla aprobada de WhatsApp." };
  const prod = (env("FEL_WHATSAPP_AMBIENTE") ?? "PRUEBAS").toUpperCase() === "PRODUCCION";
  const lista = new Set((env("FEL_WHATSAPP_TELEFONOS") ?? "").split(",").map((t) => t.replace(/\D/g, "")).filter(Boolean).map((t) => t.length === 8 ? "502" + t : t));
  const base = `https://graph.facebook.com/v25.0/${numero}`;
  const llamar = async (ruta: string, body: BodyInit, json: boolean) => {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20_000);
    try {
      const r = await fetchImpl(`${base}/${ruta}`, { method: "POST", signal: ctl.signal, body, headers: { authorization: `Bearer ${token}`, "user-agent": "nexa-restaurantes/1", ...(json ? { "content-type": "application/json" } : {}) } });
      let j: Record<string, unknown> = {}; try { j = await r.json() as Record<string, unknown>; } catch { /* sin JSON */ }
      return { status: r.status, j };
    } finally { clearTimeout(t); }
  };
  const error = (status: number, j: Record<string, unknown>): ResultadoWa => {
    const code = Number(((j.error ?? {}) as { code?: unknown }).code), codigo = ERR[code] ?? (Number.isFinite(code) && code > 0 ? `meta_${code}` : `http_${status}`);
    return { estado: status === 429 || status >= 500 ? "fallido" : "rechazado", codigo };
  };
  return {
    async enviar(m) {
      if (!/^[1-9][0-9]{7,14}$/.test(m.telefono)) return { estado: "rechazado", codigo: "telefono_invalido" };
      if (!prod && !lista.has(m.telefono)) return { estado: "rechazado", codigo: "telefono_no_autorizado_en_prueba" };
      try {
        const f = new FormData(); f.append("messaging_product", "whatsapp"); f.append("type", "application/pdf");
        f.append("file", new Blob([m.pdf.contenido as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), m.pdf.nombre);
        const s = await llamar("media", f, false); if (s.status < 200 || s.status >= 300) return error(s.status, s.j);
        const id = typeof s.j.id === "string" && /^[0-9]{1,40}$/.test(s.j.id) ? s.j.id : null; if (!id) return { estado: "fallido", codigo: "media_sin_identificador" };
        const cuerpo = { messaging_product: "whatsapp", to: m.telefono, type: "template", template: { name: plantilla, language: { code: idioma }, components: [
          { type: "header", parameters: [{ type: "document", document: { id, filename: m.pdf.nombre } }] },
          { type: "body", parameters: m.parametros.map((p) => ({ type: "text", text: limpio(p) })) }] } };
        const e = await llamar("messages", JSON.stringify(cuerpo), true); if (e.status < 200 || e.status >= 300) return error(e.status, e.j);
        const mid = Array.isArray(e.j.messages) && typeof (e.j.messages[0] as { id?: unknown })?.id === "string" ? String((e.j.messages[0] as { id: string }).id).slice(0, 120) : "";
        return mid ? { estado: "aceptado", mensajeId: mid } : { estado: "fallido", codigo: "sin_identificador" };
      } catch { return { estado: "fallido", codigo: "red" }; }
    },
  };
}
