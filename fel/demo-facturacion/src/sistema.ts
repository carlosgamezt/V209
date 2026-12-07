// FUNCIÓN INTERNA DE SISTEMA (F4): el trabajo SIN persona (vencimiento de órdenes, revisión del bolsón, alertas de operaciones atascadas y verificaciones de saldos) corre con la credencial `nexa_sys`, que solo puede ejecutar `fel_sys_*`
// y no ve tablas. Se despliega como una función Edge SEPARADA de la de cara al usuario, que no recibe nunca esta credencial. Nada aquí llama a un proveedor fiscal ni envía correos.
import type { BdDemo } from "./bd.ts";
import { RUTA_FISCAL } from "./delegacion_manejador.ts";
import { RUTA_INVITAR } from "./auth_invitaciones.ts";

export interface ResultadoTick { ordenesVencidas: number; bolsonRevisado: number; operacionesPendientes: number; fallidasManuales: number; consumosIncoherentes: number; saldosInconsistentes: number; monederosInconsistentes: number;
  /** Solo con M-Z4 aplicada: consumo del correo de AUTENTICACIÓN (conteos, sin direcciones ni códigos) */ authCorreos?: { usados: number; tope: number; porcentaje: number; estado: "ok" | "alerta" | "bloqueado" } }
/** Monitoreo MÍNIMO de los procesos internos y de la certificación: del conteo del ciclo se deduce un estado y los motivos (de una lista cerrada, sin datos de empresas). Quien programa el `tick` alerta si el estado no es «ok». */
export type EstadoSalud = "ok" | "atencion" | "critico";
export const MOTIVOS_SALUD = ["integridad_de_saldos", "consumos_incoherentes", "operaciones_atascadas", "operaciones_muy_atascadas", "fallos_por_conciliar", "ordenes_vencidas", "correo_autenticacion"] as const;
export interface Salud { estado: EstadoSalud; motivos: (typeof MOTIVOS_SALUD)[number][] }
export function evaluarSalud(t: ResultadoTick): Salud {
  const crit: Salud["motivos"] = [], aten: Salud["motivos"] = [];
  if (t.saldosInconsistentes > 0 || t.monederosInconsistentes > 0) crit.push("integridad_de_saldos"); if (t.consumosIncoherentes > 0) crit.push("consumos_incoherentes");
  if (t.operacionesPendientes > 10) crit.push("operaciones_muy_atascadas"); else if (t.operacionesPendientes > 0) aten.push("operaciones_atascadas");
  if (t.fallidasManuales > 0) aten.push("fallos_por_conciliar"); if (t.ordenesVencidas > 0) aten.push("ordenes_vencidas");
  if (t.authCorreos && t.authCorreos.estado !== "ok") aten.push("correo_autenticacion");   // alerta al 80 % del tope diario o bloqueo al 100 %: la base no amplía nada solo; subir un tope es decisión del propietario
  return { estado: crit.length ? "critico" : aten.length ? "atencion" : "ok", motivos: [...crit, ...aten] };
}
const n = (x: unknown): number => (Array.isArray(x) ? x.length : typeof x === "number" ? x : x ? 1 : 0);
/** Consumo del correo de autenticación (M-Z4): solo conteos. Sin la función (M-Z4 no aplicada) o ante cualquier fallo, no aporta nada: el ciclo del sistema nunca depende de esto. */
async function authCorreosDe(sys: BdDemo): Promise<Pick<ResultadoTick, "authCorreos">> {
  try {
    const r = await sys.rpc("fel_sys_auth_correos_estado", {}) as Record<string, unknown> | null;
    if (r && typeof r === "object" && typeof r.usados === "number" && typeof r.tope === "number" && typeof r.porcentaje === "number" && (r.estado === "ok" || r.estado === "alerta" || r.estado === "bloqueado")) return { authCorreos: { usados: r.usados, tope: r.tope, porcentaje: r.porcentaje, estado: r.estado } };
  } catch { /* sin M-Z4 */ }
  return {};
}
/** Un ciclo del sistema. Solo cuenta y marca; las decisiones sobre cada operación siguen siendo de las personas autorizadas. */
export async function tickSistema(sys: BdDemo, o: { umbralMin?: number } = {}): Promise<ResultadoTick> {
  const u = o.umbralMin ?? 15;
  return {
    ordenesVencidas: n(await sys.rpc("fel_sys_ordenes_vencer", {})), bolsonRevisado: n(await sys.rpc("fel_sys_bolson_revisar", { p_umbral_min: u })),
    operacionesPendientes: n(await sys.rpc("fel_sys_operaciones_pendientes", { p_umbral_min: u })), fallidasManuales: n(await sys.rpc("fel_sys_fallidas_manuales_recientes", {})),
    consumosIncoherentes: n(await sys.rpc("fel_sys_consumos_incoherentes", {})), saldosInconsistentes: n(await sys.rpc("fel_sys_verificar_saldos", {})), monederosInconsistentes: n(await sys.rpc("fel_sys_verificar_monederos", {})),
    ...(await authCorreosDe(sys)),
  };
}
const igual = async (a: string, b: string) => { const h = async (x: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x))); const [x, y] = await Promise.all([h(a), h(b)]); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0; };
/** Manejador HTTP de la función de sistema: `POST /tick` con el secreto compartido y, si se activa, `POST /api/agente/v1/<operación>` con firma de agente; nada más (cabecera `x-nexa-sys-secreto`); sin secreto configurado no responde nada. */
/** Ruta del protocolo del agente local (anclada; con o sin el prefijo de la función). Se autentica con la FIRMA Ed25519 del agente (verificada en el plano de control), no con el secreto compartido. */
const RUTA_AGENTE = /^(?:\/functions\/v1)?(?:\/nexa-sys)?\/api\/agente\/v1\/(?:vincular|latido|reclamar|progreso|vista_previa|resultado)$/;
/** Ruta del webhook de entrega del correo (Resend; anclada, con o sin el prefijo de la función). Se autentica con la FIRMA del proveedor (Svix, verificada en `manejarWebhookResend`), no con el secreto de sistema. Vive AQUÍ porque `fel_sys_correo_entrega` solo la ejecuta `nexa_sys`: la función de cara al usuario no tiene esa credencial ni el secreto de firma. */
export const RUTA_WEBHOOK_CORREO = /^(?:\/functions\/v1)?(?:\/nexa-sys)?\/api\/correo\/webhook\/resend$/;
/** Ruta del webhook de estados de WhatsApp (Meta). Se autentica con la FIRMA de Meta (X-Hub-Signature-256) en `manejarWebhookMeta`; GET = verificación de la suscripción. */
export const RUTA_WEBHOOK_WHATSAPP = /^(?:\/functions\/v1)?(?:\/nexa-sys)?\/api\/whatsapp\/webhook\/meta$/;
export function crearManejadorSistema(o: { sys: () => BdDemo; secreto: string | undefined; /** ROTACIÓN sin interrupción: durante la ventana de cambio se acepta también el secreto anterior; luego se retira. */ secretoAnterior?: string; /** W6 · invitaciones de usuarios con la API de administración de Supabase Auth (APAGADO por defecto). */ invitaciones?: (req: Request) => Promise<Response>; /** Correo · webhook de entrega/rebote de Resend (firma Svix; secreto de firma solo aquí): si no se entrega, la ruta no existe */ correoWebhook?: (req: Request) => Promise<Response>; /** WhatsApp · webhook de estados de Meta (firma X-Hub-Signature-256; secreto solo aquí): si no se entrega, la ruta no existe */ whatsappWebhook?: (req: Request) => Promise<Response>; /** plano de control del agente (W5): si no se entrega, esas rutas no existen */ agente?: (req: Request) => Promise<Response>; /** delegación de pasos fiscales (W5): se autentica con el JWT de la persona, no con el secreto; si no se entrega, la ruta no existe */ fiscal?: (req: Request) => Promise<Response>;
  /** NEXA CORE (FEL_CORE=1, apagado por omisión): un ciclo del trabajador de CORE (aprovisionar, vincular, verificar y limpiar sesiones). Devuelve SOLO conteos; si no se entrega, el `tick` no cambia ni su respuesta. */ core?: () => Promise<Record<string, number | string>> }): (req: Request) => Promise<Response> {
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  return async (req) => {
    const url = new URL(req.url);
    if (o.agente && RUTA_AGENTE.test(url.pathname)) return await o.agente(req);   // el agente NO usa el secreto de sistema: cada petición va firmada y la valida el plano de control
    if (o.invitaciones && RUTA_INVITAR.test(url.pathname)) return await o.invitaciones(req);   // W6: invitaciones de usuarios (llave de administración de Auth solo aquí); se autentica con el JWT de quien invita
    if (o.whatsappWebhook && RUTA_WEBHOOK_WHATSAPP.test(url.pathname)) return await o.whatsappWebhook(req);   // WhatsApp: los estados (enviado, entregado, leído) los confirma Meta con su firma
    if (o.correoWebhook && RUTA_WEBHOOK_CORREO.test(url.pathname)) return await o.correoWebhook(req);   // Correo: el estado de ENTREGA lo confirma Resend con su firma; sin firma válida no llega a la base (ni usa el secreto de sistema)
    if (o.fiscal && RUTA_FISCAL.test(url.pathname)) return await o.fiscal(req);   // la delegación NO usa el secreto de sistema: cada petición lleva el JWT de la persona y se verifica
    if (!o.secreto || o.secreto.length < 24) return json({ codigo: "no_configurado" }, 503);
    if (req.method !== "POST" || !/^(?:\/functions\/v1)?(?:\/nexa-sys)?\/tick$/.test(url.pathname)) return json({ codigo: "no_encontrado" }, 404);   // ruta ANCLADA: ni `/x/tick` ni `/tick/x`; solo POST
    const presentado = req.headers.get("x-nexa-sys-secreto") ?? "";
    const valido = (await igual(presentado, o.secreto)) || (!!o.secretoAnterior && o.secretoAnterior.length >= 24 && (await igual(presentado, o.secretoAnterior)));   // ambas comparaciones se evalúan en tiempo constante
    if (!valido) return json({ codigo: "no_autorizado" }, 401);
    try { const t = await tickSistema(o.sys()); const c = o.core ? await o.core().catch(() => ({ estado: "error" })) : undefined; return json({ ...t, salud: evaluarSalud(t), ...(c ? { core: c } : {}) }); } catch { return json({ codigo: "error" }, 500); }   // sin detalles: nunca cadenas de conexión ni mensajes de la base
  };
}
