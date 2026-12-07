// Servicio de envío de facturas certificadas por WhatsApp (manual, reenvío y automático tras certificar). Mismas reglas que el correo propio (src/correo/servicio.ts), comprobadas EN EL SERVIDOR:
//   · solo una factura CERTIFICADA con su PDF íntegro (hash comprobado); la factura se busca SIEMPRE por (id, empresa de la sesión);
//   · permisos `whatsapp.enviar` / `whatsapp.reenviar` (el automático lo decide la configuración y la casilla de quien certifica);
//   · en PRUEBAS solo a teléfonos de una lista cerrada; sin lista no sale nada;
//   · duplicados: la misma clave no envía dos veces y un segundo envío al mismo teléfono exige el REENVÍO (índice único en la base); tope de 5 reenvíos por factura al día;
//   · límites por minuto (empresa y persona) y tope diario por empresa;
//   · el resultado se guarda ANTES y DESPUÉS de hablar con Meta; el PDF no se copia; la auditoría lleva el teléfono enmascarado, nunca el contenido ni el token.
// SEGUNDO PLANO: `enviarEnSegundoPlano` no espera a Meta: la certificación responde y el envío sigue (waitUntil en la nube). Un fallo de WhatsApp nunca afecta la certificación.
import type { BdDemo } from "../bd.ts";
import { LimiteTasaPg } from "../limite_pg.ts";
import { acotarBd } from "../acceso_bd.ts";
import { TABLAS_SERVICIO } from "../../../proveedores/src/acceso_directo.ts";
import { formatoQuetzales } from "../correo/servicio.ts";
import { RE_TELEFONO, type MensajeWhatsApp, type ProveedorWhatsApp, type ResultadoWhatsApp } from "./proveedor.ts";

type Obj = Record<string, unknown>;
export class ErrorWhatsApp extends Error { constructor(public status: number, public codigo: string, mensaje: string) { super(mensaje); } }

export const MAX_REENVIOS_POR_DOCUMENTO_DIA = 5;
export const LIMITE_EMPRESA_POR_MIN = 30, LIMITE_PERSONA_POR_MIN = 10;
export const CODIGO_PAIS = "502";

/** Teléfono escrito por una persona → E.164 sin «+». 8 dígitos = Guatemala (+502). Devuelve null si no es válido. */
export function normalizarTelefono(v: unknown, pais = CODIGO_PAIS): string | null {
  let s = String(v ?? "").trim(); if (!s || s.length > 30 || /[^0-9+\s().-]/.test(s)) return null;
  s = s.replace(/[\s().-]/g, ""); if (s.startsWith("+")) s = s.slice(1); else if (s.startsWith("00")) s = s.slice(2); else if (s.length === 8) s = pais + s;
  return RE_TELEFONO.test(s) ? s : null;
}
/** 50255551234 → +502 •••• 1234 (auditoría y pantallas de otras personas). */
export const enmascararTelefono = (t: string) => `+${t.slice(0, t.length - 8)} •••• ${t.slice(-4)}`;
/** 50255551234 → +502 5555 1234 */
export const telefonoLegible = (t: string) => t.length === 11 && t.startsWith("502") ? `+502 ${t.slice(3, 7)} ${t.slice(7)}` : `+${t}`;

export interface ConfigWhatsApp {
  /** ¿Puede recibir este teléfono? En pruebas es una lista cerrada. */
  telefonoPermitido: (telefono: string) => boolean;
  /** Plantilla aprobada (Utilidad) con el PDF como encabezado y 5 parámetros: cliente, emisor, serie, número, total. Sin ella: documento libre (solo dentro de la ventana de 24 h). */
  plantilla?: { nombre: string; idioma: string };
  /** Envío automático tras certificar (además de la casilla de quien certifica). */
  automatico: boolean;
  ambiente: "PRUEBAS" | "PRODUCCION";
  limites?: { empresa: number; persona: number };
  topeDiario?: number;
  /** Mantiene vivo el envío en segundo plano (EdgeRuntime.waitUntil en la nube). Sin él, la promesa sigue sola. */
  programar?: (p: Promise<unknown>) => void;
}
export interface CtxWhatsApp { empresaId: string; actorId: string; permisos: string[] }
export interface PeticionWhatsApp { documentoId: string; telefono?: string; clave: string; reenvio?: boolean; origen?: "manual" | "automatico" }
export interface EnvioWhatsAppPublico { id: string; telefono: string; origen: string; estado: string; proveedor: string; error_codigo: string | null; creado_en: string; resuelto_en: string | null; estado_en: string | null }

