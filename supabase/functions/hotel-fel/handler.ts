// NEXA Hotel · factura FEL de PRUEBAS (Digifact TEST) desde la cuenta de una reserva. Lógica pura con dependencias inyectables (pruebas: hotel_fel_test.ts).
// Quién puede y qué se factura lo decide PostgreSQL con la sesión de la persona (hot.fel_contexto, SECURITY INVOKER + RLS + core_rls.puede); el envío lo hace el MOTOR DE FEL
// (copia literal en ./_fel) con todas sus garantías: preparación previa, huella del emisor, chequeo previo en Digifact, un solo envío, resultado incierto ⇒ conciliar, nunca reenviar.
import { AUTORIZACION_CICLO, CONFIRMACION_TEST, ErrorFelGt, ServicioFelGt, type ContextoFel, type DocumentoFel } from "./_fel/felgt_servicio.ts";
import type { ReceptorGt } from "./_fel/nuc_gt.ts";
import { ErrorDigifact } from "./_fel/digifact_gt.ts";
import { ivaIncluidoPdf, normalizarFormato, pdfDemo, type FormatoFactura, type FormatoPdf } from "./pdf_hotel.ts";
import { logoDe, logoSubido, type LogoPdf } from "./marcas.ts";
import { AlmacenHotel, type Filas } from "./almacen.ts";
import type { Canal } from "./entorno.ts";
import { conMarca, hospedajePendiente, importesConTurismo, pctTurismo, sinMarca } from "./turismo.ts";
import type { Whatsapp } from "./whatsapp.ts";

export interface LineaHotel { tipo: "Servicio" | "Bien"; descripcion: string; cantidad: string; precioUnitario: string; descuento: string; /** v731 · % de TURISMO HOSPEDAJE incluido en el precio (solo hospedaje) */ turismo?: string }
export interface CtxHotel { empresa_id: string; hotel_id: number; reserva_id: number; codigo: string; estado: string; actor: string | null; puede_certificar: boolean; puede_ver: boolean; cargos: number; saldo: number; lineas: LineaHotel[] }
export interface CtxBusqueda { empresa_id: string; hotel_id: number; actor: string | null; puede_certificar: boolean; puede_ver: boolean }
export interface Deps {
  /** hot.fel_contexto con el JWT de la persona (la base decide). Lanza Error con el mensaje de la base si no puede. */
  contexto(jwt: string, reserva: number): Promise<CtxHotel>;
  /** hot.fel_contexto_hotel con el JWT de la persona: mismos permisos sobre la empresa del hotel, sin reserva (solo para nit/cui). */
  contextoHotel?(jwt: string, hotel: number): Promise<CtxBusqueda>;
  /** Conexión del servidor a la base (solo tablas hot.fel_*). */
  filas: Filas;
  /** Canal de Digifact TEST (secretos del servidor) o el motivo por el que está apagado. */
  canal(): Promise<Canal | { motivo: string }>;
  /** Nombres de región de la función y de la base (para que la pantalla llame en la región de la base). Opcional. */
  regiones?(): { funcion: string | null; base: string | null };
  /** Ida y vuelta de la función a la base («select 1» con la conexión ya abierta), en ms. Opcional: lo usa el sondeo de región. */
  ping?(): Promise<number>;
  /** Trabajo que no debe retrasar la respuesta (p. ej. la medición): en producción EdgeRuntime.waitUntil. Sin él, se espera. */
  enSegundoPlano?(p: Promise<unknown>): void;
  ahora?: () => Date;
  /** v640 · envío de la factura por WhatsApp (Cloud API de Meta, la misma cuenta «Nexa FEL» de Restaurantes) o el motivo por el que está apagado. Opcional (sin él, no hay WhatsApp). */
  whatsapp?(): Whatsapp | { motivo: string };
}
export interface Salida { status: number; json: Record<string, unknown> }
interface DocFila { id: string; empresa_id: string; receptor: ReceptorGt; lineas: LineaHotel[]; total: string; estado_fiscal: string; autorizacion: string | null; serie: string | null; numero: string | null; fecha_certificacion: string | null; parte?: number; concepto?: string | null; enviado?: boolean }

