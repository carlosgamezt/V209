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
  /** Plantillas por TIPO de documento (Carlos, 8-dic). Las facturas usan `plantilla`. Un tipo sin plantilla propia sale como documento libre (ventana de 24 h), nunca con el texto de otro tipo. */
  plantillas?: Partial<Record<"recibo" | "nota_credito" | "nota_debito" | "anulacion", { nombre: string; idioma: string }>>;
  /** Envío automático tras certificar (además de la casilla de quien certifica). */
  automatico: boolean;
  ambiente: "PRUEBAS" | "PRODUCCION";
  limites?: { empresa: number; persona: number };
  topeDiario?: number;
  /** Mantiene vivo el envío en segundo plano (EdgeRuntime.waitUntil en la nube). Sin él, la promesa sigue sola. */
  programar?: (p: Promise<unknown>) => void;
}
export interface CtxWhatsApp { empresaId: string; actorId: string; permisos: string[] }
export interface PeticionWhatsApp { documentoId: string; telefono?: string; clave: string; reenvio?: boolean; origen?: "manual" | "automatico" | "anulacion"; /** El PDF con formato de NEXA (carta), armado por el servidor en el momento; con él se envía la identidad de NEXA y no el PDF del certificador. Nunca viene del navegador. */ pdfNexa?: () => Promise<Uint8Array> }
export interface EnvioWhatsAppPublico { id: string; telefono: string; origen: string; estado: string; proveedor: string; error_codigo: string | null; creado_en: string; resuelto_en: string | null; estado_en: string | null; enviado_en?: string | null; entregado_en?: string | null; leido_en?: string | null }

const ESTADOS_NO_ENVIABLES: Record<string, string> = {
  ninguno: "La factura todavía no está certificada.", pendiente_certificacion: "La factura está pendiente de certificación.", por_verificar: "La certificación de la factura está por verificar.",
  rechazado: "La factura fue rechazada por el certificador.", anulado: "La factura está anulada: no se envía.", anulacion_solicitada: "La factura tiene una anulación solicitada: no se envía.",
};
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const ISO = (v: unknown) => v instanceof Date ? v.toISOString() : v == null ? null : String(v);
/** Texto de un parámetro de plantilla: una línea, sin espacios repetidos, máximo 60 caracteres. */
const param = (v: unknown, defecto: string) => { const t = String(v ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 60); return t || defecto; };

