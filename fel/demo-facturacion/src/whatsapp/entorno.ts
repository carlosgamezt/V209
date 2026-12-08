// Configuración de WhatsApp de NEXA FEL desde el ENTORNO DEL SERVIDOR (nunca del navegador). Falla CERRADO: cualquier variable ausente o incoherente deja WhatsApp apagado y explica por qué SIN mostrar valores.
//   FEL_WHATSAPP=habilitado | simulado    «habilitado» envía de verdad por la Cloud API de Meta; «simulado» no saca nada a la red. Ausente = sin WhatsApp (interruptor de apagado).
//   FEL_WHATSAPP_TOKEN                     SECRETO: token permanente de un usuario del sistema de Meta Business. Solo con «habilitado». No se registra ni se devuelve jamás.
//   FEL_WHATSAPP_NUMERO_ID                 identificador del número que envía (Phone Number ID; no es secreto).
//   FEL_WHATSAPP_AMBIENTE                  PRUEBAS (por defecto) | PRODUCCION. En PRUEBAS solo se envía a FEL_WHATSAPP_TELEFONOS.
//   FEL_WHATSAPP_TELEFONOS                 lista cerrada de teléfonos de prueba, separados por coma (8 dígitos = Guatemala, o con código de país). Obligatoria en PRUEBAS con «habilitado».
//   FEL_WHATSAPP_PLANTILLA / _IDIOMA       plantilla aprobada (Utilidad) con el PDF de encabezado y 5 parámetros, y su idioma (por defecto «es»). Sin plantilla: documento libre (solo si el cliente escribió en las últimas 24 h).
//   FEL_WHATSAPP_PLANTILLA_RECIBO / _NOTA_CREDITO / _NOTA_DEBITO / _ANULACION   plantillas aprobadas de recibo, nota de crédito y aviso de anulación (mismo idioma y mismos 5 parámetros). Sin la de anulación no se avisa al anular.
//   FEL_WHATSAPP_TOPE_DIARIO               máximo de envíos por empresa y por día con «habilitado» (1–5000; por defecto 50).
//   FEL_WHATSAPP_AUTOMATICO=habilitado     ofrece la casilla «Enviar por WhatsApp» al certificar. APAGADO por defecto.
import type { BdDemo } from "../bd.ts";
import { MetaWhatsApp, WhatsAppSimulado, type ProveedorWhatsApp } from "./proveedor.ts";
import { normalizarTelefono, ServicioWhatsApp, type ConfigWhatsApp } from "./servicio.ts";

export type Entorno = (k: string) => string | undefined;
export function listaTelefonos(texto: string | undefined): ((t: string) => boolean) | null {
  const items = (texto ?? "").split(",").map((x) => x.trim()).filter(Boolean); if (!items.length || items.length > 50) return null;
  const s = new Set<string>(); for (const x of items) { const t = normalizarTelefono(x); if (!t) return null; s.add(t); }
  return (t) => s.has(t);
}
/** El servicio de WhatsApp, o el motivo (sin valores) por el que está apagado. `programar` = EdgeRuntime.waitUntil en la nube. */
export function crearWhatsAppDesdeEntorno(env: Entorno, bd: BdDemo, o: { fetchImpl?: typeof fetch; proveedor?: ProveedorWhatsApp; limites?: { empresa: number; persona: number }; programar?: (p: Promise<unknown>) => void } = {}): { servicio?: ServicioWhatsApp; motivo: string } {
  const modo = env("FEL_WHATSAPP"); if (modo !== "habilitado" && modo !== "simulado") return { motivo: "WhatsApp apagado (FEL_WHATSAPP)." };
  const ambiente = (env("FEL_WHATSAPP_AMBIENTE") ?? "PRUEBAS").toUpperCase(); if (ambiente !== "PRUEBAS" && ambiente !== "PRODUCCION") return { motivo: "FEL_WHATSAPP_AMBIENTE debe ser PRUEBAS o PRODUCCION." };
  const automatico = env("FEL_WHATSAPP_AUTOMATICO") === "habilitado";
  const nombre = env("FEL_WHATSAPP_PLANTILLA"), idioma = env("FEL_WHATSAPP_IDIOMA") || "es";
  if (nombre && (!/^[a-z0-9_]{1,512}$/.test(nombre) || !/^[a-z]{2}(_[A-Z]{2})?$/.test(idioma))) return { motivo: "FEL_WHATSAPP_PLANTILLA o FEL_WHATSAPP_IDIOMA no tienen un formato válido." };
  const plantilla = nombre ? { nombre, idioma } : undefined;
  const plantillas: NonNullable<ConfigWhatsApp["plantillas"]> = {};
  for (const [k, v] of [["recibo", "FEL_WHATSAPP_PLANTILLA_RECIBO"], ["nota_credito", "FEL_WHATSAPP_PLANTILLA_NOTA_CREDITO"], ["nota_debito", "FEL_WHATSAPP_PLANTILLA_NOTA_DEBITO"], ["anulacion", "FEL_WHATSAPP_PLANTILLA_ANULACION"]] as const) {
    const n = env(v); if (!n) continue; if (!/^[a-z0-9_]{1,512}$/.test(n)) return { motivo: `${v} no tiene un formato válido.` }; plantillas[k] = { nombre: n, idioma };
  }
  if (modo === "simulado") return { servicio: new ServicioWhatsApp(bd, o.proveedor ?? new WhatsAppSimulado(), { telefonoPermitido: () => true, plantilla, plantillas, automatico, ambiente: "PRUEBAS", limites: o.limites, programar: o.programar }), motivo: "WhatsApp SIMULADO: no se envía nada real." };
  const permitido = ambiente === "PRODUCCION" ? () => true : listaTelefonos(env("FEL_WHATSAPP_TELEFONOS"));
  if (!permitido) return { motivo: "FEL_WHATSAPP_TELEFONOS falta o tiene un teléfono no válido: en PRUEBAS sin lista no se envía nada." };
  const tope = env("FEL_WHATSAPP_TOPE_DIARIO") ? Number(env("FEL_WHATSAPP_TOPE_DIARIO")) : 50; if (!Number.isInteger(tope) || tope < 1 || tope > 5000) return { motivo: "FEL_WHATSAPP_TOPE_DIARIO debe ser un entero entre 1 y 5000." };
  const token = env("FEL_WHATSAPP_TOKEN"), numeroId = env("FEL_WHATSAPP_NUMERO_ID"); if (!token || !numeroId) return { motivo: "Faltan FEL_WHATSAPP_TOKEN o FEL_WHATSAPP_NUMERO_ID." };
  let proveedor: ProveedorWhatsApp; try { proveedor = o.proveedor ?? new MetaWhatsApp({ token, numeroId, fetchImpl: o.fetchImpl }); } catch { return { motivo: "FEL_WHATSAPP_TOKEN o FEL_WHATSAPP_NUMERO_ID no tienen el formato esperado." }; }
  return { servicio: new ServicioWhatsApp(bd, proveedor, { telefonoPermitido: permitido, plantilla, plantillas, automatico, ambiente, limites: o.limites, topeDiario: tope, programar: o.programar }), motivo: `WhatsApp habilitado por Meta (${ambiente === "PRODUCCION" ? "producción" : "pruebas: solo teléfonos autorizados"}).` };
}