/** cantidad × precio − descuento, en texto decimal de 2 cifras (sin flotantes). */
function centavos(cant: string, precio: string, desc: string): string {
  const m = (t: string) => { const [e, dd = ""] = String(t ?? "0").split("."); return BigInt(e || "0") * 1_000_000n + BigInt(dd.padEnd(6, "0").slice(0, 6)); };
  const v = (m(cant) * m(precio)) / 1_000_000n - m(desc), c = (v + 5_000n) / 10_000n;
  return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;
}
const RE_NIT = /^\d{1,11}[0-9K]$/i, RE_CUI = /^\d{13}$/;
const servicios = new WeakMap<Canal, ServicioFelGt>(), consultasCui = new Map<string, number[]>();
function servicioDe(canal: Canal, d: Deps): ServicioFelGt {
  let s = servicios.get(canal);
  if (!s) {
    s = new ServicioFelGt({
      // la empresa ya se comprobó («habilitado») antes de llegar aquí: HOTEL_FEL_EMPRESA o hot.fel_habilitadas (H27)
      clienteDe: () => canal.cliente, emisorDe: () => canal.emisor,
      almacen: new AlmacenHotel(d.filas),
      // HOTEL_FEL_TEST=habilitado ES la publicación del ciclo de pruebas autorizado por Carlos (como «CICLO-TEST» en FEL); apagarlo retira la autorización
      autorizaPrueba: () => AUTORIZACION_CICLO,
      ...(d.ahora ? { ahora: d.ahora } : {}),
      auditar: async (evento, ctx, det) => { await d.filas("insert into hot.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, $3::text, $4::text::jsonb)", [ctx.empresaId, ctx.actorId, evento.slice(0, 80), JSON.stringify(det)]); },
    });
    servicios.set(canal, s);
  }
  return s;
}
const permisos = (c: CtxHotel): string[] => c.puede_certificar ? ["fiscal.certificar", "fiscal.ver", "borradores.ver", "clientes.ver"] : c.puede_ver ? ["fiscal.ver"] : [];
const DOC_COLS = "id, empresa_id, receptor, lineas, total::text as total, estado_fiscal, autorizacion, serie, numero, fecha_certificacion, parte, concepto";
// H20 · una factura por cada pago (decisión de Carlos 2026-12-05): cada documento es una «parte» de la reserva. «enviado» = ya salió hacia Digifact (no se toca y cuenta como facturado).
const DOC_COLS_E = `${DOC_COLS}, (estado_fiscal = 'certificado' or exists (select 1 from hot.fel_operaciones o where o.documento_id = hot.fel_documentos.id and o.estado in ('enviando','certificada','desconocida'))) as enviado`;
/** importe en centavos (entero) desde texto o número, sin flotantes acumulados */
const aCent = (v: unknown): number => Math.round(Number(v) * 100);
const deCent = (c: number): string => `${Math.trunc(c / 100)}.${String(Math.abs(c % 100)).padStart(2, "0")}`;
const aDocumentoFel = (f: DocFila): DocumentoFel => ({ id: f.id, empresaId: f.empresa_id, estadoPreparacion: "revisado", estadoFiscal: f.estado_fiscal, receptor: f.receptor, tipoDte: "FACT", lineas: f.lineas });
const publicoDoc = (f: DocFila | null) => f ? { estadoFiscal: f.estado_fiscal, total: f.total, receptor: f.receptor, serie: f.serie, numero: f.numero, autorizacion: f.autorizacion, fechaCertificacion: f.fecha_certificacion, parte: f.parte ?? 1, concepto: f.concepto ?? null } : null;

function receptorDe(r: unknown): ReceptorGt {
  const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
  const tipo = String(o.tipoId ?? "").toUpperCase(), id = String(o.id ?? "").trim().toUpperCase().replace(/-/g, ""), nombre = String(o.nombre ?? "").trim().replace(/\s+/g, " ");
  if (tipo === "CF") return { tipoId: "CF", id: "CF", nombre: "Consumidor Final" };
  if (tipo === "NIT" && !RE_NIT.test(id)) throw new ErrorFelGt("ENTRADA", "NIT no válido (sin guiones)");
  if (tipo === "CUI" && !RE_CUI.test(id)) throw new ErrorFelGt("ENTRADA", "El CUI (DPI) debe tener 13 dígitos");
  if (tipo !== "NIT" && tipo !== "CUI") throw new ErrorFelGt("ENTRADA", "Elige NIT, CUI o Consumidor Final");
  if (nombre.length < 2 || nombre.length > 120) throw new ErrorFelGt("ENTRADA", "Escribe el nombre del cliente (como aparece en SAT)");
  return { tipoId: tipo, id, nombre };
}

// v640 · WhatsApp (como Restaurantes): número completo visible para verificar, máximo 5 envíos aceptados por factura, 3 por minuto.
export const MAX_WHATSAPP = 5;
export const telefonoVisible = (e164: string) => e164.length === 11 && e164.startsWith("502") ? `+502 ${e164.slice(3, 7)} ${e164.slice(7)}` : "+" + e164;
export function telefonoE164(t: unknown): string | null {
  const dg = String(t ?? "").replace(/\D/g, ""), n = dg.length === 8 ? "502" + dg : dg;
  return /^[1-9][0-9]{7,14}$/.test(n) ? n : null;
}
const motivoWa = (c: string) => c === "telefono_no_autorizado_en_prueba" ? "Ese teléfono no está autorizado en la cuenta de WhatsApp." : c === "no_tiene_whatsapp" ? "Ese número no tiene WhatsApp." : c === "ventana_24h_cerrada" ? "WhatsApp no permite el mensaje ahora (ventana de 24 h)." : `WhatsApp no aceptó el envío (${c}).`;

/** v663 · factura programada (H26): el SERVIDOR (función hotel-fel-programada, tarea pg_cron con secreto) certifica sin sesión de una persona. El contexto lo arma PostgreSQL
 *  (hot.fel_programada_contexto: quien la programó o quien encendió la opción, con «caja.cobrar» activo); solo se permite «emitir». */
