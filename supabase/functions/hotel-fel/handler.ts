// NEXA Hotel · factura FEL de PRUEBAS (Digifact TEST) desde la cuenta de una reserva. Lógica pura con dependencias inyectables (pruebas: hotel_fel_test.ts).
// Quién puede y qué se factura lo decide PostgreSQL con la sesión de la persona (hot.fel_contexto, SECURITY INVOKER + RLS + core_rls.puede); el envío lo hace el MOTOR DE FEL
// (copia literal en ./_fel) con todas sus garantías: preparación previa, huella del emisor, chequeo previo en Digifact, un solo envío, resultado incierto ⇒ conciliar, nunca reenviar.
import { AUTORIZACION_CICLO, CONFIRMACION_TEST, ErrorFelGt, ServicioFelGt, type ContextoFel, type DocumentoFel } from "./_fel/felgt_servicio.ts";
import type { ReceptorGt } from "./_fel/nuc_gt.ts";
import { ErrorDigifact } from "./_fel/digifact_gt.ts";
import { ivaIncluidoPdf, normalizarFormato, pdfDemo, type FormatoFactura, type FormatoPdf } from "./pdf_hotel.ts";
import { logoDe } from "./marcas.ts";
import { AlmacenHotel, type Filas } from "./almacen.ts";
import type { Canal } from "./entorno.ts";

export interface LineaHotel { tipo: "Servicio" | "Bien"; descripcion: string; cantidad: string; precioUnitario: string; descuento: string }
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
      clienteDe: (e) => (canal.empresas.includes(e) ? canal.cliente : null), emisorDe: (e) => (canal.empresas.includes(e) ? canal.emisor : null),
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

