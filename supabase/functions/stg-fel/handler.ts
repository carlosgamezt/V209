// FEL STG · factura FEL de PRUEBAS (Digifact TEST) desde la demostración nexa/fel-stg.html y envío del PDF por WhatsApp (Cloud API de Meta).
// 18-dic-2026, Carlos: «habilita el envío por la API de Meta, el envío de factura por WhatsApp en FEL STG» (eligió «Certificar en pruebas + WhatsApp»).
// Mismo motor y garantías que pisos-fel (copia literal del motor en ../hotel-fel/_fel): preparar, huella del emisor, un solo envío, resultado incierto ⇒ conciliar, nunca reenviar.
// Quién puede lo decide PostgreSQL con la sesión de la persona (pis.fel_contexto_empresa, SECURITY INVOKER): cobra en una empresa de Pisos con factura de pruebas habilitada.
// Los documentos se guardan en el esquema propio «felstg» (S01); nada se escribe en Pisos. Las líneas llegan del teléfono (es una demostración, solo PRUEBAS).
import { AUTORIZACION_CICLO, CONFIRMACION_TEST, ErrorFelGt, ServicioFelGt, type ContextoFel, type DocumentoFel } from "../hotel-fel/_fel/felgt_servicio.ts";
import type { ReceptorGt } from "../hotel-fel/_fel/nuc_gt.ts";
import { ivaIncluidoPdf, pdfDemo, type FormatoPdf } from "../hotel-fel/pdf_hotel.ts";
import { AlmacenStg, type Filas } from "./almacen.ts";
import type { Canal } from "./entorno.ts";
import type { Whatsapp } from "./whatsapp.ts";

export interface LineaFel { tipo: "Servicio" | "Bien"; descripcion: string; cantidad: string; precioUnitario: string; descuento: string }
export interface CtxEmpresa { empresa_id: string; actor: string | null; puede_certificar: boolean; puede_ver: boolean }
export interface Deps {
  contextoEmpresa(jwt: string, empresa: string): Promise<CtxEmpresa>;
  filas: Filas;
  canal(): Promise<Canal | { motivo: string }>;
  whatsapp(): Whatsapp | { motivo: string };
  ahora?: () => Date;
}
export interface Salida { status: number; json: Record<string, unknown> }
interface DocFila { id: string; empresa_id: string; receptor: ReceptorGt; lineas: LineaFel[]; total: string; estado_fiscal: string; autorizacion: string | null; serie: string | null; numero: string | null; fecha_certificacion: string | null }