export interface Programada { contexto(reserva: number): Promise<CtxHotel> }
export async function manejar(auth: string | null, cuerpo: string, d: Deps, prog?: Programada): Promise<Salida> {
  const jwt = (auth ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt && !prog) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
  let b: Record<string, unknown>; try { b = JSON.parse(cuerpo || "{}"); } catch { return { status: 400, json: { ok: false, error: "Solicitud no válida." } }; }
  const accion = String(b.accion ?? ""), reserva = Number(b.reserva), hotel = Number(b.hotel);
  if (!["estado", "nit", "cui", "preparar", "certificar", "emitir", "conciliar", "descargar", "calentar", "whatsapp"].includes(accion)) return { status: 400, json: { ok: false, error: "Acción no válida." } };
  // nit/cui también por HOTEL (alta de huésped sin reserva): mismos permisos por la empresa del hotel (hot.fel_contexto_hotel), mismo tope y bitácora
  const porHotel = (accion === "nit" || accion === "cui") && b.reserva == null && b.hotel != null;
  if (porHotel ? !Number.isSafeInteger(hotel) || hotel <= 0 : !Number.isSafeInteger(reserva) || reserva <= 0) return { status: 400, json: { ok: false, error: porHotel ? "Falta el hotel." : "Falta la reserva." } };
  if (porHotel && !d.contextoHotel) return { status: 400, json: { ok: false, error: "Falta la reserva." } };
  if (prog && accion !== "emitir") return { status: 400, json: { ok: false, error: "Acción no válida." } };
  const t0 = performance.now();
  // con EdgeRuntime.waitUntil la medición se termina después de responder; sin él (pruebas) se espera aquí. Nunca falla hacia afuera.
  const segundoPlano = (p: Promise<unknown>): Promise<unknown> => { const q = p.catch(() => {}); if (d.enSegundoPlano) { d.enSegundoPlano(q); return Promise.resolve(); } return q; };
  let ctx: CtxHotel;
  try { ctx = prog ? await prog.contexto(reserva) : porHotel ? { ...(await d.contextoHotel!(jwt, hotel)), reserva_id: 0, codigo: "", estado: "", cargos: 0, saldo: 0, lineas: [] } : await d.contexto(jwt, reserva); }
  catch (e) {
    const m = String((e as Error)?.message ?? "");
    if (/HOTEL_NO_EXISTE|no encontrad/.test(m)) return { status: 404, json: { ok: false, error: porHotel ? "No encontramos ese hotel." : "No encontramos esa reserva." } };
    if (/HOTEL_FEL|HOTEL_SIN_PERMISO|permission denied|42501/.test(m)) return { status: 403, json: { ok: false, error: m.replace(/^.*?HOTEL_\w+:\s*/, "") || "No tienes permiso." } };
    if (/JWT|sesi[oó]n/i.test(m)) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
    throw e;
  }
  if (!ctx.actor) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
  if (!ctx.puede_ver) return { status: 403, json: { ok: false, error: "No tienes permiso para ver la facturación." } };
  const contextoMs = Math.round(performance.now() - t0);
  const fel: ContextoFel = { empresaId: ctx.empresa_id, actorId: ctx.actor, permisos: permisos(ctx) };
  const parteP = b.parte == null ? null : Number(b.parte);
  if (parteP !== null && (!Number.isInteger(parteP) || parteP < 1 || parteP > 99)) return { status: 400, json: { ok: false, error: "Factura no válida." } };
  const leerDocs = async () => await d.filas<DocFila>(`select ${DOC_COLS_E} from hot.fel_documentos where empresa_id = $1::uuid and reserva_id = $2::bigint order by parte`, [ctx.empresa_id, reserva]);
  // sin «parte»: la última factura de la reserva (la de un solo pago, como antes de H20)
  const leerDoc = async (parte: number | null = parteP) => { const ds = await leerDocs(); return (parte === null ? ds[ds.length - 1] : ds.find((x) => Number(x.parte ?? 1) === parte)) ?? null; };
  const facturadoCent = (ds: DocFila[]) => ds.filter((x) => x.enviado).reduce((a, x) => a + aCent(x.total), 0);
  const canal = await d.canal();
  // H27: toda empresa con Hotel tiene la factura de PRUEBAS (hot.fel_habilitadas, se llena al activar el módulo); sin H27 aún, solo las de HOTEL_FEL_EMPRESA
  const enLista = async () => { try { return (await d.filas("select 1 from hot.fel_habilitadas where empresa_id = $1::uuid", [ctx.empresa_id])).length > 0; } catch { return false; } };
  const habilitado = "cliente" in canal && (canal.empresas.includes(ctx.empresa_id) || await enLista());
  const wa = d.whatsapp ? d.whatsapp() : { motivo: "WhatsApp no está habilitado en el servidor." };
  // impresión en hoja carta o ticket térmico (80/58 mm), igual que NEXA FEL: la genera NEXA con los datos GUARDADOS de la factura certificada (rótulo «PRUEBAS»)
  // v727/v729 · Gestión › Configuración › Formato de factura: estilo (hot.config.datos.formato_factura) y logotipo que subió la empresa (logo_factura); sin ellos, el diseño y el logo de siempre. Un error al leerlos nunca impide la factura
  let formatoMemo: Promise<{ estilo?: Partial<FormatoFactura>; logo?: LogoPdf }> | null = null;
  const formatoEmpresa = () => formatoMemo ??= (async () => {
    try {
      const r = (await d.filas<{ f: unknown; l: unknown }>("select datos->'formato_factura' as f, datos->'logo_factura' as l from hot.config where empresa_id = $1::uuid", [ctx.empresa_id]))[0], logo = logoSubido(r?.l);
      return { ...(r?.f && typeof r.f === "object" ? { estilo: normalizarFormato(r.f) } : {}), ...(logo ? { logo } : {}) };
    } catch { return {}; }
  })();
  const pdfDe = async (doc: DocFila, fmt: FormatoPdf): Promise<Uint8Array> => {
    const em = (canal as Canal).emisor.emisor;
    const netos = doc.lineas.map((l) => centavos(l.cantidad, l.precioUnitario, l.descuento)), tur = importesConTurismo(doc.lineas);
    const nombres = (await d.filas<{ hotel: string; empresa: string }>("select h.nombre as hotel, coalesce(e.nombre_comercial, '') || ' ' || coalesce(e.razon_social, '') as empresa from hot.hoteles h left join core.empresas e on e.id = h.empresa_id where h.id = $1::bigint", [ctx.hotel_id]))[0];
    const { estilo, logo: subido } = await formatoEmpresa();
    const logo = subido ?? logoDe(nombres?.hotel ?? "", nombres?.empresa ?? "", em.establecimiento.nombre ?? "");
    return pdfDemo({ ...(logo ? { logo } : {}), ...(estilo ? { estilo } : {}), formato: fmt, modo: "prueba", empresa: em.establecimiento.nombre || em.nombre, nit: em.nit, receptor: doc.receptor.nombre, receptorId: doc.receptor.tipoId === "CF" ? "CF" : `${doc.receptor.tipoId} ${doc.receptor.id}`,
      fecha: String(doc.fecha_certificacion ?? "").slice(0, 10).split("-").reverse().join("/") || "—", numeroBorrador: ctx.codigo || "—", estado: "Certificado en PRUEBAS (Digifact TEST)", serie: doc.serie, numero: doc.numero, autorizacion: doc.autorizacion,
      lineas: doc.lineas.map((l, i) => ({ descripcion: l.descripcion, cantidad: l.cantidad, precio: tur?.precios[i] ?? l.precioUnitario, neto: netos[i] })), subtotal: doc.total, descuento: "0", base: doc.total, iva: tur?.iva ?? ivaIncluidoPdf(netos), total: doc.total });
  };
  // v640 · manda la factura certificada por WhatsApp y lo deja registrado (hot.fel_envios, H23). Nunca lanza: devuelve el resultado.
  const enviarWa = async (doc: DocFila, tel: string, automatico: boolean): Promise<{ ok: boolean; codigo?: string; error?: string; status: number; enviados?: number }> => {
    if (!("enviar" in wa)) return { ok: false, status: 409, error: wa.motivo };
    try {
      const hechos = Number((await d.filas<{ n: string }>("select count(*)::text as n from hot.fel_envios where documento_id = $1::uuid and estado = 'aceptado'", [doc.id]))[0]?.n ?? 0);
      if (hechos >= MAX_WHATSAPP) return { ok: false, status: 429, enviados: hechos, error: `Esta factura ya se envió ${MAX_WHATSAPP} veces por WhatsApp (máximo).` };
      const rec = await d.filas<{ n: string }>("select count(*)::text as n from hot.fel_envios where documento_id = $1::uuid and creado_en > now() - interval '1 minute'", [doc.id]);
      if (Number(rec[0]?.n ?? 0) >= 3) return { ok: false, status: 429, error: "Espera un minuto antes de volver a enviar." };
      const em = (canal as Canal).emisor.emisor;
      const r = await wa.enviar({ telefono: tel, pdf: { nombre: `FACTURA-PRUEBAS-${doc.serie}-${doc.numero}.pdf`, contenido: await pdfDe(doc, (await formatoEmpresa()).estilo?.envio === "ticket" ? "ticket" : "carta") },
        parametros: [doc.receptor.nombre, em.establecimiento.nombre || em.nombre, String(doc.serie), String(doc.numero), `Q${doc.total}`], leyenda: `Factura de pruebas ${doc.serie}-${doc.numero} por Q${doc.total}` });
      await d.filas("insert into hot.fel_envios (empresa_id, reserva_id, documento_id, telefono, estado, codigo, mensaje_id, automatico, actor_id) values ($1::uuid, $2::bigint, $3::uuid, $4::text, $5::text, $6::text, $7::text, $8::boolean, $9::uuid)",
        [ctx.empresa_id, reserva, doc.id, tel, r.estado, "codigo" in r ? r.codigo : null, "mensajeId" in r ? r.mensajeId : null, automatico, ctx.actor]);
      if (r.estado !== "aceptado") return { ok: false, status: 502, codigo: r.codigo, error: motivoWa(r.codigo) };
      return { ok: true, status: 200, enviados: hechos + 1 };
    } catch { return { ok: false, status: 500, error: "No se pudo enviar por WhatsApp." }; }
  };
  // envíos registrados de esta reserva (para la ficha y el cobro); si H23 aún no está, lista vacía
  const leerEnvios = async () => { try { return await d.filas<{ documento_id: string; telefono: string; estado: string; codigo: string | null; automatico: boolean; creado_en: string }>("select documento_id::text, telefono, estado, codigo, automatico, creado_en::text from hot.fel_envios where empresa_id = $1::uuid and reserva_id = $2::bigint order by creado_en", [ctx.empresa_id, reserva]); } catch { return []; } };
  try {
    if (accion === "estado") {
      const ds = await leerDocs(), doc = (parteP === null ? ds[ds.length - 1] : ds.find((x) => Number(x.parte ?? 1) === parteP)) ?? null, fac = facturadoCent(ds);
      const ops = habilitado && doc ? await servicioDe(canal as Canal, d).estadoDocumento(fel, doc.id) : [];
      const envs = ds.length ? await leerEnvios() : [], partePorDoc = new Map(ds.map((x) => [x.id, Number(x.parte ?? 1)]));
      const envios = envs.map((e) => ({ parte: partePorDoc.get(e.documento_id) ?? null, telefono: telefonoVisible(e.telefono), estado: e.estado, motivo: e.estado === "aceptado" ? null : motivoWa(e.codigo ?? "error"), automatico: e.automatico, fecha: e.creado_en }));
      return { status: 200, json: { ok: true, habilitado, whatsapp: "enviar" in wa, envios, ...(habilitado ? {} : { motivo: "cliente" in canal ? "La factura de pruebas no está habilitada para esta empresa." : canal.motivo }), puedeCertificar: ctx.puede_certificar,
        ambiente: "test", reserva: { codigo: ctx.codigo, estado: ctx.estado, cargos: ctx.cargos, saldo: ctx.saldo, lineas: ctx.lineas }, documento: publicoDoc(doc), operaciones: ops,
        documentos: ds.map(publicoDoc), facturado: deCent(fac), porFacturar: deCent(Math.max(0, aCent(ctx.cargos) - fac)) } };
    }
    if (!habilitado) return { status: 409, json: { ok: false, error: "cliente" in canal ? "La factura de pruebas no está habilitada para esta empresa." : canal.motivo } };
    const s = servicioDe(canal as Canal, d);
    if (accion === "nit") return { status: 200, json: { ok: true, ...(await s.consultarNit(fel, b.nit)) } };
    if (accion === "cui") {   // nombre REAL por DPI en Digifact (SHARED_GETINFOCUI, mismo cliente de FEL). Dato personal: el CUI no se registra ni se devuelve; tope por empresa y minuto
      if (!ctx.puede_certificar) return { status: 403, json: { ok: false, error: "Tu rol no puede consultar clientes para facturar." } };
      const cui = String(b.cui ?? "").replace(/[\s-]+/g, ""); if (!RE_CUI.test(cui)) return { status: 400, json: { ok: false, error: "El DPI debe tener 13 dígitos." } };
      const t = Date.now(), v = (consultasCui.get(ctx.empresa_id) ?? []).filter((x) => t - x < 60_000); if (v.length >= 5) return { status: 429, json: { ok: false, error: "Demasiadas consultas de DPI; espera un minuto." } };
      v.push(t); consultasCui.set(ctx.empresa_id, v);
      let r; try { r = await (canal as Canal).cliente.consultarCui(cui); } catch (e) { return { status: 502, json: { ok: false, error: e instanceof ErrorDigifact ? e.message : "No se pudo consultar el DPI en Digifact." } }; }
      await d.filas("insert into hot.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, 'digifact_test.cui_consultado', $3::text::jsonb)", [ctx.empresa_id, ctx.actor, JSON.stringify({ encontrado: r.encontrado })]);
      return { status: 200, json: { ok: true, encontrado: r.encontrado, ...(r.encontrado ? { nombre: r.nombre } : {}) } };
    }
    if (accion === "descargar") {
      const doc = await leerDoc(); if (!doc) return { status: 404, json: { ok: false, error: "Esta reserva aún no tiene factura." } };
      if (["carta", "mediacarta", "ticket", "ticket58"].includes(String(b.tipo))) {   // impresión en hoja carta o ticket térmico (80/58 mm), igual que NEXA FEL: la genera NEXA con los datos GUARDADOS de la factura certificada (rótulo «PRUEBAS»)
        if (doc.estado_fiscal !== "certificado") return { status: 409, json: { ok: false, error: "La factura aún no está certificada." } };
        const fmt = String(b.tipo) as FormatoPdf, bytes = await pdfDe(doc, fmt);
        await d.filas("insert into hot.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, 'documento.impreso', $3::text::jsonb)", [ctx.empresa_id, ctx.actor, JSON.stringify({ documento: doc.id, formato: fmt })]);
        let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { status: 200, json: { ok: true, nombre: `FACTURA-PRUEBAS-${doc.serie}-${doc.numero}-${fmt.toUpperCase()}.pdf`, mime: "application/pdf", base64: btoa(bin) } };
      }
      const a = await s.descargar(fel, doc.id, b.tipo === "xml" ? "xml" : "pdf");
      let bin = ""; for (let i = 0; i < a.contenido.length; i += 0x8000) bin += String.fromCharCode(...a.contenido.subarray(i, i + 0x8000));
      return { status: 200, json: { ok: true, nombre: a.nombre, mime: a.mime, base64: btoa(bin) } };
    }
    if (accion === "conciliar") { const k = await s.conciliar(fel, b.operacionId) as Record<string, unknown> & { operacion?: { documentoId?: string } }; const ds = await leerDocs(), dc = ds.find((x) => x.id === k.operacion?.documentoId) ?? (parteP === null ? ds[ds.length - 1] : ds.find((x) => Number(x.parte ?? 1) === parteP)); return { status: 200, json: { ok: true, ...k, documento: publicoDoc(dc ?? null) } }; }
    // calentamiento (como NEXA FEL): token de Digifact y, si se pide, UNA consulta de solo lectura con referencia al azar mientras se llena el check-in o el cobro. No certifica ni toca documentos; nunca falla hacia afuera.
    if (accion === "calentar") {
      const regiones = d.regiones?.() ?? null;
      // v563 · sondeo de región: la pantalla llama a «calentar» en varias regiones UNA vez por semana y se queda con la más rápida (la base y Digifact). Solo mide: token de Digifact, «select 1» y la misma
      // consulta de solo lectura del calentamiento (referencia al azar que no existe). No envía ni toca documentos; queda en la bitácora solo con milisegundos y el nombre de la región.
      if (b.sondeo === true && ctx.puede_certificar) {
        let dbMs: number | null = null, digifactMs: number | null = null;
        try { await s.precalentarSesion(fel); dbMs = d.ping ? await d.ping() : null; const t = performance.now(); await s.calentar(fel, { consulta: true }); const m = Math.round(performance.now() - t); digifactMs = m >= 20 ? m : null; } catch { /* solo mide */ }
        const sondeo = { region: regiones?.funcion ?? null, contextoMs, dbMs, digifactMs };
        await segundoPlano(d.filas("insert into hot.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, 'hotel.sondeo', $3::text::jsonb)", [ctx.empresa_id, ctx.actor, JSON.stringify(sondeo)]));
        return { status: 200, json: { ok: true, regiones, sondeo } };
      }
      // v566: también abre la conexión a la base (select 1) a la vez que Digifact: tras unos minutos sin uso la primera factura pagaba la reconexión (preparar 0,8 s en vez de 0,03 s)
      if (ctx.puede_certificar) { await Promise.all([s.calentar(fel, { consulta: b.consulta === true }).catch(() => {}), d.ping ? d.ping().catch(() => 0) : null]); }
      return { status: 200, json: { ok: true, regiones } };
    }
    if (!ctx.puede_certificar) return { status: 403, json: { ok: false, error: "Tu rol no puede emitir facturas (requiere cobrar en caja)." } };
    // v640 · enviar (o reenviar) por WhatsApp una factura certificada de la estadía
    if (accion === "whatsapp") {
      const tel = telefonoE164(b.telefono); if (!tel) return { status: 400, json: { ok: false, error: "Escribe un teléfono válido (8 dígitos o con código de país)." } };
      const doc = await leerDoc(); if (!doc || doc.estado_fiscal !== "certificado") return { status: 409, json: { ok: false, error: "Primero certifica la factura." } };
      const r = await enviarWa(doc, tel, false);
      return { status: r.status, json: r.ok ? { ok: true, enviado: true, telefono: telefonoVisible(tel), enviados: r.enviados, maximo: MAX_WHATSAPP } : { ok: false, error: r.error, ...(r.codigo ? { codigo: r.codigo } : {}), ...(r.enviados != null ? { enviados: r.enviados, maximo: MAX_WHATSAPP } : {}) } };
    }
    // v661 · no show (decisión de Carlos 15-dic-2026): la noche que se retiene del anticipo se factura como hospedaje
    if (!["en_casa", "salida", "no_show"].includes(ctx.estado)) return { status: 409, json: { ok: false, error: "Solo se factura una reserva en casa, con salida o no presentada (la noche retenida)." } };
    if (!(Number(ctx.cargos) > 0) || !ctx.lineas.length) return { status: 409, json: { ok: false, error: "La cuenta no tiene cargos para facturar." } };
    // preparar (y «emitir» = preparar + certificar en UNA llamada, como «certificar-todo» de NEXA FEL: un viaje menos; mismas garantías y misma confirmación explícita)
    // v731 · el hospedaje se certifica con IVA y TURISMO HOSPEDAJE (porcentaje de Gestión › Configuración del hotel; 0 = sin turismo; sin política guardada, 10 %)
    const turismoHotel = async () => { const p = (await d.filas<{ t: string }>("select turismo::text as t from hot.politicas where hotel_id = $1::bigint", [ctx.hotel_id]))[0]; return pctTurismo(p ? p.t : 10); };
    type OpT = { estado?: string; resultado?: { codigo?: string; mensaje?: string } };
    const anotaTurismo = (doc: DocFila, op: OpT, soloIva: boolean) => d.filas("insert into hot.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, 'hotel.turismo_rechazado', $3::text::jsonb)",
      [ctx.empresa_id, ctx.actor, JSON.stringify({ documento: doc.id, codigo: op.resultado?.codigo ?? null, mensaje: String(op.resultado?.mensaje ?? "").slice(0, 200), soloIva })]);
    const prepararDoc = async (sinTurismo = false) => {
      const receptor = receptorDe(b.receptor);
      // H20 · qué se factura: el MONTO de un pago (check-in o «Cobrar» por noches) o, sin monto, lo que falta por facturar de la estadía.
      // Nunca más de lo pagado ni más de los cargos: la suma de las facturas no puede pasar de la cuenta.
      const [ds, pctHotel] = await Promise.all([leerDocs(), sinTurismo ? null : turismoHotel()]);
      // la última parte que aún no salió hacia Digifact se reutiliza (se actualiza); si no hay, se crea la siguiente parte
      const abierta = [...ds].reverse().find((x) => !x.enviado);
      // si el certificador ya rechazó ESTE documento con turismo («revisar y certificar»), se prepara solo con IVA
      const pct = pctHotel && abierta && (await d.filas("select 1 from hot.fel_bitacora where empresa_id = $1::uuid and evento = 'hotel.turismo_rechazado' and detalle->>'documento' = $2::text and detalle->>'soloIva' = 'true' limit 1", [ctx.empresa_id, abierta.id])).length ? null : pctHotel;
      const fac = facturadoCent(ds), cargos = aCent(ctx.cargos), pagado = cargos - aCent(ctx.saldo);
      const concepto = typeof b.concepto === "string" && b.concepto.trim() ? b.concepto.trim().replace(/\s+/g, " ").slice(0, 120) : null;
      let lineas: LineaHotel[], total: number, conc: string | null;
      const una = (texto: string, c: number, turismo?: string): LineaHotel => ({ tipo: "Servicio", descripcion: `${texto} · ${ctx.codigo}`.slice(0, 120), cantidad: "1", precioUnitario: deCent(c), descuento: "0", ...(turismo ? { turismo } : {}) });
      // una parte de la cuenta: primero cubre el hospedaje sin facturar (con turismo) y el resto son consumos (solo IVA)
      const partes = (texto: string, c: number, textoHosp = texto): LineaHotel[] => {
        const h = pct ? Math.min(c, hospedajePendiente(ctx.lineas, ds.filter((x) => x.enviado).map((x) => x.lineas))) : 0;
        return h <= 0 ? [una(texto, c)] : h === c ? [una(texto, c, pct!)] : [una(textoHosp, h, pct!), una("Consumos de la estadía", c - h)];
      };
      // «todoPagado»: lo pagado que aún no tiene factura (el cobro de este momento más un anticipo sin facturar)
      if (b.monto != null || b.todoPagado === true) {
        const m = b.todoPagado === true ? pagado - fac : aCent(b.monto);
        if (b.todoPagado === true && m <= 0) throw new ErrorFelGt("ESTADO", "No hay pagos sin factura en esta estadía");
        if (!Number.isFinite(m) || m <= 0) throw new ErrorFelGt("ENTRADA", "Monto de la factura no válido");
        if (m > pagado - fac) throw new ErrorFelGt("ENTRADA", `Solo se puede facturar lo pagado que aún no tiene factura (Q${deCent(Math.max(0, pagado - fac))})`);
        total = m; conc = concepto ?? "Pago a cuenta de la estadía";
        // si el pago cubre la cuenta completa y no hay facturas antes, va con el detalle de la cuenta (como antes de H20)
        if (fac === 0 && m === cargos) { conc = concepto; lineas = conMarca(ctx.lineas, pct); } else lineas = partes(conc, m);
      } else if (fac === 0) { total = cargos; conc = concepto; lineas = conMarca(ctx.lineas, pct); }   // sin facturas previas: la cuenta completa con su detalle (igual que antes)
      else {
        total = cargos - fac; if (total <= 0) throw new ErrorFelGt("ESTADO", "La estadía ya está facturada completa");
        conc = concepto ?? "Saldo de la estadía (consumos y noches pendientes)";
        lineas = partes(conc, total, concepto ?? "Hospedaje pendiente");
      }
      const parte = abierta ? Number(abierta.parte ?? 1) : (ds.length ? Math.max(...ds.map((x) => Number(x.parte ?? 1))) + 1 : 1);
      const up = abierta
        ? await d.filas<DocFila>(`update hot.fel_documentos set receptor = $2::text::jsonb, lineas = $3::text::jsonb, total = $4::numeric, concepto = $5::text where id = $1::uuid and estado_fiscal = 'ninguno'
            and not exists (select 1 from hot.fel_operaciones o where o.documento_id = hot.fel_documentos.id and o.estado in ('enviando','certificada','desconocida')) returning ${DOC_COLS}`, [abierta.id, JSON.stringify(receptor), JSON.stringify(lineas), deCent(total), conc])
        : await d.filas<DocFila>(`insert into hot.fel_documentos (empresa_id, hotel_id, reserva_id, receptor, lineas, total, creado_por, parte, concepto) values ($1::uuid, $2::bigint, $3::bigint, $4::text::jsonb, $5::text::jsonb, $6::numeric, $7::uuid, $8::smallint, $9::text)
            on conflict (reserva_id, parte) do nothing returning ${DOC_COLS}`, [ctx.empresa_id, ctx.hotel_id, reserva, JSON.stringify(receptor), JSON.stringify(lineas), deCent(total), ctx.actor, parte, conc]);
      const doc = up[0] ?? await leerDoc(parte); if (!doc) throw new ErrorFelGt("ESTADO", "No se pudo preparar el documento");
      if (doc.estado_fiscal !== "ninguno" || aCent(doc.total) !== total || doc.lineas.length !== lineas.length) throw new ErrorFelGt("ESTADO", "Otra persona está facturando esta estadía; vuelve a intentarlo");
      // la sesión de Digifact se precalienta EN PARALELO con la preparación (no envía nada; nunca falla hacia afuera)
      const [r] = await Promise.all([s.preparar(fel, aDocumentoFel(doc), { correo: b.correo }), s.precalentarSesion(fel)]);
      return { doc, r };
    };
    if (accion === "preparar") { const { doc, r } = await prepararDoc(); return { status: 200, json: { ok: true, preparacion: r, lineas: doc.lineas } }; }
    if (accion === "emitir") {
      if (b.confirmacion !== CONFIRMACION_TEST) return { status: 400, json: { ok: false, codigo: "CONFIRMACION", error: `Falta la confirmación explícita: escribe ${CONFIRMACION_TEST}` } };
      const tp = performance.now(); let { doc, r } = await prepararDoc(); const prepararMs = Math.round(performance.now() - tp);
      // v561: solo el XML en la misma respuesta (el documento fiscal). El PDF de Digifact no se usa para imprimir (Hotel arma su ticket y carta) y se trae de Digifact al pedirlo («PDF de Digifact»):
      // Digifact responde antes y no se guardan ~120 KB antes de contestar. Es un caso previsto y reparable del motor de FEL.
      const certificar = () => s.certificar(fel, aDocumentoFel(doc), { operacionId: r.operacionId, confirmacion: CONFIRMACION_TEST, referencia: r.referencia, huellaEmisor: r.huellaEmisor, correo: b.correo, formatos: ["XML"] });
      let c = await certificar(), avisoTurismo: string | undefined;
      // v731 · si el certificador RECHAZA (rechazo confirmado: no existe ningún documento) una factura con turismo, se intenta UNA vez solo con IVA, como antes de v731, y se avisa. Un resultado incierto nunca se reenvía.
      const op1 = (c as { operacion?: OpT }).operacion;
      if (op1?.estado === "rechazada" && doc.lineas.some((l) => l.turismo)) {
        ({ doc, r } = await prepararDoc(true)); c = await certificar();
        const ok = (c as { operacion?: OpT }).operacion?.estado === "certificada";
        await anotaTurismo(doc, op1, ok);
        if (ok) avisoTurismo = `Digifact no aceptó el impuesto de turismo y la factura salió solo con IVA. Motivo: ${op1.resultado?.mensaje || "sin detalle"}`;
      }
      // v563: el documento certificado se arma con lo que ya se sabe (la fila preparada + el resultado que se acaba de aplicar), sin volver a leerlo; si no se aplicó, se lee como antes
      const cc = c as { tiempoDigifactMs?: number; prevueloMs?: number; aplicacion?: string; operacion?: { estado?: string; resultado?: Record<string, string> } }, rs = cc.operacion?.resultado;
      const documento = cc.operacion?.estado === "certificada" && (cc.aplicacion === "aplicada" || cc.aplicacion === "ya_aplicada") && rs?.autorizacion
        ? { ...publicoDoc(doc)!, estadoFiscal: "certificado", serie: rs.serie ?? null, numero: rs.numero ?? null, autorizacion: rs.autorizacion, fechaCertificacion: rs.fechaCertificacion ?? null }
        : publicoDoc(await leerDoc(Number(doc.parte ?? 1)));
      // v640 · si la estadía pide WhatsApp, la factura certificada se manda sola DESPUÉS de responder (no retrasa el cobro); queda en hot.fel_envios y la ficha lo muestra
      let whatsapp: Record<string, unknown> | undefined;
      const telWa = b.whatsapp == null || b.whatsapp === "" ? null : telefonoE164(b.whatsapp);
      if (b.whatsapp != null && b.whatsapp !== "") {
        if (!telWa) whatsapp = { enviado: false, error: "El teléfono de WhatsApp no es válido." };
        else if (!("enviar" in wa)) whatsapp = { enviado: false, error: wa.motivo };
        else if (documento?.estadoFiscal !== "certificado") whatsapp = { enviado: false, error: "La factura aún no está certificada; se envía cuando se certifique." };
        else {
          whatsapp = { pendiente: true, telefono: telefonoVisible(telWa) };
          const parte = Number(doc.parte ?? 1);
          await segundoPlano((async () => { const dc = await leerDoc(parte); if (dc && dc.estado_fiscal === "certificado") await enviarWa(dc, telWa, true); })());
        }
      }
      // medición (como NEXA FEL): cuánto es de la base/función y cuánto de Digifact; solo milisegundos y nombres de región (sin datos personales). Queda en la bitácora para medir en producción.
      const ms = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 600_000 ? Math.round(v) : null, cli = (b.cliente && typeof b.cliente === "object" ? b.cliente : {}) as Record<string, unknown>;
      const tiempos = { contextoMs, prepararMs, digifactMs: cc.tiempoDigifactMs ?? null, prevueloMs: cc.prevueloMs ?? null, totalMs: Math.round(performance.now() - t0), ...(d.regiones ? { region: d.regiones().funcion, regionBase: d.regiones().base } : {}),
        ...(ms(cli.antesMs) !== null ? { clienteAntesMs: ms(cli.antesMs) } : {}), ...(typeof cli.region === "string" ? { regionPedida: cli.region.slice(0, 20) } : {}),
        // v565: lo que midió el teléfono en la factura ANTERIOR (ida y vuelta a la función y total del servidor): la diferencia es la red
        ...(cli.ultimo && typeof cli.ultimo === "object" && ms((cli.ultimo as Record<string, unknown>).fnMs) !== null ? { ultimoFnMs: ms((cli.ultimo as Record<string, unknown>).fnMs), ultimoTotalMs: ms((cli.ultimo as Record<string, unknown>).totalMs), ultimoAntesMs: ms((cli.ultimo as Record<string, unknown>).antesMs) } : {}) };
      // v563: la medición se guarda DESPUÉS de responder (no retrasa la factura); nunca la bloquea
      await segundoPlano(d.filas("insert into hot.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, 'hotel.tiempos', $3::text::jsonb)", [ctx.empresa_id, ctx.actor, JSON.stringify(tiempos)]));
      return { status: 200, json: { ok: true, ...c, preparacion: r, documento, tiempos, ...(avisoTurismo ? { avisoTurismo } : {}), ...(whatsapp ? { whatsapp } : {}) } };
    }
    // certificar: lo que se envía es EXACTAMENTE lo preparado, y la cuenta no debe haber cambiado desde entonces
    const doc = await leerDoc(); if (!doc) return { status: 404, json: { ok: false, error: "Primero revisa la factura." } };
    if (doc.estado_fiscal === "ninguno" && !doc.concepto && Number(doc.parte ?? 1) === 1 && JSON.stringify(sinMarca(doc.lineas)) !== JSON.stringify(ctx.lineas)) return { status: 409, json: { ok: false, codigo: "DOCUMENTO_CAMBIO", error: "La cuenta cambió desde que revisaste la factura: vuelve a revisarla." } };
    const r = await s.certificar(fel, aDocumentoFel(doc), { operacionId: b.operacionId, confirmacion: b.confirmacion === CONFIRMACION_TEST ? CONFIRMACION_TEST : b.confirmacion, referencia: b.referencia, huellaEmisor: b.huellaEmisor, correo: b.correo });
    const opR = (r as { operacion?: OpT }).operacion;
    if (opR?.estado === "rechazada" && doc.lineas.some((l) => l.turismo)) await anotaTurismo(doc, opR, true);
    return { status: 200, json: { ok: true, ...r, documento: publicoDoc(await leerDoc(Number(doc.parte ?? 1))) } };
  } catch (e) {
    if (e instanceof ErrorFelGt) return { status: e.status, json: { ok: false, codigo: e.codigo, error: e.message, ...(e.errores ? { errores: e.errores } : {}) } };
    throw e;
  }
}
