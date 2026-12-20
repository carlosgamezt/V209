// 11-dic-2026: el PDF (../hotel-fel/pdf_hotel.ts) lleva la franja de Nexa con el logotipo oficial, la invitación y el teléfono (Carlos, opción 3); en carta la franja va más destacada (logo mayor, «Nexa» y teléfono en azul).
// NEXA Restaurantes · factura FEL de PRUEBAS (Digifact TEST) de un cobro de la caja, consulta de NIT y envío por WhatsApp. Lógica pura con dependencias inyectables (pruebas: pruebas/restaurante/restaurante_fel_test.ts).
// Igual que Hotel (hotel-fel): quién puede y qué se factura lo decide PostgreSQL con la sesión de la persona (res.fel_contexto, SECURITY INVOKER + RLS + res.puede);
// el envío lo hace el MOTOR DE FEL (copia literal en ../hotel-fel/_fel): preparación previa, huella del emisor, un solo envío, resultado incierto ⇒ conciliar, nunca reenviar.
// Solo las empresas de res.fel_habilitadas usan las credenciales de Digifact TEST (hoy Los Fratelli, para la demostración).
import { AUTORIZACION_CICLO, CONFIRMACION_ANULAR, CONFIRMACION_TEST, ErrorFelGt, ServicioFelGt, type ContextoFel, type DocumentoFel } from "../hotel-fel/_fel/felgt_servicio.ts";
import type { ReceptorGt } from "../hotel-fel/_fel/nuc_gt.ts";
import { ErrorDigifact } from "../hotel-fel/_fel/digifact_gt.ts";
import { ivaIncluidoPdf, normalizarFormato, pdfDemo, type FormatoFactura, type FormatoPdf } from "../hotel-fel/pdf_hotel.ts";
import type { LogoPdf } from "../hotel-fel/marcas.ts";
import { logoRestaurante } from "./marcas.ts";
import { AlmacenAnulacionRestaurante, AlmacenRestaurante, type Filas } from "./almacen.ts";
import type { Canal } from "./entorno.ts";
import type { Whatsapp } from "./whatsapp.ts";

export interface LineaFel { tipo: "Servicio" | "Bien"; descripcion: string; cantidad: string; precioUnitario: string; descuento: string }
export interface CtxPago { empresa_id: string; pago_id: number; actor: string | null; etiqueta: string; puede_certificar: boolean; puede_ver: boolean; puede_anular?: boolean; cobro_anulado?: boolean; consumo: number; propina: number; total: number; nit: string; nombre: string | null; lineas: LineaFel[] }
export interface CtxEmpresa { empresa_id: string; actor: string | null; puede_certificar: boolean; puede_ver: boolean; puede_anular?: boolean }
export interface Deps {
  contexto(jwt: string, pago: number): Promise<CtxPago>;
  contextoEmpresa(jwt: string, empresa: string): Promise<CtxEmpresa>;
  filas: Filas;
  canal(): Promise<Canal | { motivo: string }>;
  whatsapp(): Whatsapp | { motivo: string };
  ahora?: () => Date;
}
export interface Salida { status: number; json: Record<string, unknown> }
interface DocFila { id: string; empresa_id: string; receptor: ReceptorGt; lineas: LineaFel[]; total: string; estado_fiscal: string; autorizacion: string | null; serie: string | null; numero: string | null; fecha_certificacion: string | null }