const RE_NIT = /^\d{1,11}[0-9K]$/i, RE_CUI = /^\d{13}$/, RE_REF = /^[A-Za-z0-9_-]{8,64}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_CANT = /^\d{1,6}(\.\d{1,4})?$/, RE_DIN = /^\d{1,7}(\.\d{1,2})?$/;
export const MAX_ENVIOS_POR_NUMERO = 5, MAX_TOTAL = 250_000;
const DOC_COLS = "id, empresa_id, receptor, lineas, total::text as total, estado_fiscal, autorizacion, serie, numero, fecha_certificacion";
const servicios = new WeakMap<Canal, ServicioFelGt>();
function servicioDe(canal: Canal, d: Deps): ServicioFelGt {
  let s = servicios.get(canal);
  if (!s) {
    s = new ServicioFelGt({
      clienteDe: () => canal.cliente, emisorDe: () => canal.emisor,
      almacen: new AlmacenStg(d.filas),
      autorizaPrueba: () => AUTORIZACION_CICLO,
      ...(d.ahora ? { ahora: d.ahora } : {}),
      auditar: async (evento, ctx, det) => { await d.filas("insert into felstg.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, $3::text, $4::text::jsonb)", [ctx.empresaId, ctx.actorId, evento.slice(0, 80), JSON.stringify(det)]); },
    });
    servicios.set(canal, s);
  }
  return s;
}
const permisos = (c: CtxEmpresa): string[] => c.puede_certificar ? ["fiscal.certificar", "fiscal.ver", "borradores.ver", "clientes.ver"] : [];
const mic = (t: string) => { const [e, dd = ""] = String(t ?? "0").split("."); return BigInt(e || "0") * 1_000_000n + BigInt(dd.padEnd(6, "0").slice(0, 6)); };
function centavos(cant: string, precio: string, desc: string): string {
  const v = (mic(cant) * mic(precio)) / 1_000_000n - mic(desc), c = (v + 5_000n) / 10_000n;
  return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;
}
const aDocumentoFel = (f: DocFila): DocumentoFel => ({ id: f.id, empresaId: f.empresa_id, estadoPreparacion: "revisado", estadoFiscal: f.estado_fiscal, receptor: f.receptor, tipoDte: "FACT", lineas: f.lineas });
const publicoDoc = (f: DocFila | null) => f ? { estadoFiscal: f.estado_fiscal, total: f.total, receptor: f.receptor, serie: f.serie, numero: f.numero, autorizacion: f.autorizacion, fechaCertificacion: f.fecha_certificacion } : null;
function receptorDe(r: unknown): ReceptorGt {
  const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
  const tipo = String(o.tipoId ?? "").toUpperCase(), id = String(o.id ?? "").trim().toUpperCase().replace(/[\s-]/g, ""), nombre = String(o.nombre ?? "").trim().replace(/\s+/g, " ");
  if (tipo === "CF") return { tipoId: "CF", id: "CF", nombre: nombre.length >= 2 && nombre.length <= 120 ? nombre : "Consumidor Final" };
  if (tipo === "CUI") {
    if (!RE_CUI.test(id)) throw new ErrorFelGt("ENTRADA", "El DPI debe tener 13 dígitos");
    if (nombre.length < 2 || nombre.length > 120) throw new ErrorFelGt("ENTRADA", "Escribe el nombre del cliente");
    return { tipoId: "CUI", id, nombre };
  }
  if (tipo !== "NIT") throw new ErrorFelGt("ENTRADA", "Escribe el NIT o deja CF");
  if (!RE_NIT.test(id)) throw new ErrorFelGt("ENTRADA", "NIT no válido");
  if (nombre.length < 2 || nombre.length > 120) throw new ErrorFelGt("ENTRADA", "Escribe el nombre del cliente (como aparece en SAT)");
  return { tipoId: "NIT", id, nombre };
}
/** Líneas del teléfono → líneas del motor (Bien). Valida formato, cantidades > 0 y que el descuento no supere la línea. */
export function lineasDe(x: unknown): { lineas: LineaFel[]; total: string } {
  if (!Array.isArray(x) || x.length < 1 || x.length > 100) throw new ErrorFelGt("ENTRADA", "La factura debe tener entre 1 y 100 líneas");
  const lineas: LineaFel[] = []; let tot = 0n;
  for (const l of x) {
    const o = (l && typeof l === "object" ? l : {}) as Record<string, unknown>;
    const descripcion = String(o.descripcion ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    const cantidad = String(o.cantidad ?? ""), precio = String(o.precio ?? ""), descuento = String(o.descuento ?? "0") || "0";
    if (descripcion.length < 2) throw new ErrorFelGt("ENTRADA", "Cada línea necesita descripción");
    if (!RE_CANT.test(cantidad) || mic(cantidad) <= 0n) throw new ErrorFelGt("ENTRADA", "La SAT no acepta líneas en cantidad 0");
    if (!RE_DIN.test(precio) || mic(precio) <= 0n) throw new ErrorFelGt("ENTRADA", "Precio no válido");
    if (!RE_DIN.test(descuento)) throw new ErrorFelGt("ENTRADA", "Descuento no válido");
    const neto = centavos(cantidad, precio, descuento); if (neto.startsWith("-") || mic(neto) <= 0n) throw new ErrorFelGt("ENTRADA", "El descuento no puede ser mayor que la línea");
    tot += mic(neto); lineas.push({ tipo: "Bien", descripcion, cantidad, precioUnitario: precio, descuento });
  }
  const total = `${tot / 1_000_000n}.${String((tot % 1_000_000n) / 10_000n).padStart(2, "0")}`;
  if (tot > BigInt(MAX_TOTAL) * 1_000_000n) throw new ErrorFelGt("ENTRADA", "Total mayor al permitido en pruebas");
  return { lineas, total };
}
/** Teléfono a E.164 sin «+»: 8 dígitos = Guatemala (502). */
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
  const accion = String(b.accion ?? ""), ref = String(b.ref ?? "");
  if (!["estado", "emitir", "descargar", "whatsapp"].includes(accion)) return { status: 400, json: { ok: false, error: "Acción no válida." } };
  if (!UUID.test(String(b.empresa ?? ""))) return { status: 400, json: { ok: false, error: "Falta la empresa." } };
  if (accion !== "estado" && !RE_REF.test(ref)) return { status: 400, json: { ok: false, error: "Falta la referencia del documento." } };
  let ctx: CtxEmpresa;
  try { ctx = await d.contextoEmpresa(jwt, String(b.empresa)); }
  catch (e) {
    const m = String((e as Error)?.message ?? "");
    if (/PISOS_\w+|permission denied|42501/.test(m)) return { status: 403, json: { ok: false, error: "No tienes permiso." } };
    if (/JWT|sesi[oó]n/i.test(m)) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
    throw e;
  }
  if (!ctx.actor) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
  if (!ctx.puede_certificar) return { status: 403, json: { ok: false, error: "Tu rol no puede facturar en esa empresa." } };
  const fel: ContextoFel = { empresaId: ctx.empresa_id, actorId: ctx.actor, permisos: permisos(ctx) };
  const canal = await d.canal();
  const hab = "cliente" in canal && (await d.filas("select 1 from pis.fel_habilitadas where empresa_id = $1::uuid", [ctx.empresa_id])).length > 0;
  const motivo = !("cliente" in canal) ? canal.motivo : "La factura de pruebas no está habilitada para esa empresa.";
  const wa = d.whatsapp();
  const leerDoc = async () => (await d.filas<DocFila>(`select ${DOC_COLS} from felstg.fel_documentos where empresa_id = $1::uuid and ref = $2::text`, [ctx.empresa_id, ref]))[0] ?? null;
  try {
    if (accion === "estado") return { status: 200, json: { ok: true, habilitado: hab, ...(hab ? {} : { motivo }), whatsapp: "enviar" in wa, ...("enviar" in wa ? {} : { motivoWhatsapp: wa.motivo }), ambiente: "test" } };
    if (!hab) return { status: 409, json: { ok: false, error: motivo } };
    const pdfDe = (doc: DocFila, fmt: FormatoPdf) => {
      const em = (canal as Canal).emisor.emisor, netos = doc.lineas.map((l) => centavos(l.cantidad, l.precioUnitario, l.descuento));
      return pdfDemo({ formato: fmt, modo: "prueba", empresa: em.establecimiento.nombre || em.nombre, nit: em.nit, receptor: doc.receptor.nombre, receptorId: doc.receptor.tipoId === "CF" ? "CF" : doc.receptor.tipoId === "CUI" ? "CUI" : `${doc.receptor.tipoId} ${doc.receptor.id}`,
        fecha: String(doc.fecha_certificacion ?? "").slice(0, 10).split("-").reverse().join("/") || "—", numeroBorrador: "FEL STG", estado: "Certificado en PRUEBAS (Digifact TEST)", serie: doc.serie, numero: doc.numero, autorizacion: doc.autorizacion,
        lineas: doc.lineas.map((l, i) => ({ descripcion: l.descripcion, cantidad: l.cantidad, precio: l.precioUnitario, neto: netos[i] })), subtotal: doc.total, descuento: "0", base: doc.total, iva: ivaIncluidoPdf(netos), total: doc.total });
    };
    if (accion === "descargar") {
      const doc = await leerDoc(); if (!doc || doc.estado_fiscal !== "certificado") return { status: 409, json: { ok: false, error: "Este documento aún no tiene factura certificada." } };
      const fmt = (["carta", "ticket", "ticket58"].includes(String(b.tipo)) ? String(b.tipo) : "ticket") as FormatoPdf;
      return { status: 200, json: { ok: true, nombre: `FACTURA-PRUEBAS-${doc.serie}-${doc.numero}.pdf`, mime: "application/pdf", base64: b64(pdfDe(doc, fmt)) } };
    }
    if (accion === "whatsapp") {
      if (!("enviar" in wa)) return { status: 409, json: { ok: false, error: wa.motivo } };
      const tel = telefonoE164(b.telefono); if (!tel) return { status: 400, json: { ok: false, error: "Escribe un teléfono válido (8 dígitos o con código de país)." } };
      const doc = await leerDoc(); if (!doc || doc.estado_fiscal !== "certificado") return { status: 409, json: { ok: false, error: "Primero certifica la factura." } };
      const [cuenta] = await d.filas<{ n: string; m: string }>("select count(*) filter (where telefono = $2::text and estado = 'aceptado')::text as n, count(*) filter (where creado_en > now() - interval '1 minute')::text as m from felstg.fel_envios where documento_id = $1::uuid", [doc.id, tel]);
      if (Number(cuenta?.n ?? 0) >= MAX_ENVIOS_POR_NUMERO) return { status: 429, json: { ok: false, error: `Límite de ${MAX_ENVIOS_POR_NUMERO} envíos a ese número para esta factura.` } };
      if (Number(cuenta?.m ?? 0) >= 3) return { status: 429, json: { ok: false, error: "Espera un minuto antes de volver a enviar." } };
      const em = (canal as Canal).emisor.emisor;
      const r = await wa.enviar({ telefono: tel, pdf: { nombre: `FACTURA-PRUEBAS-${doc.serie}-${doc.numero}.pdf`, contenido: pdfDe(doc, "ticket") },
        parametros: [doc.receptor.nombre, em.establecimiento.nombre || em.nombre, String(doc.serie), String(doc.numero), `Q${doc.total}`], leyenda: `Factura de pruebas ${doc.serie}-${doc.numero} por Q${doc.total}` });
      await d.filas("insert into felstg.fel_envios (empresa_id, documento_id, telefono, estado, codigo, mensaje_id, actor_id) values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::text, $7::uuid)",
        [ctx.empresa_id, doc.id, tel, r.estado, "codigo" in r ? r.codigo : null, "mensajeId" in r ? r.mensajeId : null, ctx.actor]);
      if (r.estado !== "aceptado") return { status: 502, json: { ok: false, codigo: r.codigo, error: r.codigo === "telefono_no_autorizado_en_prueba" ? "Ese teléfono no está autorizado en la cuenta de WhatsApp." : r.codigo === "no_tiene_whatsapp" ? "Ese número no tiene WhatsApp." : "WhatsApp no aceptó el envío (" + r.codigo + ")." } };
      return { status: 200, json: { ok: true, enviado: true, envios: Number(cuenta?.n ?? 0) + 1, telefono: "…" + tel.slice(-4) } };
    }
    // emitir: un documento por ref; si ya está certificado se devuelve el mismo (nunca dos facturas por un documento del teléfono)
    if (b.confirmacion !== CONFIRMACION_TEST) return { status: 400, json: { ok: false, codigo: "CONFIRMACION", error: `Falta la confirmación explícita: ${CONFIRMACION_TEST}` } };
    let doc = await leerDoc();
    if (doc?.estado_fiscal === "certificado") return { status: 200, json: { ok: true, yaEstaba: true, documento: publicoDoc(doc) } };
    const receptor = receptorDe(b.receptor), { lineas, total } = lineasDe(b.lineas);
    if (receptor.tipoId === "CF" && mic(total) >= 2_500n * 1_000_000n) throw new ErrorFelGt("ENTRADA", "Desde Q2,500 la SAT pide NIT o DPI del cliente");
    if (doc) {
      const r = await d.filas<DocFila>(`update felstg.fel_documentos set receptor = $2::text::jsonb, lineas = $3::text::jsonb, total = $4::numeric where id = $1::uuid and estado_fiscal = 'ninguno'
          and not exists (select 1 from felstg.fel_operaciones o where o.documento_id = felstg.fel_documentos.id and o.estado in ('enviando','certificada','desconocida')) returning ${DOC_COLS}`, [doc.id, JSON.stringify(receptor), JSON.stringify(lineas), total]);
      if (r[0]) doc = r[0];
    } else {
      const r = await d.filas<DocFila>(`insert into felstg.fel_documentos (empresa_id, ref, receptor, lineas, total, creado_por) values ($1::uuid, $2::text, $3::text::jsonb, $4::text::jsonb, $5::numeric, $6::uuid)
          on conflict (empresa_id, ref) do nothing returning ${DOC_COLS}`, [ctx.empresa_id, ref, JSON.stringify(receptor), JSON.stringify(lineas), total, ctx.actor]);
      doc = r[0] ?? await leerDoc();
    }
    if (!doc) return { status: 409, json: { ok: false, error: "No se pudo preparar la factura. Intenta de nuevo." } };
    const prep = await servicioDe(canal as Canal, d).preparar(fel, aDocumentoFel(doc));
    const cert = await servicioDe(canal as Canal, d).certificar(fel, aDocumentoFel(doc), { operacionId: prep.operacionId, confirmacion: CONFIRMACION_TEST, referencia: prep.referencia, huellaEmisor: prep.huellaEmisor, formatos: ["XML"] });
    return { status: 200, json: { ok: true, operacion: (cert as { operacion?: { estado?: string } }).operacion?.estado ?? null, documento: publicoDoc(await leerDoc()) } };
  } catch (e) {
    if (e instanceof ErrorFelGt) return { status: e.status, json: { ok: false, codigo: e.codigo, error: e.message, ...(e.errores ? { errores: e.errores } : {}) } };
    throw e;
  }
}