type ClaseWa = "factura" | "recibo" | "nota_credito" | "nota_debito" | "anulacion";
const claseDe = (tipo: unknown, origen: string): ClaseWa => origen === "anulacion" ? "anulacion" : tipo === "RECI" ? "recibo" : tipo === "NCRE" ? "nota_credito" : tipo === "NDEB" ? "nota_debito" : "factura";
/** Texto del documento libre (sin plantilla): el mismo de cada plantilla aprobada. */
const LEYENDA: Record<ClaseWa, (c: string, e: string, s: string, n: string, t: string) => string> = {
  factura: (c, e, s, n, t) => `Hola ${c}, gracias por su compra en ${e}. Adjuntamos su factura electrónica serie ${s} número ${n}, por ${t}. Conserve este documento para sus registros.`,
  recibo: (c, e, s, n, t) => `Hola ${c}, gracias por su pago en ${e}. Adjuntamos su recibo electrónico serie ${s} número ${n}, por ${t}. Conserve este documento para sus registros.`,
  nota_credito: (c, e, s, n, t) => `Hola ${c}, ${e} emitió una nota de crédito a su favor, serie ${s} número ${n}, por ${t}. Adjuntamos el documento para sus registros.`,
  nota_debito: (c, e, s, n, t) => `Hola ${c}, ${e} emitió una nota de débito, serie ${s} número ${n}, por ${t}. Adjuntamos el documento para sus registros.`,
  anulacion: (c, e, s, n, t) => `Hola ${c}, le informamos que ${e} anuló la factura serie ${s} número ${n}, por ${t}. Adjuntamos el documento anulado para sus registros.`,
};
const NOMBRE_PDF: Record<ClaseWa, string> = { factura: "FACTURA-NEXA", recibo: "RECIBO-NEXA", nota_credito: "NOTA-CREDITO-NEXA", nota_debito: "NOTA-DEBITO-NEXA", anulacion: "FACTURA-ANULADA-NEXA" };   // igual que la descarga de «PDF de NEXA» (Carlos, 8-dic)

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
    const filas = await this.bd.rpc("fel_sys_whatsapp_historial", { p_empresa: ctx.empresaId, p_doc: documentoId }) as Obj[] | null;
    return (filas ?? []).map((f) => this.#publico(f));
  }

  /** Envío AUTOMÁTICO tras certificar, sin esperar a Meta. Nunca lanza: cualquier problema queda en el historial o en la auditoría. */
  enviarEnSegundoPlano(ctx: CtxWhatsApp, p: PeticionWhatsApp): void {
    const tarea = this.enviar(ctx, { ...p, origen: "automatico" }).catch(async (e) => {
      try { await this.bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: "whatsapp.no_enviado", p_entidad: "documento", p_entidad_id: p.documentoId, p_origen: "fel-whatsapp", p_datos: { codigo: e instanceof ErrorWhatsApp ? e.codigo : "error_interno" } }); } catch { /* sin auditoría no se tumba nada */ }
    });
    if (this.cfg.programar) this.cfg.programar(tarea);
  }

  /** Tras ANULAR: avisa a cada teléfono al que ya salió el documento (una vez por teléfono). En segundo plano y sin lanzar; sin envíos previos o sin plantilla no hace nada. */
  avisarAnulacion(ctx: CtxWhatsApp, documentoId: string, pdfNexa?: () => Promise<Uint8Array>): void {
    if (!this.cfg.plantillas?.anulacion) return;
    const tarea = (async () => {
      if (!(await this.disponible())) return;
      const filas = await this.bd.rpc("fel_sys_whatsapp_historial", { p_empresa: ctx.empresaId, p_doc: documentoId }) as Obj[] | null;
      const tels = [...new Set((filas ?? []).filter((f) => f.origen !== "anulacion" && ["aceptado", "enviado", "entregado", "leido"].includes(String(f.estado))).map((f) => String(f.telefono)))];
      for (const t of tels) {
        try { await this.enviar(ctx, { documentoId, telefono: t, clave: `anul:${documentoId}:${t}`, origen: "anulacion", pdfNexa }); }
        catch (e) { try { await this.bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: "whatsapp.no_enviado", p_entidad: "documento", p_entidad_id: documentoId, p_origen: "fel-whatsapp", p_datos: { origen: "anulacion", codigo: e instanceof ErrorWhatsApp ? e.codigo : "error_interno" } }); } catch { /* nada */ } }
      }
    })().catch(() => {});
    if (this.cfg.programar) this.cfg.programar(tarea);
  }

  async enviar(ctx: CtxWhatsApp, p: PeticionWhatsApp): Promise<{ envio: EnvioWhatsAppPublico; repetido: boolean }> {
    const origen = p.origen ?? "manual", reenvio = !!p.reenvio;
    if (!(await this.disponible())) throw new ErrorWhatsApp(503, "whatsapp_no_disponible", "El envío por WhatsApp no está disponible en esta base de datos.");
    // 1) permisos (antes de tocar nada)
    if (origen === "manual" && !ctx.permisos.includes(reenvio ? "whatsapp.reenviar" : "whatsapp.enviar")) throw new ErrorWhatsApp(403, "no_autorizado", reenvio ? "No tienes permiso para reenviar facturas por WhatsApp." : "No tienes permiso para enviar facturas por WhatsApp.");
    if (origen === "anulacion" && !this.cfg.plantillas?.anulacion) throw new ErrorWhatsApp(409, "sin_plantilla_anulacion", "El aviso de anulación necesita su plantilla aprobada.");   // fuera de la ventana de 24 h no llegaría
    if (origen === "automatico" && !this.cfg.automatico) throw new ErrorWhatsApp(409, "automatico_apagado", "El envío automático por WhatsApp está apagado.");
    if (typeof p.clave !== "string" || p.clave.length < 8 || p.clave.length > 120 || !/^[A-Za-z0-9_.:-]+$/.test(p.clave)) throw new ErrorWhatsApp(400, "entrada_invalida", "Falta la clave de la solicitud.");
    // 2) límites de frecuencia
    const le = await this.#limEmpresa.permitir(`wa:e:${ctx.empresaId}`), lp = await this.#limPersona.permitir(`wa:p:${ctx.actorId}`);
    if (!le.ok || !lp.ok) throw new ErrorWhatsApp(429, "demasiados_envios", `Demasiados envíos seguidos. Intenta de nuevo en ${Math.max(le.reintentarEnS, lp.reintentarEnS)} s.`);
    // 3) la factura, SIEMPRE de la empresa de la sesión
    const d = await this.bd.rpc("fel_sys_doc_whatsapp", { p_empresa: ctx.empresaId, p_doc: p.documentoId }) as Obj | null;
    if (!d) throw new ErrorWhatsApp(404, "no_encontrado", "Documento no encontrado.");
    if (origen === "anulacion" ? d.estado_fiscal !== "anulado" : d.estado_fiscal !== "certificado") throw new ErrorWhatsApp(409, "no_certificada", origen === "anulacion" ? "La factura no está anulada." : ESTADOS_NO_ENVIABLES[String(d.estado_fiscal)] ?? "La factura no está certificada.");
    const clase = claseDe(d.tipo_dte, origen);
    // el PDF de la certificación VIGENTE (Digifact TEST o simulada) y su operación, en UNA lectura
    // con pdfNexa: solo la certificación vigente (el PDF lo arma NEXA en el paso 7); sin él, el PDF guardado de la certificación
    const pdfCert = await this.bd.rpc(p.pdfNexa ? "fel_sys_whatsapp_certificacion" : "fel_sys_whatsapp_pdf", { p_empresa: ctx.empresaId, p_doc: p.documentoId }) as { operacion_id: string; sha256?: string; contenido_b64?: string } | null;
    if (!pdfCert?.operacion_id) throw new ErrorWhatsApp(409, "sin_pdf", p.pdfNexa ? "La factura no tiene una certificación confirmada." : "La factura no tiene el PDF certificado guardado.");
    const opId = pdfCert.operacion_id;
    // 4) teléfono: el escrito o el guardado del cliente
    const crudo = p.telefono ?? d.cliente_telefono; if (!crudo) throw new ErrorWhatsApp(400, "sin_telefono", "El cliente no tiene teléfono: escribe uno para enviar la factura por WhatsApp.");
    const telefono = normalizarTelefono(crudo); if (!telefono) throw new ErrorWhatsApp(400, "telefono_invalido", "El teléfono no es válido. Escribe los 8 dígitos (Guatemala) o el número con su código de país.");
    if (!this.cfg.telefonoPermitido(telefono)) throw new ErrorWhatsApp(403, "telefono_no_autorizado", "En pruebas solo se puede enviar a los teléfonos autorizados.");
    // 5) solicitud repetida (misma clave): no se envía otra vez
    const previa = await this.bd.rpc("fel_sys_whatsapp_previa", { p_empresa: ctx.empresaId, p_clave: p.clave }) as Obj | null;
    if (previa && (previa.documento_id !== p.documentoId || previa.telefono !== telefono)) throw new ErrorWhatsApp(409, "clave_en_uso", "Esa clave ya se usó para otro envío.");
    if (previa && previa.estado !== "fallido") return { envio: this.#publico(previa), repetido: true };
    // 6) reenvío: exige un envío previo aceptado y tiene tope diario por factura
    if (reenvio) {
      const k = await this.bd.rpc("fel_sys_whatsapp_conteos", { p_empresa: ctx.empresaId, p_doc: p.documentoId }) as { salidos: number; reenvios_24h: number };
      if (!Number(k?.salidos)) throw new ErrorWhatsApp(409, "sin_envio_previo", "Esta factura todavía no se ha enviado: usa «Enviar por WhatsApp».");
      if (Number(k.reenvios_24h) >= MAX_REENVIOS_POR_DOCUMENTO_DIA) throw new ErrorWhatsApp(429, "limite_reenvios", `Se alcanzó el máximo de ${MAX_REENVIOS_POR_DOCUMENTO_DIA} reenvíos por factura en 24 horas.`);
    }
    // 7) el PDF de ESA certificación, íntegro
    let pdf: Uint8Array;
    if (p.pdfNexa) {
      try { pdf = await p.pdfNexa(); } catch { throw new ErrorWhatsApp(500, "pdf_no_generado", "No se pudo generar el PDF de la factura. Intenta de nuevo."); }
      if (!pdf?.length) throw new ErrorWhatsApp(500, "pdf_no_generado", "No se pudo generar el PDF de la factura. Intenta de nuevo.");
    } else {
      pdf = Uint8Array.from(atob(String(pdfCert.contenido_b64 ?? "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
      if (!pdf.length || hex(await crypto.subtle.digest("SHA-256", pdf as Uint8Array<ArrayBuffer>)) !== pdfCert.sha256) throw new ErrorWhatsApp(409, "pdf_alterado", "El PDF certificado no coincide con su huella: no se envía.");
    }
    // 7b) tope diario (solo cuenta lo que llegaría a Meta)
    if (this.#limDia) { const x = await this.#limDia.permitir(`wa:d:${ctx.empresaId}`); if (!x.ok) throw new ErrorWhatsApp(429, "tope_diario", `Se alcanzó el tope diario de envíos por WhatsApp (${this.cfg.topeDiario}).`); }
    // 8) la solicitud se registra ANTES de hablar con Meta (o se retoma el intento fallido de la misma clave)
    const reg = await this.bd.rpc("fel_sys_whatsapp_registrar", { p_empresa: ctx.empresaId, p_doc: p.documentoId, p_op: opId, p_telefono: telefono, p_origen: reenvio ? "reenvio" : origen, p_proveedor: this.proveedor.nombre,
      p_clave: p.clave, p_actor: origen === "automatico" ? null : ctx.actorId, p_reintentar: previa ? previa.id : null }) as { id?: string; repetida?: Obj; ocupado?: boolean } | null;
    if (reg?.repetida) return { envio: this.#publico(reg.repetida), repetido: true };
    if (!reg?.id) throw new ErrorWhatsApp(409, "ya_enviado", "Esta factura ya se envió a ese teléfono. Si quieres enviarla otra vez, usa «Reenviar».");
    const envioId = String(reg.id);
    // 9) el mensaje: plantilla aprobada (cliente, emisor, serie, número, total) con el PDF de encabezado
    const emisor = param(d.nombre_comercial || d.razon_social, "su proveedor"), serie = param(d.serie, "—"), numero = param(d.numero_fiscal, "—"), total = formatoQuetzales(d.total, String(d.moneda ?? "GTQ"));
    const cliente = param(d.cliente_nombre, "cliente"), prueba = this.cfg.ambiente !== "PRODUCCION";
    const plantilla = clase === "factura" ? this.cfg.plantilla : this.cfg.plantillas?.[clase];
    const nombrePdf = `${NOMBRE_PDF[clase]}-${serie}-${numero}${prueba ? "-PRUEBA" : ""}.pdf`.replace(/[^A-Za-z0-9._-]/g, "_");
    const msg: MensajeWhatsApp = { telefono, pdf: { nombre: nombrePdf, contenido: pdf }, clave: `${ctx.empresaId}:${String(previa?.clave_idempotencia ?? p.clave)}`,
      ...(plantilla ? { plantilla: { ...plantilla, parametros: [cliente, emisor, serie, numero, total] } } : {}),
      leyenda: LEYENDA[clase](cliente, emisor, serie, numero, total) + (prueba ? " DOCUMENTO DE PRUEBA, SIN VALOR FISCAL." : "") };
    let res: ResultadoWhatsApp; try { res = await this.proveedor.enviar(msg); } catch { res = { estado: "fallido", codigo: "error_interno" }; }
    // 10) resultado y auditoría (sin contenido ni token)
    const fin = await this.bd.rpc("fel_sys_whatsapp_resultado", { p_empresa: ctx.empresaId, p_id: envioId, p_estado: res.estado, p_mensaje_id: res.estado === "aceptado" ? res.mensajeId : null, p_error: res.estado === "aceptado" ? null : res.codigo }) as Obj;
    try { await this.bd.rpc("fel_auditar", { p_empresa: ctx.empresaId, p_actor: ctx.actorId, p_accion: `whatsapp.${res.estado}`, p_entidad: "documento", p_entidad_id: p.documentoId, p_origen: "fel-whatsapp", p_datos: { envio: envioId, origen: reenvio ? "reenvio" : origen, proveedor: this.proveedor.nombre, telefono: enmascararTelefono(telefono), ...(res.estado === "aceptado" ? {} : { codigo: res.codigo }) } }); } catch { /* la auditoría no oculta el resultado */ }
    return { envio: this.#publico(fin), repetido: false };
  }

  #publico(f: Obj): EnvioWhatsAppPublico {
    return { id: String(f.id), telefono: String(f.telefono), origen: String(f.origen), estado: String(f.estado), proveedor: String(f.proveedor), error_codigo: f.error_codigo ? String(f.error_codigo) : null, creado_en: ISO(f.creado_en)!, resuelto_en: ISO(f.resuelto_en), estado_en: ISO(f.estado_en), enviado_en: ISO(f.enviado_en), entregado_en: ISO(f.entregado_en), leido_en: ISO(f.leido_en) };
  }
}