const RE_NIT = /^\d{1,11}[0-9K]$/i, RE_CUI = /^\d{13}$/, consultasCui = new Map<string, number[]>(), UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOC_COLS = "id, empresa_id, receptor, lineas, total::text as total, estado_fiscal, autorizacion, serie, numero, fecha_certificacion";
const servicios = new WeakMap<Canal, ServicioFelGt>();
function servicioDe(canal: Canal, d: Deps): ServicioFelGt {
  let s = servicios.get(canal);
  if (!s) {
    s = new ServicioFelGt({
      // la empresa ya se comprobó en res.fel_habilitadas antes de llegar aquí
      clienteDe: () => canal.cliente, emisorDe: () => canal.emisor,
      almacen: new AlmacenRestaurante(d.filas),
      autorizaPrueba: () => AUTORIZACION_CICLO,
      // R08: anulación en Digifact TEST con el mismo motor de NEXA FEL (interruptor RESTAURANTE_FEL_ANULACION; quién puede lo decide res.puede «comanda.anular»)
      anulacionHabilitada: () => canal.anulacion === true, almacenAnulacion: new AlmacenAnulacionRestaurante(d.filas),
      ...(d.ahora ? { ahora: d.ahora } : {}),
      auditar: async (evento, ctx, det) => { await d.filas("insert into res.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, $3::text, $4::text::jsonb)", [ctx.empresaId, ctx.actorId, evento.slice(0, 80), JSON.stringify(det)]); },
    });
    servicios.set(canal, s);
  }
  return s;
}
const permisos = (c: { puede_certificar: boolean; puede_ver: boolean; puede_anular?: boolean }): string[] =>
  [...(c.puede_certificar ? ["fiscal.certificar", "fiscal.ver", "borradores.ver", "clientes.ver"] : c.puede_ver ? ["fiscal.ver"] : []), ...(c.puede_anular && c.puede_ver ? ["fiscal.anular", "fiscal.conciliar"] : [])];