export async function manejar(auth: string | null, cuerpo: string, d: Deps): Promise<Salida> {
  const jwt = (auth ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return { status: 401, json: { ok: false, error: "Inicia sesión de nuevo." } };
  let b: Record<string, unknown>; try { b = JSON.parse(cuerpo || "{}"); } catch { return { status: 400, json: { ok: false, error: "Solicitud no válida." } }; }
  const accion = String(b.accion ?? ""), reserva = Number(b.reserva), hotel = Number(b.hotel);
  if (!["estado", "nit", "cui", "preparar", "certificar", "emitir", "conciliar", "descargar", "calentar"].includes(accion)) return { status: 400, json: { ok: false, error: "Acción no válida." } };
  // nit/cui también por HOTEL (alta de huésped sin reserva): mismos permisos por la empresa del hotel (hot.fel_contexto_hotel), mismo tope y bitácora
  const porHotel = (accion === "nit" || accion === "cui") && b.reserva == null && b.hotel != null;
  if (porHotel ? !Number.isSafeInteger(hotel) || hotel <= 0 : !Number.isSafeInteger(reserva) || reserva <= 0) return { status: 400, json: { ok: false, error: porHotel ? "Falta el hotel." : "Falta la reserva." } };
  if (porHotel && !d.contextoHotel) return { status: 400, json: { ok: false, error: "Falta la reserva." } };
  const t0 = performance.now();
  // con EdgeRuntime.waitUntil la medición se termina después de responder; sin él (pruebas) se espera aquí. Nunca falla hacia afuera.
  const segundoPlano = (p: Promise<unknown>): Promise<unknown> => { const q = p.catch(() => {}); if (d.enSegundoPlano) { d.enSegundoPlano(q); return Promise.resolve(); } return q; };
  let ctx: CtxHotel;
  try { ctx = porHotel ? { ...(await d.contextoHotel!(jwt, hotel)), reserva_id: 0, codigo: "", estado: "", cargos: 0, saldo: 0, lineas: [] } : await d.contexto(jwt, reserva); }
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
  const habilitado = "cliente" in canal && canal.empresas.includes(ctx.empresa_id);
  try {
    if (accion === "estado") {
      const ds = await leerDocs(), doc = (parteP === null ? ds[ds.length - 1] : ds.find((x) => Number(x.parte ?? 1) === parteP)) ?? null, fac = facturadoCent(ds);
      const ops = habilitado && doc ? await servicioDe(canal as Canal, d).estadoDocumento(fel, doc.id) : [];
      return { status: 200, json: { ok: true, habilitado, ...(habilitado ? {} : { motivo: "cliente" in canal ? "La factura de pruebas no está habilitada para esta empresa." : canal.motivo }), puedeCertificar: ctx.puede_certificar,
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
        const em = (canal as Canal).emisor.emisor, fmt = String(b.tipo) as FormatoPdf;
        const netos = doc.lineas.map((l) => centavos(l.cantidad, l.precioUnitario, l.descuento));
        const nombres = (await d.filas<{ hotel: string; empresa: string }>("select h.nombre as hotel, coalesce(e.nombre_comercial, '') || ' ' || coalesce(e.razon_social, '') as empresa from hot.hoteles h left join core.empresas e on e.id = h.empresa_id where h.id = $1::bigint", [ctx.hotel_id]))[0];
        const logo = logoDe(nombres?.hotel ?? "", nombres?.empresa ?? "", em.establecimiento.nombre ?? "");
        let formatoMemo: Promise<Partial<FormatoFactura> | undefined> | null = null;
    const formatoEmpresa = () => formatoMemo ??= (async (): Promise<Partial<FormatoFactura> | undefined> => {   // Ajustes › Formato de factura (config.datos.formato_factura); sin él, el diseño de siempre. Un error al leerlo nunca impide la factura
          try { const f = (await d.filas<{ f: unknown }>("select datos->'formato_factura' as f from hot.config where empresa_id = $1::uuid", [ctx.empresa_id]))[0]?.f; return f && typeof f === "object" ? normalizarFormato(f) : undefined; } catch { return undefined; }
        })();
        const estilo = await formatoEmpresa();
        const bytes = pdfDemo({ ...(logo ? { logo } : {}), ...(estilo ? { estilo } : {}), formato: fmt, modo: "prueba", empresa: em.establecimiento.nombre || em.nombre, nit: em.nit, receptor: doc.receptor.nombre, receptorId: doc.receptor.tipoId === "CF" ? "CF" : `${doc.receptor.tipoId} ${doc.receptor.id}`,
          fecha: String(doc.fecha_certificacion ?? "").slice(0, 10).split("-").reverse().join("/") || "—", numeroBorrador: ctx.codigo || "—", estado: "Certificado en PRUEBAS (Digifact TEST)", serie: doc.serie, numero: doc.numero, autorizacion: doc.autorizacion,
          lineas: doc.lineas.map((l, i) => ({ descripcion: l.descripcion, cantidad: l.cantidad, precio: l.precioUnitario, neto: netos[i] })), subtotal: doc.total, descuento: "0", base: doc.total, iva: ivaIncluidoPdf(netos), total: doc.total });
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
    if (!["en_casa", "salida"].includes(ctx.estado)) return { status: 409, json: { ok: false, error: "Solo se factura una reserva en casa o con salida." } };
    if (!(Number(ctx.cargos) > 0) || !ctx.lineas.length) return { status: 409, json: { ok: false, error: "La cuenta no tiene cargos para facturar." } };
    // preparar (y «emitir» = preparar + certificar en UNA llamada, como «certificar-todo» de NEXA FEL: un viaje menos; mismas garantías y misma confirmación explícita)
    const prepararDoc = async () => {
      const receptor = receptorDe(b.receptor);
      // H20 · qué se factura: el MONTO de un pago (check-in o «Cobrar» por noches) o, sin monto, lo que falta por facturar de la estadía.
      // Nunca más de lo pagado ni más de los cargos: la suma de las facturas no puede pasar de la cuenta.
      const ds = await leerDocs(), fac = facturadoCent(ds), cargos = aCent(ctx.cargos), pagado = cargos - aCent(ctx.saldo);
      const concepto = typeof b.concepto === "string" && b.concepto.trim() ? b.concepto.trim().replace(/\s+/g, " ").slice(0, 120) : null;
      let lineas: LineaHotel[], total: number, conc: string | null;
      // «todoPagado»: lo pagado que aún no tiene factura (el cobro de este momento más un anticipo sin facturar)
      if (b.monto != null || b.todoPagado === true) {
        const m = b.todoPagado === true ? pagado - fac : aCent(b.monto);
        if (b.todoPagado === true && m <= 0) throw new ErrorFelGt("ESTADO", "No hay pagos sin factura en esta estadía");
        if (!Number.isFinite(m) || m <= 0) throw new ErrorFelGt("ENTRADA", "Monto de la factura no válido");
        if (m > pagado - fac) throw new ErrorFelGt("ENTRADA", `Solo se puede facturar lo pagado que aún no tiene factura (Q${deCent(Math.max(0, pagado - fac))})`);
        total = m; conc = concepto ?? "Pago a cuenta de la estadía";
        // si el pago cubre la cuenta completa y no hay facturas antes, va con el detalle de la cuenta (como antes de H20)
        if (fac === 0 && m === cargos) { conc = concepto; lineas = ctx.lineas; } else lineas = [{ tipo: "Servicio", descripcion: `${conc} · ${ctx.codigo}`.slice(0, 120), cantidad: "1", precioUnitario: deCent(m), descuento: "0" }];
      } else if (fac === 0) { total = cargos; conc = concepto; lineas = ctx.lineas; }   // sin facturas previas: la cuenta completa con su detalle (igual que antes)
      else {
        total = cargos - fac; if (total <= 0) throw new ErrorFelGt("ESTADO", "La estadía ya está facturada completa");
        conc = concepto ?? "Saldo de la estadía (consumos y noches pendientes)";
        lineas = [{ tipo: "Servicio", descripcion: `${conc} · ${ctx.codigo}`.slice(0, 120), cantidad: "1", precioUnitario: deCent(total), descuento: "0" }];
      }
      // la última parte que aún no salió hacia Digifact se reutiliza (se actualiza); si no hay, se crea la siguiente parte
      const abierta = [...ds].reverse().find((x) => !x.enviado), parte = abierta ? Number(abierta.parte ?? 1) : (ds.length ? Math.max(...ds.map((x) => Number(x.parte ?? 1))) + 1 : 1);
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
      const tp = performance.now(), { doc, r } = await prepararDoc(), prepararMs = Math.round(performance.now() - tp);
      // v561: solo el XML en la misma respuesta (el documento fiscal). El PDF de Digifact no se usa para imprimir (Hotel arma su ticket y carta) y se trae de Digifact al pedirlo («PDF de Digifact»):
      // Digifact responde antes y no se guardan ~120 KB antes de contestar. Es un caso previsto y reparable del motor de FEL.
      const c = await s.certificar(fel, aDocumentoFel(doc), { operacionId: r.operacionId, confirmacion: CONFIRMACION_TEST, referencia: r.referencia, huellaEmisor: r.huellaEmisor, correo: b.correo, formatos: ["XML"] });
      // v563: el documento certificado se arma con lo que ya se sabe (la fila preparada + el resultado que se acaba de aplicar), sin volver a leerlo; si no se aplicó, se lee como antes
      const cc = c as { tiempoDigifactMs?: number; prevueloMs?: number; aplicacion?: string; operacion?: { estado?: string; resultado?: Record<string, string> } }, rs = cc.operacion?.resultado;
      const documento = cc.operacion?.estado === "certificada" && (cc.aplicacion === "aplicada" || cc.aplicacion === "ya_aplicada") && rs?.autorizacion
        ? { ...publicoDoc(doc)!, estadoFiscal: "certificado", serie: rs.serie ?? null, numero: rs.numero ?? null, autorizacion: rs.autorizacion, fechaCertificacion: rs.fechaCertificacion ?? null }
        : publicoDoc(await leerDoc(Number(doc.parte ?? 1)));
      // medición (como NEXA FEL): cuánto es de la base/función y cuánto de Digifact; solo milisegundos y nombres de región (sin datos personales). Queda en la bitácora para medir en producción.
      const ms = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 600_000 ? Math.round(v) : null, cli = (b.cliente && typeof b.cliente === "object" ? b.cliente : {}) as Record<string, unknown>;
      const tiempos = { contextoMs, prepararMs, digifactMs: cc.tiempoDigifactMs ?? null, prevueloMs: cc.prevueloMs ?? null, totalMs: Math.round(performance.now() - t0), ...(d.regiones ? { region: d.regiones().funcion, regionBase: d.regiones().base } : {}),
        ...(ms(cli.antesMs) !== null ? { clienteAntesMs: ms(cli.antesMs) } : {}), ...(typeof cli.region === "string" ? { regionPedida: cli.region.slice(0, 20) } : {}),
        // v565: lo que midió el teléfono en la factura ANTERIOR (ida y vuelta a la función y total del servidor): la diferencia es la red
        ...(cli.ultimo && typeof cli.ultimo === "object" && ms((cli.ultimo as Record<string, unknown>).fnMs) !== null ? { ultimoFnMs: ms((cli.ultimo as Record<string, unknown>).fnMs), ultimoTotalMs: ms((cli.ultimo as Record<string, unknown>).totalMs), ultimoAntesMs: ms((cli.ultimo as Record<string, unknown>).antesMs) } : {}) };
      // v563: la medición se guarda DESPUÉS de responder (no retrasa la factura); nunca la bloquea
      await segundoPlano(d.filas("insert into hot.fel_bitacora (empresa_id, actor_id, evento, detalle) values ($1::uuid, $2::uuid, 'hotel.tiempos', $3::text::jsonb)", [ctx.empresa_id, ctx.actor, JSON.stringify(tiempos)]));
      return { status: 200, json: { ok: true, ...c, preparacion: r, documento, tiempos } };
    }
    // certificar: lo que se envía es EXACTAMENTE lo preparado, y la cuenta no debe haber cambiado desde entonces
    const doc = await leerDoc(); if (!doc) return { status: 404, json: { ok: false, error: "Primero revisa la factura." } };
    if (doc.estado_fiscal === "ninguno" && !doc.concepto && Number(doc.parte ?? 1) === 1 && JSON.stringify(doc.lineas) !== JSON.stringify(ctx.lineas)) return { status: 409, json: { ok: false, codigo: "DOCUMENTO_CAMBIO", error: "La cuenta cambió desde que revisaste la factura: vuelve a revisarla." } };
    const r = await s.certificar(fel, aDocumentoFel(doc), { operacionId: b.operacionId, confirmacion: b.confirmacion === CONFIRMACION_TEST ? CONFIRMACION_TEST : b.confirmacion, referencia: b.referencia, huellaEmisor: b.huellaEmisor, correo: b.correo });
    return { status: 200, json: { ok: true, ...r, documento: publicoDoc(await leerDoc(Number(doc.parte ?? 1))) } };
  } catch (e) {
    if (e instanceof ErrorFelGt) return { status: e.status, json: { ok: false, codigo: e.codigo, error: e.message, ...(e.errores ? { errores: e.errores } : {}) } };
    throw e;
  }
}