const ESTADOS_NO_ENVIABLES: Record<string, string> = {
  ninguno: "La factura todavía no está certificada.", pendiente_certificacion: "La factura está pendiente de certificación.", por_verificar: "La certificación de la factura está por verificar.",
  rechazado: "La factura fue rechazada por el certificador.", anulado: "La factura está anulada: no se envía.", anulacion_solicitada: "La factura tiene una anulación solicitada: no se envía.",
};
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const aBytes = (v: unknown): Uint8Array<ArrayBuffer> => v instanceof Uint8Array ? new Uint8Array(v) : new Uint8Array(0);
const ISO = (v: unknown) => v instanceof Date ? v.toISOString() : v == null ? null : String(v);
const COLS = "id, telefono, origen, estado, proveedor, error_codigo, creado_en, resuelto_en, estado_en";
/** Texto de un parámetro de plantilla: una línea, sin espacios repetidos, máximo 60 caracteres. */
const param = (v: unknown, defecto: string) => { const t = String(v ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 60); return t || defecto; };

export class ServicioWhatsApp {
  readonly #limEmpresa: LimiteTasaPg; readonly #limPersona: LimiteTasaPg; readonly #limDia: LimiteTasaPg | null;
  private bd: BdDemo;
  constructor(bd: BdDemo, private proveedor: ProveedorWhatsApp, private cfg: ConfigWhatsApp) {
    this.bd = acotarBd(bd, TABLAS_SERVICIO, "servicio de WhatsApp");   // solo su tabla propia; lo demás por fel_sys_*
    this.#limEmpresa = new LimiteTasaPg(bd, cfg.limites?.empresa ?? LIMITE_EMPRESA_POR_MIN, 60_000); this.#limPersona = new LimiteTasaPg(bd, cfg.limites?.persona ?? LIMITE_PERSONA_POR_MIN, 60_000);
    this.#limDia = cfg.topeDiario ? new LimiteTasaPg(bd, cfg.topeDiario, 86_400_000) : null;
  }
  get proveedorNombre() { return this.proveedor.nombre; }
  get automatico() { return this.cfg.automatico; }
  get ambiente() { return this.cfg.ambiente; }
  /** ¿Existe la tabla del historial? Sin la migración el módulo queda no disponible, sin errores. Se recuerda solo el «sí» (una consulta por instancia). */
  #hay = false;
  async disponible(): Promise<boolean> { if (this.#hay) return true; const [r] = await this.bd.filas<{ t: string | null }>("select to_regclass('public.envios_whatsapp')::text as t"); return this.#hay = !!r?.t; }

  async historial(ctx: CtxWhatsApp, documentoId: string): Promise<EnvioWhatsAppPublico[]> {
    if (!ctx.permisos.includes("whatsapp.ver")) throw new ErrorWhatsApp(403, "no_autorizado", "No tienes permiso para ver los envíos por WhatsApp.");
    const filas = await this.bd.filas<Obj>(`select ${COLS} from public.envios_whatsapp where empresa_id = $1 and documento_id = $2 order by creado_en desc, id limit 20`, [ctx.empresaId, documentoId]);
    return filas.map((f) => this.#publico(f));
  }

  /** Envío AUTOMÁTICO tras certificar, sin esperar a Meta. Nunca lanza: cualquier problema queda en el historial o en la auditoría. */
  enviarEnSegundoPlano(ctx: CtxWhatsApp, p: PeticionWhatsApp): void {
    const tarea = this.enviar(ctx, { ...p, origen: "automatico" }).catch(async (e) => {
      try { await this.bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: "whatsapp.no_enviado", p_entidad: "documento", p_entidad_id: p.documentoId, p_origen: "fel-whatsapp", p_datos: { codigo: e instanceof ErrorWhatsApp ? e.codigo : "error_interno" } }); } catch { /* sin auditoría no se tumba nada */ }
    });
    if (this.cfg.programar) this.cfg.programar(tarea);
  }

  async enviar(ctx: CtxWhatsApp, p: PeticionWhatsApp): Promise<{ envio: EnvioWhatsAppPublico; repetido: boolean }> {
    const origen = p.origen ?? "manual", reenvio = !!p.reenvio;
    if (!(await this.disponible())) throw new ErrorWhatsApp(503, "whatsapp_no_disponible", "El envío por WhatsApp no está disponible en esta base de datos.");
    // 1) permisos (antes de tocar nada)
    if (origen === "manual" && !ctx.permisos.includes(reenvio ? "whatsapp.reenviar" : "whatsapp.enviar")) throw new ErrorWhatsApp(403, "no_autorizado", reenvio ? "No tienes permiso para reenviar facturas por WhatsApp." : "No tienes permiso para enviar facturas por WhatsApp.");
    if (origen === "automatico" && !this.cfg.automatico) throw new ErrorWhatsApp(409, "automatico_apagado", "El envío automático por WhatsApp está apagado.");
    if (typeof p.clave !== "string" || p.clave.length < 8 || p.clave.length > 120 || !/^[A-Za-z0-9_.:-]+$/.test(p.clave)) throw new ErrorWhatsApp(400, "entrada_invalida", "Falta la clave de la solicitud.");
    // 2) límites de frecuencia
    const le = await this.#limEmpresa.permitir(`wa:e:${ctx.empresaId}`), lp = await this.#limPersona.permitir(`wa:p:${ctx.actorId}`);
    if (!le.ok || !lp.ok) throw new ErrorWhatsApp(429, "demasiados_envios", `Demasiados envíos seguidos. Intenta de nuevo en ${Math.max(le.reintentarEnS, lp.reintentarEnS)} s.`);
    // 3) la factura, SIEMPRE de la empresa de la sesión
    const d = await this.bd.rpc("fel_sys_doc_whatsapp", { p_empresa: ctx.empresaId, p_doc: p.documentoId }) as Obj | null;
    if (!d) throw new ErrorWhatsApp(404, "no_encontrado", "Documento no encontrado.");
    if (d.estado_fiscal !== "certificado") throw new ErrorWhatsApp(409, "no_certificada", ESTADOS_NO_ENVIABLES[String(d.estado_fiscal)] ?? "La factura no está certificada.");
    const opId = await this.bd.rpc("fel_sys_op_certificada", { p_empresa: ctx.empresaId, p_doc: p.documentoId }) as string | null;
    if (!opId) throw new ErrorWhatsApp(409, "sin_certificacion", "La factura no tiene una certificación confirmada.");
    // 4) teléfono: el escrito o el guardado del cliente
    const crudo = p.telefono ?? d.cliente_telefono; if (!crudo) throw new ErrorWhatsApp(400, "sin_telefono", "El cliente no tiene teléfono: escribe uno para enviar la factura por WhatsApp.");
    const telefono = normalizarTelefono(crudo); if (!telefono) throw new ErrorWhatsApp(400, "telefono_invalido", "El teléfono no es válido. Escribe los 8 dígitos (Guatemala) o el número con su código de país.");
    if (!this.cfg.telefonoPermitido(telefono)) throw new ErrorWhatsApp(403, "telefono_no_autorizado", "En pruebas solo se puede enviar a los teléfonos autorizados.");
    // 5) solicitud repetida (misma clave): no se envía otra vez
    let [previa] = await this.bd.filas<Obj>(`select ${COLS}, documento_id, clave_idempotencia from public.envios_whatsapp where empresa_id = $1 and clave_idempotencia = $2`, [ctx.empresaId, p.clave]);
    if (previa && (previa.documento_id !== p.documentoId || previa.telefono !== telefono)) throw new ErrorWhatsApp(409, "clave_en_uso", "Esa clave ya se usó para otro envío.");
    if (previa && previa.estado !== "fallido") return { envio: this.#publico(previa), repetido: true };
    // 6) reenvío: exige un envío previo aceptado y tiene tope diario por factura
    if (reenvio) {
      const [{ n: ok }] = await this.bd.filas<{ n: number }>("select count(*)::int as n from public.envios_whatsapp where empresa_id = $1 and documento_id = $2 and estado in ('aceptado','enviado','entregado','leido','no_entregado','rechazado')", [ctx.empresaId, p.documentoId]);
      if (!ok) throw new ErrorWhatsApp(409, "sin_envio_previo", "Esta factura todavía no se ha enviado: usa «Enviar por WhatsApp».");
      const [{ n: hoy }] = await this.bd.filas<{ n: number }>("select count(*)::int as n from public.envios_whatsapp where empresa_id = $1 and documento_id = $2 and origen = 'reenvio' and creado_en > now() - interval '24 hours'", [ctx.empresaId, p.documentoId]);
      if (hoy >= MAX_REENVIOS_POR_DOCUMENTO_DIA) throw new ErrorWhatsApp(429, "limite_reenvios", `Se alcanzó el máximo de ${MAX_REENVIOS_POR_DOCUMENTO_DIA} reenvíos por factura en 24 horas.`);
    }
    // 7) el PDF de ESA certificación, íntegro
    const arts = await this.bd.rpc("fel_sys_artefactos_op", { p_empresa: ctx.empresaId, p_doc: p.documentoId, p_op: opId }) as Obj[];
    const a = (arts ?? []).find((x) => x.tipo === "pdf"); if (!a) throw new ErrorWhatsApp(409, "sin_pdf", "La factura no tiene el PDF certificado guardado.");
    const pdf = aBytes(a.contenido); if (!pdf.length || hex(await crypto.subtle.digest("SHA-256", pdf)) !== a.sha256) throw new ErrorWhatsApp(409, "pdf_alterado", "El PDF certificado no coincide con su huella: no se envía.");
    // 7b) tope diario (solo cuenta lo que llegaría a Meta)
    if (this.#limDia) { const x = await this.#limDia.permitir(`wa:d:${ctx.empresaId}`); if (!x.ok) throw new ErrorWhatsApp(429, "tope_diario", `Se alcanzó el tope diario de envíos por WhatsApp (${this.cfg.topeDiario}).`); }
    // 8) la solicitud se registra ANTES de hablar con Meta (o se retoma el intento fallido de la misma clave)
    let envioId: string;
    if (previa) { await this.bd.ejecutar("update public.envios_whatsapp set estado = 'solicitado', error_codigo = null, resuelto_en = null where id = $1 and empresa_id = $2", [previa.id, ctx.empresaId]); envioId = String(previa.id); }
    else {
      const ins = await this.bd.filas<{ id: string }>(`insert into public.envios_whatsapp (empresa_id, documento_id, operacion_id, telefono, origen, proveedor, clave_idempotencia, solicitado_por)
        values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing returning id`, [ctx.empresaId, p.documentoId, opId, telefono, reenvio ? "reenvio" : origen, this.proveedor.nombre, p.clave, origen === "automatico" ? null : ctx.actorId]);
      if (!ins[0]) {
        const [igual] = await this.bd.filas<Obj>(`select ${COLS} from public.envios_whatsapp where empresa_id = $1 and clave_idempotencia = $2`, [ctx.empresaId, p.clave]);
        if (igual) return { envio: this.#publico(igual), repetido: true };
        throw new ErrorWhatsApp(409, "ya_enviado", "Esta factura ya se envió a ese teléfono. Si quieres enviarla otra vez, usa «Reenviar».");
      }
      envioId = ins[0].id;
    }
    // 9) el mensaje: plantilla aprobada (cliente, emisor, serie, número, total) con el PDF de encabezado
    const emisor = param(d.nombre_comercial || d.razon_social, "su proveedor"), serie = param(d.serie, "—"), numero = param(d.numero_fiscal, "—"), total = formatoQuetzales(d.total, String(d.moneda ?? "GTQ"));
    const cliente = param(d.cliente_nombre, "cliente"), prueba = this.cfg.ambiente !== "PRODUCCION";
    const nombrePdf = `Factura_${serie}-${numero}${prueba ? "_PRUEBA" : ""}.pdf`.replace(/[^A-Za-z0-9._-]/g, "_");
    const msg: MensajeWhatsApp = { telefono, pdf: { nombre: nombrePdf, contenido: pdf }, clave: `${ctx.empresaId}:${String(previa?.clave_idempotencia ?? p.clave)}`,
      ...(this.cfg.plantilla ? { plantilla: { ...this.cfg.plantilla, parametros: [cliente, emisor, serie, numero, total] } } : {}),
      leyenda: `Hola ${cliente}, gracias por su compra en ${emisor}. Adjuntamos su factura electrónica serie ${serie} número ${numero}, por ${total}.${prueba ? " DOCUMENTO DE PRUEBA, SIN VALOR FISCAL." : ""}` };
    let res: ResultadoWhatsApp; try { res = await this.proveedor.enviar(msg); } catch { res = { estado: "fallido", codigo: "error_interno" }; }
    // 10) resultado y auditoría (sin contenido ni token)
    await this.bd.ejecutar("update public.envios_whatsapp set estado = $3, proveedor_mensaje_id = $4, error_codigo = $5, resuelto_en = now() where id = $1 and empresa_id = $2",
      [envioId, ctx.empresaId, res.estado, res.estado === "aceptado" ? res.mensajeId : null, res.estado === "aceptado" ? null : res.codigo]);
    try { await this.bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: `whatsapp.${res.estado}`, p_entidad: "documento", p_entidad_id: p.documentoId, p_origen: "fel-whatsapp", p_datos: { envio: envioId, origen: reenvio ? "reenvio" : origen, proveedor: this.proveedor.nombre, telefono: enmascararTelefono(telefono), ...(res.estado === "aceptado" ? {} : { codigo: res.codigo }) } }); } catch { /* la auditoría no oculta el resultado */ }
    const [fin] = await this.bd.filas<Obj>(`select ${COLS} from public.envios_whatsapp where id = $1 and empresa_id = $2`, [envioId, ctx.empresaId]);
    return { envio: this.#publico(fin), repetido: false };
  }

  #publico(f: Obj): EnvioWhatsAppPublico {
    return { id: String(f.id), telefono: String(f.telefono), origen: String(f.origen), estado: String(f.estado), proveedor: String(f.proveedor), error_codigo: f.error_codigo ? String(f.error_codigo) : null, creado_en: ISO(f.creado_en)!, resuelto_en: ISO(f.resuelto_en), estado_en: ISO(f.estado_en) };
  }
}