/** R08 · factura «Por consumo» (Carlos): una sola línea con el consumo; la propina, si va en la factura, sigue aparte. */
export const TEXTO_CONSUMO = "Por consumo de alimentos y bebidas";
/** Carlos (11-dic): el texto es editable para agregar algo («… · Evento empresa X»); se limpia y se limita a 300 caracteres. */
export const textoConsumo = (t: unknown): string => {
  const v = String(t ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  return v.length >= 3 ? v : TEXTO_CONSUMO;
};
export const porConsumo = (c: { consumo: number; lineas: LineaFel[] }, texto?: unknown): LineaFel[] => [
  { tipo: "Bien", descripcion: textoConsumo(texto), cantidad: "1", precioUnitario: Number(c.consumo).toFixed(2), descuento: "0" },
  ...c.lineas.filter((l) => l.tipo === "Servicio" && l.descripcion === "Propina")];
function centavos(cant: string, precio: string, desc: string): string {
  const m = (t: string) => { const [e, dd = ""] = String(t ?? "0").split("."); return BigInt(e || "0") * 1_000_000n + BigInt(dd.padEnd(6, "0").slice(0, 6)); };
  const v = (m(cant) * m(precio)) / 1_000_000n - m(desc), c = (v + 5_000n) / 10_000n;
  return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;
}
const aDocumentoFel = (f: DocFila): DocumentoFel => ({ id: f.id, empresaId: f.empresa_id, estadoPreparacion: "revisado", estadoFiscal: f.estado_fiscal, receptor: f.receptor, tipoDte: "FACT", lineas: f.lineas });
const publicoDoc = (f: DocFila | null) => f ? { estadoFiscal: f.estado_fiscal, total: f.total, receptor: f.receptor, serie: f.serie, numero: f.numero, autorizacion: f.autorizacion, fechaCertificacion: f.fecha_certificacion } : null;
function receptorDe(r: unknown): ReceptorGt {
  const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
  const tipo = String(o.tipoId ?? "").toUpperCase(), id = String(o.id ?? "").trim().toUpperCase().replace(/-/g, ""), nombre = String(o.nombre ?? "").trim().replace(/\s+/g, " ");
  if (tipo === "CF") return { tipoId: "CF", id: "CF", nombre: nombre.length >= 2 && nombre.length <= 120 ? nombre : "Consumidor Final" };   // CF con el nombre que dé el cliente (Carlos, 10-dic)
  if (tipo === "CUI") {
    if (!RE_CUI.test(id)) throw new ErrorFelGt("ENTRADA", "El DPI debe tener 13 dígitos");
    if (nombre.length < 2 || nombre.length > 120) throw new ErrorFelGt("ENTRADA", "Escribe el nombre del cliente");
    return { tipoId: "CUI", id, nombre };
  }
  if (tipo !== "NIT") throw new ErrorFelGt("ENTRADA", "Escribe el NIT o deja CF");
  if (!RE_NIT.test(id)) throw new ErrorFelGt("ENTRADA", "NIT no válido (sin guiones)");
  if (nombre.length < 2 || nombre.length > 120) throw new ErrorFelGt("ENTRADA", "Escribe el nombre del cliente (como aparece en SAT)");
  return { tipoId: "NIT", id, nombre };
}
/** Teléfono a E.164 sin «+»: 8 dígitos = Guatemala (502). */
// Carlos (11-dic): se ve el número COMPLETO al que se envió (para verificar que es el correcto) y el consumo de envíos por factura (máximo 5).
export const MAX_WHATSAPP = 5;
export const telefonoVisible = (e164: string) => e164.length === 11 && e164.startsWith("502") ? `+502 ${e164.slice(3, 7)} ${e164.slice(7)}` : "+" + e164;
export function telefonoE164(t: unknown): string | null {
  const d = String(t ?? "").replace(/\D/g, "");
  const n = d.length === 8 ? "502" + d : d;
  return /^[1-9][0-9]{7,14}$/.test(n) ? n : null;
}
const b64 = (bytes: Uint8Array) => { let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };

export async function manejar(auth: string | null, cuerpo: string, d: Deps): Promise<Salida> {
  const jwt = (auth ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
  let b: Record<string, unknown>; try { b = JSON.parse(cuerpo || "{}"); } catch { return { status: 400, json: { ok: false, error: "Solicitud no válida." } }; }
  const accion = String(b.accion ?? ""), pago = Number(b.pago);
  if (!["estado", "nit", "cui", "emitir", "descargar", "whatsapp", "anular", "conciliar"].includes(accion)) return { status: 400, json: { ok: false, error: "Acción no válida." } };
  const porEmpresa = accion === "nit" || accion === "cui" || (accion === "estado" && b.pago == null);
  if (porEmpresa ? !UUID.test(String(b.empresa ?? "")) : !Number.isSafeInteger(pago) || pago <= 0) return { status: 400, json: { ok: false, error: porEmpresa ? "Falta la empresa." : "Falta el cobro." } };
  let ctx: CtxEmpresa & Partial<CtxPago>;
  try { ctx = porEmpresa ? await d.contextoEmpresa(jwt, String(b.empresa)) : await d.contexto(jwt, pago); }
  catch (e) {
    const m = String((e as Error)?.message ?? "");
    if (/MESA_NO_EXISTE|no encontrad/.test(m)) return { status: 404, json: { ok: false, error: "No encontramos ese cobro." } };
    if (/MESA_\w+|permission denied|42501/.test(m)) return { status: 403, json: { ok: false, error: m.replace(/^.*?MESA_\w+:\s*/, "") || "No tienes permiso." } };
    if (/JWT|sesi[oó]n/i.test(m)) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
    throw e;
  }
  if (!ctx.actor) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
  if (!ctx.puede_ver) return { status: 403, json: { ok: false, error: "No tienes permiso para ver la facturación." } };
  const fel: ContextoFel = { empresaId: ctx.empresa_id, actorId: ctx.actor, permisos: permisos(ctx) };
  const canal = await d.canal();
  const hab = "cliente" in canal && (await d.filas("select 1 from res.fel_habilitadas where empresa_id = $1::uuid", [ctx.empresa_id])).length > 0;
  const motivo = !("cliente" in canal) ? canal.motivo : "La factura de pruebas no está habilitada para este restaurante.";
  const wa = d.whatsapp();
  // el documento VIGENTE del cobro (los anulados quedan como registro: R08 permite una factura nueva tras anular)
  const leerDoc = async () => (await d.filas<DocFila>(`select ${DOC_COLS} from res.fel_documentos where empresa_id = $1::uuid and pago_id = $2::bigint and estado_fiscal <> 'anulado' order by creado_en desc limit 1`, [ctx.empresa_id, pago]))[0] ?? null;
  const anuladas = async () => (await d.filas<{ serie: string; numero: string }>(`select serie, numero from res.fel_documentos where empresa_id = $1::uuid and pago_id = $2::bigint and estado_fiscal = 'anulado' order by creado_en`, [ctx.empresa_id, pago]));
  const ultimaAnul = async (docId: string) => (await d.filas<{ id: string; estado: string; resultado: unknown }>(`select id, estado, resultado from res.fel_anulaciones where empresa_id = $1::uuid and documento_id = $2::uuid order by creada_ms desc limit 1`, [ctx.empresa_id, docId]))[0] ?? null;
  /** tras anular: el cobro queda sin factura vigente (el registro sigue en res.fel_documentos) */
  const soltarFactura = async (doc: DocFila) => { await d.filas("update res.pagos set fel_serie = null, fel_numero = null where id = $1::bigint and fel_serie = $2::text and fel_numero = $3::text", [pago, String(doc.serie ?? "").toUpperCase(), String(doc.numero ?? "")]).catch(() => {}); };
  try {
    if (accion === "estado") {
      const doc = porEmpresa ? null : await leerDoc();
      const wEnv = doc ? Number((await d.filas<{ n: string }>("select count(*)::text as n from res.fel_envios where documento_id = $1::uuid and estado = 'aceptado'", [doc.id]))[0]?.n ?? 0) : 0;
      const an = doc ? await ultimaAnul(doc.id) : null;
      return { status: 200, json: { ok: true, ...(doc ? { whatsappEnvios: { enviados: wEnv, maximo: MAX_WHATSAPP } } : {}), habilitado: hab, ...(hab ? {} : { motivo }), whatsapp: "enviar" in wa, puedeCertificar: ctx.puede_certificar, ambiente: "test",
        anulacion: hab && (canal as Canal).anulacion === true, puedeAnular: !!ctx.puede_anular, documento: publicoDoc(doc), ...(an ? { anulacionDoc: { id: an.id, estado: an.estado } } : {}),
        ...(porEmpresa ? {} : { lineas: ctx.lineas, total: ctx.total, anuladas: (await anuladas()).map((x) => `${x.serie}-${x.numero}`), cobroAnulado: !!ctx.cobro_anulado }) } };
    }
    if (!hab) return { status: 409, json: { ok: false, error: motivo } };
    const s = servicioDe(canal as Canal, d);
    if (accion === "nit") {
      if (!ctx.puede_certificar) return { status: 403, json: { ok: false, error: "Tu rol no puede consultar clientes para facturar." } };
      return { status: 200, json: { ok: true, ...(await s.consultarNit(fel, String(b.nit ?? "").toUpperCase().replace(/[^0-9K]/g, ""))) } };
    }
    if (accion === "cui") {   // nombre por DPI (SHARED_GETINFOCUI, como Hotel). Dato personal: el CUI no se registra ni se devuelve; tope 5 por minuto por empresa
      if (!ctx.puede_certificar) return { status: 403, json: { ok: false, error: "Tu rol no puede consultar clientes para facturar." } };
      const cui = String(b.cui ?? "").replace(/[\s-]+/g, ""); if (!RE_CUI.test(cui)) return { status: 400, json: { ok: false, error: "El DPI debe tener 13 dígitos." } };
      const t = Date.now(), v = (consultasCui.get(ctx.empresa_id) ?? []).filter((x) => t - x < 60_000); if (v.length >= 5) return { status: 429, json: { ok: false, error: "Demasiadas consultas de DPI; espera un minuto." } };
      v.push(t); consultasCui.set(ctx.empresa_id, v);
      let r; try { r = await (canal as Canal).cliente.consultarCui(cui); } catch (e) { return { status: 502, json: { ok: false, error: e instanceof ErrorDigifact ? e.message : "No se pudo consultar el DPI." } }; }
      await d.filas("insert into res.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, 'digifact_test.cui_consultado', $3::text::jsonb)", [ctx.empresa_id, ctx.actor, JSON.stringify({ encontrado: r.encontrado })]);
      return { status: 200, json: { ok: true, encontrado: r.encontrado, ...(r.encontrado ? { nombre: r.nombre } : {}) } };
    }
    const c = ctx as CtxPago;
    let logo: LogoPdf | undefined | null = null;   // logo del restaurante (marcas.ts), se busca una sola vez por petición
    const logoDeEmpresa = async () => { if (logo === null) logo = logoRestaurante((await d.filas<{ n: string }>("select nombre_comercial as n from core.empresas where id = $1::uuid", [ctx.empresa_id]))[0]?.n ?? ""); return logo; };
    let formatoMemo: Promise<Partial<FormatoFactura> | undefined> | null = null;
    const formatoEmpresa = () => formatoMemo ??= (async (): Promise<Partial<FormatoFactura> | undefined> => {   // v669 · Ajustes › Formato de factura (config.datos.formato_factura); sin él, el diseño de siempre. Un error al leerlo nunca impide la factura
      try { const f = (await d.filas<{ f: unknown }>("select datos->'formato_factura' as f from res.config where empresa_id = $1::uuid", [ctx.empresa_id]))[0]?.f; return f && typeof f === "object" ? normalizarFormato(f) : undefined; } catch { return undefined; }
    })();
    const pdfDe = async (doc: DocFila, fmt: FormatoPdf) => {
      const em = (canal as Canal).emisor.emisor, netos = doc.lineas.map((l) => centavos(l.cantidad, l.precioUnitario, l.descuento)), lg = await logoDeEmpresa(), estilo = await formatoEmpresa();
      return pdfDemo({ ...(lg ? { logo: lg } : {}), ...(estilo ? { estilo } : {}), formato: fmt, modo: "prueba", empresa: em.establecimiento.nombre || em.nombre, nit: em.nit, receptor: doc.receptor.nombre, receptorId: doc.receptor.tipoId === "CF" ? "CF" : doc.receptor.tipoId === "CUI" ? "CUI" : `${doc.receptor.tipoId} ${doc.receptor.id}`,
        fecha: String(doc.fecha_certificacion ?? "").slice(0, 10).split("-").reverse().join("/") || "—", numeroBorrador: c.etiqueta || "—", estado: "Certificado en PRUEBAS (Digifact TEST)", serie: doc.serie, numero: doc.numero, autorizacion: doc.autorizacion,
        lineas: doc.lineas.map((l, i) => ({ descripcion: l.descripcion, cantidad: l.cantidad, precio: l.precioUnitario, neto: netos[i] })), subtotal: doc.total, descuento: "0", base: doc.total, iva: ivaIncluidoPdf(netos), total: doc.total });
    };
    if (accion === "descargar") {
      const doc = await leerDoc(); if (!doc || doc.estado_fiscal !== "certificado") return { status: 409, json: { ok: false, error: "Este cobro aún no tiene factura certificada." } };
      const fmt = (["carta", "mediacarta", "ticket", "ticket58"].includes(String(b.tipo)) ? String(b.tipo) : "ticket") as FormatoPdf;
      return { status: 200, json: { ok: true, nombre: `FACTURA-PRUEBAS-${doc.serie}-${doc.numero}.pdf`, mime: "application/pdf", base64: b64(await pdfDe(doc, fmt)) } };
    }
    if (accion === "anular" || accion === "conciliar") {
      if (!c.puede_anular) return { status: 403, json: { ok: false, error: "Anular una factura requiere al encargado o al administrador." } };
      const doc = await leerDoc();
      if (accion === "conciliar") {
        const an = doc ? await ultimaAnul(doc.id) : null; if (!doc || !an) return { status: 409, json: { ok: false, error: "No hay anulación pendiente en este cobro." } };
        const r = await s.conciliarAnulacion(fel, an.id);
        if (r.resultado === "anulada") await soltarFactura(doc);
        return { status: 200, json: { ok: true, ...r } };
      }
      if (!doc || doc.estado_fiscal === "ninguno") return { status: 409, json: { ok: false, error: "Este cobro no tiene factura certificada." } };
      const r = await s.anular(fel, aDocumentoFel(doc), { motivo: b.motivo, confirmacion: b.confirmacion === CONFIRMACION_ANULAR ? CONFIRMACION_ANULAR : null });
      if (r.anulacion.estado === "anulada") await soltarFactura(doc);
      return { status: 200, json: { ok: true, ...r } };
    }
    if (!c.puede_certificar) return { status: 403, json: { ok: false, error: c.cobro_anulado ? "Este cobro está anulado." : "Tu rol no puede emitir facturas (requiere cobrar en caja)." } };
    /** v668: envío por WhatsApp reutilizable (acción «whatsapp» y, en la misma llamada, «emitir» con teléfono) */
    const enviarWa = async (doc: DocFila | null, telefono: unknown, tipo: unknown): Promise<{ status: number; json: Record<string, unknown> }> => {
      if (!("enviar" in wa)) return { status: 409, json: { ok: false, error: wa.motivo } };
      const tel = telefonoE164(telefono); if (!tel) return { status: 400, json: { ok: false, error: "Escribe un teléfono válido (8 dígitos o con código de país)." } };
      if (!doc || doc.estado_fiscal !== "certificado") return { status: 409, json: { ok: false, error: "Primero certifica la factura." } };
      const hechos = Number((await d.filas<{ n: string }>("select count(*)::text as n from res.fel_envios where documento_id = $1::uuid and estado = 'aceptado'", [doc.id]))[0]?.n ?? 0);
      if (hechos >= MAX_WHATSAPP) return { status: 429, json: { ok: false, enviados: hechos, maximo: MAX_WHATSAPP, error: `Esta factura ya se envió ${MAX_WHATSAPP} veces por WhatsApp (máximo).` } };
      const recientes = await d.filas<{ n: string }>("select count(*)::text as n from res.fel_envios where documento_id = $1::uuid and creado_en > now() - interval '1 minute'", [doc.id]);
      if (Number(recientes[0]?.n ?? 0) >= 3) return { status: 429, json: { ok: false, error: "Espera un minuto antes de volver a enviar." } };
      const em = (canal as Canal).emisor.emisor;
      const r = await wa.enviar({ telefono: tel, pdf: { nombre: `FACTURA-PRUEBAS-${doc.serie}-${doc.numero}.pdf`, contenido: await pdfDe(doc, tipo === "ticket" || tipo === "carta" ? tipo : (await formatoEmpresa())?.envio === "ticket" ? "ticket" : "carta") },
        parametros: [doc.receptor.nombre, em.establecimiento.nombre || em.nombre, String(doc.serie), String(doc.numero), `Q${doc.total}`], leyenda: `Factura de pruebas ${doc.serie}-${doc.numero} por Q${doc.total}` });
      await d.filas("insert into res.fel_envios (empresa_id, documento_id, telefono, estado, codigo, mensaje_id, actor_id) values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::text, $7::uuid)",
        [ctx.empresa_id, doc.id, tel, r.estado, "codigo" in r ? r.codigo : null, "mensajeId" in r ? r.mensajeId : null, ctx.actor]);
      if (r.estado !== "aceptado") return { status: 502, json: { ok: false, codigo: r.codigo, error: r.codigo === "telefono_no_autorizado_en_prueba" ? "Ese teléfono no está autorizado en la cuenta de WhatsApp." : r.codigo === "no_tiene_whatsapp" ? "Ese número no tiene WhatsApp." : "WhatsApp no aceptó el envío (" + r.codigo + ")." } };
      return { status: 200, json: { ok: true, enviado: true, telefono: telefonoVisible(tel), enviados: hechos + 1, maximo: MAX_WHATSAPP } };
    };
    if (accion === "whatsapp") return await enviarWa(await leerDoc(), b.telefono, b.tipo);
    // emitir: un documento por cobro; si ya está certificado se devuelve el mismo (nunca dos facturas por un cobro)
    if (b.confirmacion !== CONFIRMACION_TEST) return { status: 400, json: { ok: false, codigo: "CONFIRMACION", error: `Falta la confirmación explícita: ${CONFIRMACION_TEST}` } };
    if (c.total <= 0) return { status: 409, json: { ok: false, error: "Este cobro no tiene monto para facturar." } };
    const receptor = receptorDe(b.receptor);
    let doc = await leerDoc();
    if (doc?.estado_fiscal === "certificado") return { status: 200, json: { ok: true, yaEstaba: true, documento: publicoDoc(doc) } };
    if (doc?.estado_fiscal === "anulacion_solicitada") return { status: 409, json: { ok: false, error: "La factura anterior tiene una anulación pendiente: concíliala antes de emitir otra." } };
    const lineas = b.detalle === "consumo" ? porConsumo(c, b.texto_consumo) : c.lineas;
    if (doc) {
      const r = await d.filas<DocFila>(`update res.fel_documentos set receptor = $2::text::jsonb, lineas = $3::text::jsonb, total = $4::numeric where id = $1::uuid and estado_fiscal = 'ninguno'
          and not exists (select 1 from res.fel_operaciones o where o.documento_id = res.fel_documentos.id and o.estado in ('enviando','certificada','desconocida')) returning ${DOC_COLS}`, [doc.id, JSON.stringify(receptor), JSON.stringify(lineas), String(c.total)]);
      if (r[0]) doc = r[0];
    } else {
      const r = await d.filas<DocFila>(`insert into res.fel_documentos (empresa_id, pago_id, receptor, lineas, total, creado_por) values ($1::uuid, $2::bigint, $3::text::jsonb, $4::text::jsonb, $5::numeric, $6::uuid)
          on conflict (pago_id) where estado_fiscal <> 'anulado' do nothing returning ${DOC_COLS}`, [ctx.empresa_id, pago, JSON.stringify(receptor), JSON.stringify(lineas), String(c.total), ctx.actor]);
      doc = r[0] ?? await leerDoc();
    }
    if (!doc) return { status: 409, json: { ok: false, error: "No se pudo preparar la factura. Intenta de nuevo." } };
    const prep = await s.preparar(fel, aDocumentoFel(doc));
    const cert = await s.certificar(fel, aDocumentoFel(doc), { operacionId: prep.operacionId, confirmacion: CONFIRMACION_TEST, referencia: prep.referencia, huellaEmisor: prep.huellaEmisor, formatos: ["XML"] });
    const fin = await leerDoc();
    if (fin?.estado_fiscal === "certificado" && fin.serie && fin.numero) {
      // la caja muestra el cobro como facturado (una sola vez; si ya tenía datos no se tocan)
      await d.filas("update res.pagos set fel_serie = $2::text, fel_numero = $3::text where id = $1::bigint and $2::text ~ '^[A-Z0-9]{4,20}$' and $3::text ~ '^[0-9]{4,12}$' and (fel_serie is null or exists (select 1 from res.fel_documentos d where d.pago_id = res.pagos.id and d.serie = res.pagos.fel_serie and d.numero = res.pagos.fel_numero and d.estado_fiscal = 'anulado'))", [pago, String(fin.serie).toUpperCase(), String(fin.numero)]).catch(() => {});
    }
    // v668: si la caja mandó el teléfono, el WhatsApp sale en esta misma llamada apenas certifica (sin otra ida y vuelta)
    let whatsapp: Record<string, unknown> | undefined;
    if (b.telefono && fin?.estado_fiscal === "certificado") { try { whatsapp = (await enviarWa(fin, b.telefono, b.tipo)).json; } catch (e) { whatsapp = { ok: false, error: e instanceof Error ? e.message : "No se pudo enviar por WhatsApp." }; } }
    return { status: 200, json: { ok: true, operacion: (cert as { operacion?: { estado?: string } }).operacion?.estado ?? null, documento: publicoDoc(fin), ...(whatsapp ? { whatsapp } : {}) } };
  } catch (e) {
    if (e instanceof ErrorFelGt) return { status: e.status, json: { ok: false, codigo: e.codigo, error: e.message, ...(e.errores ? { errores: e.errores } : {}) } };
    throw e;
  }
}
