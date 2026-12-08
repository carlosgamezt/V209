// Rutas de la API de la demostración que conectan el formulario de NEXA FEL con Digifact TEST. TODA llamada a Digifact ocurre aquí, en el servidor:
// el navegador solo habla con estas rutas (misma sesión, misma cabecera de la demostración) y NUNCA recibe credenciales, tokens ni documentos en bruto.
// La empresa, la persona y los permisos salen de la SESIÓN y de la base de datos; nunca de lo que mande el navegador.
import type { BdDemo } from "./bd.ts";
import { marcar } from "./medicion.ts";
import { enAlcance, type Alcance } from "./alcance_establecimientos.ts";
import { tiposDisponibles } from "./tipos_disponibles.ts";
import { ErrorBd } from "../../proveedores/src/rpc.ts";
import { ErrorFelGt, type ContextoFel, type DocumentoFel, type ServicioFelGt } from "../../proveedores/src/felgt_servicio.ts";
import { consultarReceptorNit, crearLimitador, ErrorReceptorNit, TOPE_REAL_GLOBAL, TOPE_REAL_POR_EMPRESA } from "./receptor_nit.ts";
import type { ConsultorNit } from "./digifact_nit_entorno.ts";
import type { ConsultorCui } from "./digifact_cui_entorno.ts";
import { tiposCertificablesTest } from "./tipos_prueba.ts";
import { correoConFormatoNuc, type PoliticaCorreoDigifact } from "./digifact_correo_entorno.ts";
// la comprobación PREVIA no está disponible (base sin M-Z16, o sin delegación a nexa-sys: nexa_app no ejecuta fel_sys_*): no se bloquea aquí; la guardia de la base sigue decidiendo al pasar a «enviando»
const SIN_COMPROBACION_PREVIA = /42883|42501|PGRST202|could not find the function|function .* does not exist|no existe la función|permission denied/i;
import { EnvioPosteriorNoDisponible, MENSAJE_PENDIENTE_UI, type PuertoCorreoDigifact } from "../../proveedores/src/correo_digifact_posterior.ts";
import { consultarReceptorCui, TOPE_CUI_GLOBAL, TOPE_CUI_POR_EMPRESA } from "./receptor_cui.ts";
import { ambienteDeServicio } from "./digifact_entorno.ts";

type Obj = Record<string, unknown>;
export interface CtxDigifact {
  m: string; ruta: string; a: { clave: string; id: string }; empresa: string;
  cuerpo: () => Promise<Obj>; id: (x: string) => string; json: (x: unknown, s?: number) => Response; permisos: () => Promise<string[]>;
  detalle?: (id: string) => Promise<unknown>;
  alcance?: Alcance | null;   // alcance de establecimientos de la persona (solo si la función está encendida): un documento fuera de él responde «no encontrado»
  /** Tras una certificación EXITOSA (no se espera): envíos que siguen en segundo plano, p. ej. WhatsApp. Nunca afecta la respuesta. */
  alCertificar?: (docId: string, cuerpo: Obj) => void;
  /** Tras una anulación: aviso por WhatsApp en segundo plano (el servicio comprueba que el documento quedó anulado). */
  alAnular?: (docId: string) => void;
  revisar?: (id: string, version: number) => Promise<void>;   // marca el borrador como revisado (misma regla que POST …/estado)   // el documento ya armado: la respuesta de «certificar» lo lleva para que la pantalla NO tenga que pedirlo de nuevo
}
const limitadores = new WeakMap<BdDemo, (empresa: string) => boolean>();   // un tope de consultas de NIT por minuto y por empresa (simulador), por base de datos
const limitadoresTelem = new WeakMap<BdDemo, (empresa: string) => boolean>();   // mediciones del cliente: tope por minuto y por empresa
const CAMPOS_TELEMETRIA_MS = ["calDurMs", "calEdadMs", "esperaMs", "totalMs", "redMs", "preparacionMs", "certificacionMs", "digifactMs", "descargaMs", "presentacionMs", "tiempoDesdeOkMs", "totalPulsarMs", "validacionMs", "consentimientoMs", "consentimiento2Ms", "guardarPetMs", "guardarFnMs", "guardarAuthMs", "guardarDbMs", "guardarDatapiMs", "pantallaMs", "estadoMs", "nPeticiones", "nGuardar", "nEstado", "nDoc", "nOtras", "certFnMs", "certAuthMs", "certDbMs", "certDatapiMs", "certSysMs", "unificadaMs", "nPostPeticiones", "listoMs", "certSysN", "certDatapiN", "certAuthN", "arqPrimerPintadoMs", "arqEstadoMs", "arqOperativoMs", "arqListaMs", "arqBytes", "arqSolicitudes", "navNuevaMs", "arqSesionMs", "arqServidorMs", "arqDocsMs", "arqTiposMs", "nuevaN", "nuevaPrimeraMs", "nuevaPrimeraModMs", "nuevaPrimeraCatMs", "nuevaPrimeraFechaMs", "nuevaPrimeraTiposMs", "nuevaPrimeraDgMs", "nuevaPrimeraRenderMs", "nuevaSegundaMs", "nuevaUltimaMs", "navSwMs", "navHtmlMs", "navDomMs", "navInteractivoMs", "recursosMs", "recursosN", "appInicioMs", "toqueMs", "nuevaPrimeraConsMs", "nuevaSegundaModMs", "nuevaSegundaCatMs", "nuevaSegundaFechaMs", "nuevaSegundaTiposMs", "nuevaSegundaDgMs", "nuevaSegundaRenderMs", "nuevaSegundaConsMs", "panelPdfXmlMs", "panelDigifactMs", "panelCorreoMs"];
const CAMPOS_TELEMETRIA_BOOL = ["terminoAntes", "topeAlcanzado", "calOk", "estadoDiferido", "unificada", "idemPersistente", "idemRepetida"];
const CAMPOS_TELEMETRIA_TXT = ["ops", "postOps", "arqRuta", "arqMotivo", "arqVersion", "navTipo"];   // solo etiquetas «nombre:cantidad[:ms]» separadas por comas (nombres de funciones internas o clases de petición; nunca datos)
const limitadoresCui = new WeakMap<BdDemo, { sim: (e: string) => boolean; empresa: (e: string) => boolean; global: () => boolean }>();   // consulta de CUI (dato personal): simulador 20/min por empresa; REAL 5/min por empresa + tope global
const limitesCorreo = new WeakMap<BdDemo, { empresa: (k: string) => boolean; persona: (k: string) => boolean }>();   // solicitudes de envío del correo a Digifact: 120/min por empresa y 30/min por persona (cada certificación con correo cuenta 1–3: validar, preparar, certificar; freno de abusos; un solo NUC por referencia lo garantiza aparte)
const enCursoPosterior = new Set<string>();   // solicitudes de envío posterior en vuelo (empresa|documento|destinatario): dos pestañas o un doble clic no envían dos veces
const ultimoReenvio = new Map<string, number>();   // enfriamiento entre reenvíos a la misma dirección
export const COOLDOWN_REENVIO_MS = 10_000, MAX_SOLICITUDES_POR_DOCUMENTO = 10;
const limitesReales = new WeakMap<BdDemo, { empresa: (e: string) => boolean; global: () => boolean }>();   // consulta REAL: 10 por minuto y por empresa + tope global del proceso
const NO_HABILITADO = { codigo: "digifact_no_habilitado", mensaje: "Digifact TEST no está habilitado en este servidor." };

/** Lee un documento de LA empresa indicada (nunca de otra) en la forma que necesita el servicio. */
export async function leerDocumentoFel(bd: BdDemo, empresa: string, docId: string): Promise<DocumentoFel | null> {
  // función del NIVEL SISTEMA (la empresa llega ya verificada): documento, receptor, establecimiento y líneas en una sola llamada; sin la propuesta de tipos las columnas nuevas vienen nulas y el documento es Factura, como siempre
  const x = await bd.rpc("fel_sys_doc_fel", { p_empresa: empresa, p_doc: docId }) as { documento: Obj; lineas: Obj[] } | null;
  if (!x) return null;
  const d = x.documento, ls = x.lineas;
  const tipo = String(d.c_tipo ?? "CF");
  // la referencia fiscal de una nota la COPIÓ la base del documento certificado de origen: aquí solo se lee (nunca llega desde el navegador)
  const ro = typeof d.referencia_origen === "string" ? (() => { try { return JSON.parse(d.referencia_origen as string) as Obj; } catch { return null; } })() : (d.referencia_origen as Obj | null);
  // Del documento de origen (misma empresa) se leen su FECHA DE EMISIÓN real (la que viajó en Header.IssuedDateTime: la SAT la exige igual, mensaje FEL_RCP358) y si sigue vigente (la SAT no admite notas sobre un documento anulado)
  const xo = ro?.documento_id ? await bd.rpc("fel_sys_doc_fel", { p_empresa: empresa, p_doc: String(ro.documento_id) }).catch(() => null) as { documento: Obj } | null : null;
  const fechaOrigen = xo?.documento?.fecha_emision_prevista ? String(xo.documento.fecha_emision_prevista).slice(0, 10) : String(ro?.fecha_emision ?? "");
  const vigenteOrigen = xo?.documento ? String(xo.documento.estado_fiscal) === "certificado" : undefined;
  return {
    id: String(d.id), empresaId: String(d.empresa_id), estadoPreparacion: String(d.estado_preparacion), estadoFiscal: String(d.estado_fiscal),
    tipoDte: String(d.tipo_dte ?? "FACT"),
    ...(d.establecimiento_id ? { establecimientoId: String(d.establecimiento_id), ...(/^[0-9]{1,4}$/.test(String(d.est_codigo ?? "")) ? { establecimientoCodigo: Number(d.est_codigo) } : {}) } : {}),   // leído de la base, nunca del navegador
    ...(d.fecha_emision_prevista ? { fechaEmisionPrevista: String(d.fecha_emision_prevista).slice(0, 10) } : {}),   // la fecha ELEGIDA: es la que viaja en Header.IssuedDateTime
    ...(ro ? { origen: { tipo: String(ro.tipo), autorizacion: String(ro.autorizacion), fechaEmision: fechaOrigen, serie: String(ro.serie), numero: String(ro.numero), receptorId: String(ro.receptor_id), ...(vigenteOrigen === undefined ? {} : { vigente: vigenteOrigen }) } } : {}),
    ...(d.motivo_ajuste ? { motivoAjuste: String(d.motivo_ajuste) } : {}), ...(d.tipo_recibo ? { tipoRecibo: String(d.tipo_recibo) } : {}),
    receptor: { tipoId: (["NIT", "CUI", "CF"].includes(tipo) ? tipo : "EXT") as "NIT", id: tipo === "CF" ? "CF" : String(d.c_num ?? "").replace(/-/g, ""), nombre: String(d.c_nombre ?? "").trim() || (tipo === "CF" ? "CONSUMIDOR FINAL" : "") },
    lineas: ls.map((l) => ({ tipo: String(l.concepto_tipo ?? "servicio").toLowerCase() === "bien" ? "Bien" as const : "Servicio" as const, descripcion: String(l.descripcion), cantidad: String(l.cantidad), precioUnitario: String(l.precio_unitario),
      descuento: String(l.descuento ?? "0"), ...(l.unidad_medida ? { unidad: String(l.unidad_medida).slice(0, 20) } : {}) })),
  };
}

/** Atiende las rutas de Digifact. Devuelve null si la ruta no es de este módulo. */
export async function rutasDigifact(c: CtxDigifact, bd: BdDemo, svc: ServicioFelGt | undefined, consultor?: ConsultorNit, consultorCui?: ConsultorCui, politicaCorreo?: PoliticaCorreoDigifact, puertoPosterior?: PuertoCorreoDigifact): Promise<Response | null> {
  const puerto: PuertoCorreoDigifact = puertoPosterior ?? new EnvioPosteriorNoDisponible();   // envío POSTERIOR por Digifact: sin adaptador real, «pendiente de documentación del proveedor»
  const { m, ruta } = c; let r: RegExpExecArray | null;
  const esNit = m === "POST" && ruta === "/api/digifact/nit", esEstado = m === "GET" && ruta === "/api/digifact/estado", esReceptor = m === "POST" && ruta === "/api/receptores/nit", esReceptorCui = m === "POST" && ruta === "/api/receptores/cui";
  const rd = (m === "POST" || m === "GET") && (r = /^\/api\/documentos\/([^/]+)\/digifact(?:\/(validar|preparar|certificar|certificar-todo|conciliar|anular|conciliar-anulacion|consultar|xml|pdf|correo|correo-posterior|destinatario))?$/.exec(ruta));
  const esCalentar = m === "POST" && ruta === "/api/digifact/calentar";
  if (esCalentar) {   // pide por adelantado el TOKEN de Digifact TEST (solo inicio de sesión: no envía ni consulta ningún documento) para que la primera certificación no espere ese paso
    const ctxK: ContextoFel = { empresaId: c.empresa, actorId: c.a.id, permisos: await c.permisos() };
    if (svc && ctxK.permisos.includes("fiscal.certificar")) { const b = await c.cuerpo().catch(() => ({} as Record<string, unknown>)); try { await svc.calentar(ctxK, { consulta: b.consulta === true }); } catch { /* la certificación mostrará el motivo real */ } }
    return c.json({ ok: true });
  }
  if (m === "POST" && ruta === "/api/digifact/telemetria") {   // mediciones LIGERAS del cliente (calentamiento y tiempo de «Certificar»): solo números y etiquetas de una lista; sin datos personales, credenciales ni contenido fiscal
    if (!(await c.permisos()).includes("fiscal.certificar")) return c.json({ ok: true });
    const b = await c.cuerpo().catch(() => ({} as Record<string, unknown>));
    if (!limitadoresTelem.has(bd)) limitadoresTelem.set(bd, crearLimitador(30));
    if (!limitadoresTelem.get(bd)!(c.empresa)) return c.json({ ok: true });
    const evento = b.evento === "calentamiento" ? "digifact_test.calentamiento_tiempos" : b.evento === "certificacion" ? "digifact_test.certificacion_cliente" : null;
    if (!evento) return c.json({ ok: true });
    const datos: Record<string, number | string | boolean> = {};
    for (const k of CAMPOS_TELEMETRIA_MS) { const v = Number((b as Record<string, unknown>)[k]); if (Number.isFinite(v)) datos[k] = Math.min(600000, Math.max(0, Math.round(v))); }
    for (const k of CAMPOS_TELEMETRIA_BOOL) if (typeof (b as Record<string, unknown>)[k] === "boolean") datos[k] = (b as Record<string, unknown>)[k] as boolean;
    for (const k of CAMPOS_TELEMETRIA_TXT) { const v = String((b as Record<string, unknown>)[k] ?? "").toLowerCase(); if (v && /^[a-z0-9_:,.|-]{1,900}$/.test(v)) datos[k] = v; }
    const o = String(b.origen ?? ""); if (["entrada", "pantalla", "periodico", "antes"].includes(o)) datos.origen = o;
    const rs = String(b.resultado ?? ""); if (["ok", "error", "tiempo", "omitido", "caliente", "terminado", "esperando"].includes(rs)) datos.resultado = rs;
    try { await bd.rpc("fel_auditar", { p_empresa: c.empresa, p_actor: c.a.id, p_accion: evento, p_entidad: "digifact", p_entidad_id: "", p_origen: "fel-correo", p_datos: datos }); } catch { /* la medición nunca bloquea */ }
    return c.json({ ok: true });
  }
  if (!esNit && !esEstado && !esReceptor && !esReceptorCui && !rd) return null;
  if (esReceptor) {   // autollenado del nombre del receptor: CF local, Digifact TEST si está habilitado, o simulador con datos ficticios (siempre desde el servidor, con la empresa y los permisos de la SESIÓN)
    if (!limitadores.has(bd)) limitadores.set(bd, crearLimitador());
    if (!limitesReales.has(bd)) { const e = crearLimitador(TOPE_REAL_POR_EMPRESA), g = crearLimitador(TOPE_REAL_GLOBAL); limitesReales.set(bd, { empresa: e, global: () => g("*") }); }
    const ctxR: ContextoFel = { empresaId: c.empresa, actorId: c.a.id, permisos: await c.permisos() };
    try {
      const b = await c.cuerpo();
      return c.json(await consultarReceptorNit(ctxR, b.nit, { consultor, limitador: limitadores.get(bd)!, limitadorReal: limitesReales.get(bd)!.empresa, limitadorGlobal: limitesReales.get(bd)!.global, auditar: async (evento, empresa, actor, datos) => { await bd.rpc("fel_auditar", { p_empresa: empresa, p_actor: actor, p_accion: evento, p_entidad: "receptor", p_entidad_id: "", p_datos: datos }); } }));
    } catch (e) { if (e instanceof ErrorReceptorNit) return c.json({ codigo: e.codigo, mensaje: e.message }, e.status); throw e; }
  }
  if (esReceptorCui) {   // autollenado del nombre por CUI/DPI: Digifact TEST solo para la empresa autorizada, o simulador rotulado; el CUI nunca se registra ni se devuelve
    if (!limitadoresCui.has(bd)) { const sim = crearLimitador(), e = crearLimitador(TOPE_CUI_POR_EMPRESA), g = crearLimitador(TOPE_CUI_GLOBAL); limitadoresCui.set(bd, { sim, empresa: e, global: () => g("*") }); }
    const lc = limitadoresCui.get(bd)!, ctxC: ContextoFel = { empresaId: c.empresa, actorId: c.a.id, permisos: await c.permisos() };
    try {
      const b = await c.cuerpo();
      return c.json(await consultarReceptorCui(ctxC, b.cui, { consultor: consultorCui, limitador: lc.sim, limitadorReal: lc.empresa, limitadorGlobal: lc.global, auditar: async (evento, empresa, actor, datos) => { await bd.rpc("fel_auditar", { p_empresa: empresa, p_actor: actor, p_accion: evento, p_entidad: "receptor", p_entidad_id: "", p_datos: datos }); } }));
    } catch (e) { if (e instanceof ErrorReceptorNit) return c.json({ codigo: e.codigo, mensaje: e.message }, e.status); throw e; }
  }
  if (esEstado) return c.json({ habilitado: !!svc, certificacion: !!svc, consultaNit: !!consultor && c.empresa.toLowerCase() === consultor.empresaId, consultaCui: !!consultorCui && c.empresa.toLowerCase() === consultorCui.empresaId, correoDigifact: { habilitado: !!politicaCorreo && await politicaCorreo.habilitadaPara(c.empresa), ambiente: politicaCorreo ? await politicaCorreo.ambiente(c.empresa) : "TEST", puedeAdministrarDestinatarios: (await c.permisos()).includes("correos.destinatarios_prueba") }, correoPosterior: { disponible: puerto.capacidades().envioPosterior, proveedor: puerto.nombre, ...(puerto.capacidades().envioPosterior ? {} : { mensaje: MENSAJE_PENDIENTE_UI }) }, ambiente: svc && ambienteDeServicio.get(svc) === "produccion" ? "PRODUCCION" : "TEST", produccion: svc && ambienteDeServicio.get(svc) === "produccion" ? "habilitada" : "bloqueada", anulacion: svc?.anulacionHabilitada(c.empresa) ? (ambienteDeServicio.get(svc) === "produccion" ? "produccion" : "test") : "cerrada", confirmacionAnulacion: "ANULAR", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: svc ? (svc.almacenPersistente ? "persistente" : "temporal") : null, ...(svc ? { empresaConCanal: svc.estadoCanal(c.empresa).canal, ciclo: svc.estadoCanal(c.empresa).ciclo } : {}) });   // «certificacion» y «consultaNit» son interruptores distintos
  if (!svc) return c.json(NO_HABILITADO, 503);
  const ctx: ContextoFel = { empresaId: c.empresa, actorId: c.a.id, permisos: await c.permisos() };
  // M-Z16 · LÍMITE MENSUAL de CORE: se comprueba ANTES de cualquier llamada a Digifact (mensaje claro, sin consultar al proveedor). La garantía está en la base (la operación no pasa a «enviando» en el tope);
  // esto solo evita el viaje. Si la comprobación previa no está disponible, decide la guardia de la base. El uso del mes vuelve en la respuesta para el aviso del 80 %.
  const limiteVerificar = async (): Promise<void> => { try { await bd.rpc("fel_sys_limite_verificar", { p_empresa: c.empresa }); } catch (e) { if (!SIN_COMPROBACION_PREVIA.test(`${(e as { codigo?: unknown }).codigo ?? ""} ${(e as Error).message ?? ""}`)) throw e; } };
  const usoMes = async (): Promise<{ usadas: number; limite: number } | null> => { try { const u = await bd.rpc("fel_sys_uso_mes", { p_empresa: c.empresa }) as { usadas?: unknown; limite?: unknown } | null; const us = Number(u?.usadas), li = u?.limite == null ? NaN : Number(u.limite); return Number.isFinite(us) && Number.isFinite(li) ? { usadas: us, limite: li } : null; } catch { return null; } };
  try {
    if (esNit) { const b = await c.cuerpo(); return c.json(await svc.consultarNit(ctx, b.nit)); }
    const [, docRaw, accion] = r!; const docId = c.id(docRaw);
    if (m === "GET") {
      if (accion === "xml" || accion === "pdf") {   // archivo REAL certificado: solo con sesión y permiso, solo de la empresa de la sesión; se descarga, nunca se interpreta en el navegador
        const a = await svc.descargar(ctx, docId, accion);
        return new Response(a.contenido as unknown as BodyInit, { status: 200, headers: { "content-type": a.mime, "content-disposition": `attachment; filename="${a.nombre}"`, "content-length": String(a.contenido.length),
          "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "x-nexa-sha256": a.sha256 } });
      }
      if (accion === "correo") {   // ¿se pidió a Digifact enviar el correo al certificar? Solo lo que NEXA sabe: «solicitado». NEXA no recibe confirmación de entrega.
        if (!ctx.permisos.includes("fiscal.ver")) throw new ErrorFelGt("NO_AUTORIZADO", "No tienes permiso para ver Digifact TEST");
        const ultima = (accion: string) => bd.rpc("fel_sys_auditoria_ultima", { p_empresa: c.empresa, p_accion: accion, p_entidad: "documento", p_entidad_id: docId }) as Promise<{ ocurrido_en: unknown; datos: unknown } | null>;
        // las cinco lecturas son independientes: VAN A LA VEZ (antes cinco viajes seguidos a la base, uno por uno)
        const [x0, y1, y2, y3, nPost0] = await Promise.all([ultima("digifact_test.correo_solicitado"), ultima("digifact.correo_posterior_solicitado"), ultima("digifact.correo_posterior_fallido"), ultima("digifact.correo_posterior_rechazado"), bd.rpc("fel_sys_auditoria_contar", { p_empresa: c.empresa, p_accion: "digifact.correo_posterior_solicitado", p_entidad: "documento", p_entidad_id: docId })]);
        const x = x0 as { ocurrido_en: unknown; datos: Obj } | null;
        const datosCorreo: Obj = typeof x?.datos === "string" ? (() => { try { return JSON.parse(x.datos as unknown as string) as Obj; } catch { return {}; } })() : (x?.datos ?? {});   // tolera registros guardados como cadena JSON
        // envío POSTERIOR (puerto de Digifact): la última solicitud o su fallo/rechazo; siempre «sin confirmación de entrega»
        const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)), dat = (v: unknown): Obj => (typeof v === "string" ? (() => { try { return JSON.parse(v) as Obj; } catch { return {}; } })() : (v as Obj) ?? {});
        const ult = (y: { ocurrido_en: unknown; datos: unknown } | null) => (y ? { cuando: iso(y.ocurrido_en), d: dat(y.datos) } : null);
        const [pOk, pFallo, pRech] = [ult(y1), ult(y2), ult(y3)];
        const ultimo = [pOk && { estado: "solicitado", ...pOk }, pFallo && { estado: "fallido", ...pFallo }, pRech && { estado: "rechazado", ...pRech }].filter(Boolean).sort((a, b) => String((b as { cuando: string }).cuando).localeCompare(String((a as { cuando: string }).cuando)))[0] as { estado: string; cuando: string; d: Obj } | undefined;
        const nPost = Number(nPost0 ?? 0);
        return c.json({ solicitado: !!x, destinatario: x ? String(datosCorreo.destinatario ?? "") : null, cuando: x ? iso(x.ocurrido_en) : null, entrega: "sin_confirmacion",
          posterior: ultimo ? { estado: ultimo.estado, cuando: ultimo.cuando, destinatario: String(ultimo.d.destinatario ?? ""), reenvio: ultimo.d.reenvio === true, correccion: ultimo.d.correccion === true, ...(ultimo.d.codigo ? { codigo: String(ultimo.d.codigo) } : {}), entrega: "sin_confirmacion" } : null, ...(nPost > 0 ? { solicitudesPosteriores: nPost } : {}) });   // la capacidad del proveedor se informa en /api/digifact/estado (correoPosterior); aquí solo lo de ESTE documento
      }
      if (accion === "destinatario") {   // el correo REGISTRADO del cliente de ESTE documento, para prellenar la casilla. Solo de la empresa de la sesión (el cliente se busca con la empresa del documento, nunca con lo que mande el navegador) y solo para quien puede certificar.
        if (!politicaCorreo || !(await politicaCorreo.habilitadaPara(c.empresa, ctx))) return c.json({ codigo: "correo_no_habilitado", mensaje: politicaCorreo ? await politicaCorreo.motivoNoHabilitada(c.empresa, ctx) : "El envío de la factura por correo de Digifact no está habilitado para esta empresa." }, 403);
        if (!ctx.permisos.includes("fiscal.certificar")) throw new ErrorFelGt("NO_AUTORIZADO", "No tienes permiso para elegir el envío por correo");
        const x = await bd.rpc("fel_sys_doc_cliente", { p_empresa: c.empresa, p_doc: docId }) as Obj | null;
        if (!x) throw new ErrorFelGt("NO_ENCONTRADO", "Documento no encontrado");
        const reg = typeof x.email === "string" ? x.email.trim() : "", valido = reg !== "" && correoConFormatoNuc(reg);
        return c.json({ clienteId: x.cliente_id ? String(x.cliente_id) : null, consumidorFinal: !x.cliente_id || x.tipo_identificacion === "CF", correo: valido ? reg : null, registradoNoValido: reg !== "" && !valido });
      }
      if (accion === "consultar") return c.json(await svc.consultarDocumento(ctx, docId));   // solo lectura: ¿existe en Digifact, coincide con lo guardado y está anulado?
      if (accion) return null;
      const operaciones = await svc.estadoDocumento(ctx, docId), anulaciones = await svc.estadoAnulaciones(ctx, docId);
      // PLAZO de anulación para la pantalla (solo lectura; el servidor lo calcula con su reloj y la configuración de plataforma, el navegador solo lo muestra): únicamente de un documento certificado en TEST, si la anulación está habilitada y la persona puede ver
      let plazoAnulacion: unknown = null;
      if (svc.anulacionHabilitada(c.empresa) && ctx.permisos.includes("fiscal.ver") && operaciones.some((o) => o.estado === "certificada") && !anulaciones.some((a) => a.estado === "anulada")) {
        const d = await leerDocumentoFel(bd, c.empresa, docId); if (d && enAlcance(c.alcance, d.establecimientoId)) plazoAnulacion = await svc.plazoAnulacion(ctx, d);
      }
      return c.json({ operaciones, anulaciones, plazoAnulacion });
    }
    // Tipos que la base permite certificar en TEST (migración 31, si está aplicada; si no, la lista queda vacía y solo FACT certifica).
    svc.fijarTiposTest(await tiposCertificablesTest(bd));
    const b = await c.cuerpo();
    const doc = async () => { const x = await leerDocumentoFel(bd, c.empresa, docId); if (!x || !enAlcance(c.alcance, x.establecimientoId)) throw new ErrorFelGt("NO_ENCONTRADO", "Documento no encontrado"); return x; };   // fuera del alcance de establecimientos = no existe para esa persona
    // «Enviar factura por correo»: solo si la petición lo pide Y el servidor lo habilita para esta empresa Y el destinatario está autorizado. Digifact lo envía al certificar; aquí solo se valida y se pasa el destinatario.
    // La regla es la ÚNICA de ambos caminos (src/correo/destinatarios.ts): TEST = lista de pruebas de la empresa; PRODUCCION = cualquier formato válido. Proveedor por empresa: si eligió Resend/ninguno, Digifact no envía.
    // cada solicitud de envío (o su rechazo) queda auditada sin la dirección completa (enmascarada); ante una ráfaga se registra además una alerta
    // TIEMPOS por etapa (solo números; viajan en Server-Timing y, cuando se pidió correo, quedan en la auditoría «correo.tiempos» SIN direcciones): validación del destinatario, reserva, preparación, certificación y cierre de la reserva.
    const med = async <T>(nombre: string, f: () => Promise<T>): Promise<T> => { const t0 = performance.now(); try { return await f(); } finally { marcar(nombre, performance.now() - t0); } };
    const auditarCorreo = async (accion: string, datos: Obj) => { try { await bd.rpc("fel_auditar", { p_empresa: c.empresa, p_actor: c.a.id, p_accion: accion, p_entidad: "documento", p_entidad_id: docId, p_origen: "fel-correo", p_datos: datos }); } catch { /* la auditoría no debe ocultar el resultado */ } };
    /** Auditoría de TIEMPOS de la solicitud con correo (solo milisegundos y banderas; ninguna dirección): sirve para saber qué parte es de NEXA y qué parte de Digifact. */
    const auditarTiempos = async (res: unknown) => { const r = res as { prevueloMs?: number; tiempoDigifactMs?: number; operacion?: { estado?: string } }; await auditarCorreo("correo.tiempos", { proveedor: "digifact", prevuelo_ms: Math.round(r.prevueloMs ?? 0), digifact_ms: Math.round(r.tiempoDigifactMs ?? 0), estado: String(r.operacion?.estado ?? "").slice(0, 20), entrega: "sin_confirmacion" }); };
    const rechazarCorreo = async (codigo: string, mensaje: string, status: number, x: string, rafaga = false, extra: Obj = {}, auditoria: string = codigo) => { const [u, d] = x.split("@"); await auditarCorreo("correo.solicitud_rechazada", { proveedor: "digifact", codigo: auditoria, ...(d ? { destinatario: `${(u ?? "").slice(0, 1)}***@${d.toLowerCase()}`.slice(0, 80) } : {}) }); if (rafaga) await auditarCorreo("correo.alerta_rafaga", { proveedor: "digifact", codigo }); return { rechazo: c.json({ codigo, mensaje, ...extra }, status) }; };
    const pedirCorreo = async (): Promise<{ correo?: string; rechazo?: Response }> => {
      if (b.enviar_correo !== true) return {};
      if (!limitesCorreo.has(bd)) limitesCorreo.set(bd, { empresa: crearLimitador(120), persona: crearLimitador(30) });
      { const l = limitesCorreo.get(bd)!; if (!l.empresa(c.empresa) || !l.persona(c.a.id)) return await rechazarCorreo("demasiados_envios", "Demasiadas solicitudes de envío por correo seguidas. Intenta de nuevo en un minuto.", 429, typeof b.correo === "string" ? b.correo : "", true); }
      if (!politicaCorreo || !(await politicaCorreo.habilitadaPara(c.empresa, ctx))) return { rechazo: c.json({ codigo: "correo_no_habilitado", mensaje: politicaCorreo ? await politicaCorreo.motivoNoHabilitada(c.empresa, ctx) : "El envío de la factura por correo de Digifact no está habilitado para esta empresa." }, 403) };
      const x = typeof b.correo === "string" ? b.correo.trim() : ""; const v = await med("correo_validar", () => politicaCorreo.autorizar(ctx, x));
      if (!v.ok) {
        if (v.codigo === "CONSENTIMIENTO_REQUERIDO" && v.consentimiento) return await rechazarCorreo("consentimiento_requerido", v.mensaje, 409, x, false, { consentimiento: v.consentimiento }, v.consentimiento.motivo === "baja" ? "destinatario_dado_de_baja" : v.consentimiento.motivo === "vencido" ? "consentimiento_vencido" : "consentimiento_requerido");   // TEST: la pantalla pide la confirmación y continúa
        return await rechazarCorreo(v.codigo.toLowerCase(), v.mensaje, v.codigo === "CORREO_INVALIDO" ? 400 : 403, v.codigo === "CORREO_INVALIDO" ? "" : x);
      }
      return { correo: x };
    };
    // Topes de TEST por día (3 por destinatario, 20 por empresa): se reservan justo antes de pedir el envío y se cierran según salió o no. En PRODUCCION no se consulta nada.
    const reservarCorreo = async (correo: string | undefined): Promise<{ rechazo?: Response; reserva?: string | null }> => {
      if (!correo || !politicaCorreo) return {};
      const rs = await med("correo_reservar", () => politicaCorreo.reservar(ctx, correo));
      return rs.ok ? { reserva: rs.id } : await rechazarCorreo(rs.codigo.toLowerCase(), rs.mensaje, 429, correo, true);
    };
    const cerrarReserva = async (reserva: string | null | undefined, aceptada: boolean) => { if (reserva && politicaCorreo) await politicaCorreo.cerrar(ctx, reserva, aceptada); };
    const salioCertificada = (res: unknown) => { const r = res as { reutilizada?: boolean; error?: unknown; operacion?: { estado?: string } }; return !r.reutilizada && !r.error && !["rechazada", "no_enviada"].includes(String(r.operacion?.estado)); };   // incierta («desconocida») cuenta: pudo salir
    const rechazarPost = async (...x: Parameters<typeof rechazarCorreo>) => (await rechazarCorreo(...x)).rechazo;
    if (accion === "correo-posterior") {   // ENVÍO POSTERIOR por Digifact (documento YA certificado; jamás recertifica): envío, reenvío (REENVIAR) y corrección del destinatario, por el puerto declarado por el proveedor
      const reenvio = b.reenvio === true, destino = typeof b.destinatario === "string" ? b.destinatario.trim() : "";
      if (!ctx.permisos.includes(reenvio ? "correos.reenviar" : "correos.enviar")) throw new ErrorFelGt("NO_AUTORIZADO", reenvio ? "No tienes permiso para reenviar facturas por correo." : "No tienes permiso para enviar facturas por correo.");
      if (reenvio && b.confirmacion !== "REENVIAR") return c.json({ codigo: "confirmacion_requerida", mensaje: "Para reenviar escribe REENVIAR." }, 400);
      if (!puerto.capacidades().envioPosterior) return await rechazarPost("envio_posterior_pendiente", MENSAJE_PENDIENTE_UI, 409, destino);   // sin adaptador real: nada se ofrece ni se envía
      if (!limitesCorreo.has(bd)) limitesCorreo.set(bd, { empresa: crearLimitador(120), persona: crearLimitador(30) });
      { const l = limitesCorreo.get(bd)!; if (!l.empresa(c.empresa) || !l.persona(c.a.id)) return await rechazarPost("demasiados_envios", "Demasiadas solicitudes de envío por correo seguidas. Intenta de nuevo en un minuto.", 429, destino, true); }
      await doc();   // existe en la empresa de la sesión y dentro del alcance de la persona (si no, «no encontrado»)
      const dc = await bd.rpc("fel_sys_doc_correo", { p_empresa: c.empresa, p_doc: docId }) as Obj | null; if (!dc) throw new ErrorFelGt("NO_ENCONTRADO", "Documento no encontrado");
      if (dc.estado_fiscal !== "certificado" || !/^[0-9A-Fa-f-]{36}$/.test(String(dc.autorizacion_sat ?? ""))) return await rechazarPost("no_certificada", "El documento no está certificado: el envío posterior solo aplica a facturas ya certificadas. No se recertifica para enviar.", 409, destino);
      if (!politicaCorreo || !(await politicaCorreo.habilitadaPara(c.empresa, ctx))) return await rechazarPost("correo_no_habilitado", politicaCorreo ? await politicaCorreo.motivoNoHabilitada(c.empresa, ctx) : "El envío de la factura por correo de Digifact no está habilitado para esta empresa.", 403, destino);
      const v = await politicaCorreo.autorizar(ctx, destino);   // la MISMA regla: formato estricto, un solo destinatario; TEST = lista de pruebas de la empresa; producción = cualquier válido
      if (!v.ok) {
        if (v.codigo === "CONSENTIMIENTO_REQUERIDO" && v.consentimiento) return await rechazarPost("consentimiento_requerido", v.mensaje, 409, destino, false, { consentimiento: v.consentimiento }, v.consentimiento.motivo === "baja" ? "destinatario_dado_de_baja" : v.consentimiento.motivo === "vencido" ? "consentimiento_vencido" : "consentimiento_requerido");
        return await rechazarPost(v.codigo.toLowerCase(), v.mensaje, v.codigo === "CORREO_INVALIDO" ? 400 : 403, v.codigo === "CORREO_INVALIDO" ? "" : destino);
      }
      const huella = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${c.empresa}|${docId}|${destino.toLowerCase()}`)))].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join(""), accionHuella = `digifact.correo_posterior.${huella}`;
      const previos = Number(await bd.rpc("fel_sys_auditoria_contar", { p_empresa: c.empresa, p_accion: accionHuella, p_entidad: "documento", p_entidad_id: docId }) ?? 0);
      const mascara = (x: string) => { const [u, d] = x.split("@"); return `${(u ?? "").slice(0, 1)}***@${(d ?? "").toLowerCase()}`; };
      const cert = await bd.rpc("fel_sys_auditoria_ultima", { p_empresa: c.empresa, p_accion: "digifact_test.correo_solicitado", p_entidad: "documento", p_entidad_id: docId }) as { datos: unknown } | null;
      const dcert = typeof cert?.datos === "string" ? (() => { try { return JSON.parse(cert.datos as string) as Obj; } catch { return {}; } })() : ((cert?.datos as Obj) ?? {});
      const mismaDelCertificar = !!cert && String(dcert.destinatario ?? "").toLowerCase() === mascara(destino).toLowerCase();   // Digifact solo la registró enmascarada: se compara enmascarada (más estricto)
      const yaSolicitada = previos > 0 || mismaDelCertificar;
      if (yaSolicitada && !reenvio) return await rechazarPost("ya_solicitado", "Ya se pidió el envío de esta factura a esa dirección. Si quieres enviarla otra vez, usa «Reenviar» y confirma escribiendo REENVIAR.", 409, destino);
      if (reenvio && !yaSolicitada) return await rechazarPost("sin_envio_previo", "Esta factura todavía no se ha enviado a esa dirección: usa «Enviar» o «Corregir destinatario».", 409, destino);
      const totalDoc = Number(await bd.rpc("fel_sys_auditoria_contar", { p_empresa: c.empresa, p_accion: "digifact.correo_posterior_solicitado", p_entidad: "documento", p_entidad_id: docId }) ?? 0);
      if (totalDoc >= MAX_SOLICITUDES_POR_DOCUMENTO) return await rechazarPost("limite_documento", `Se alcanzó el máximo de ${MAX_SOLICITUDES_POR_DOCUMENTO} solicitudes de envío para esta factura.`, 429, destino, true);
      const llave = `${c.empresa}|${docId}|${destino.toLowerCase()}`;
      if (reenvio && Date.now() - (ultimoReenvio.get(llave) ?? 0) < COOLDOWN_REENVIO_MS) return await rechazarPost("enfriamiento", `Espera ${COOLDOWN_REENVIO_MS / 1000} s entre reenvíos a la misma dirección.`, 429, destino);
      if (enCursoPosterior.has(llave)) return c.json({ codigo: "en_curso", mensaje: "Ya hay una solicitud de envío en curso para esa dirección." }, 409);
      enCursoPosterior.add(llave);
      let reservaId: string | null = null, aceptada = false;
      try {
        const rv = await reservarCorreo(destino); if (rv.rechazo) return rv.rechazo; reservaId = rv.reserva ?? null;   // topes de TEST (por día)
        const correccion = !reenvio && (previos === 0) && (totalDoc > 0 || !!cert);   // otra dirección después de un envío ya pedido
        const r = await puerto.enviarDteCertificado({ autorizacion: String(dc.autorizacion_sat), destinatario: destino, clave: `${c.empresa}:${docId}:${huella}:${previos}` });   // la clave cambia solo con cada REENVIAR confirmado; un reintento tras fallo repite la misma
        if (r.estado === "solicitado") {
          aceptada = true; await auditarCorreo("digifact.correo_posterior_solicitado", { proveedor: "digifact", destinatario: mascara(destino), reenvio, correccion }); await auditarCorreo(accionHuella, { proveedor: "digifact" }); if (reenvio) ultimoReenvio.set(llave, Date.now());
          return c.json({ estado: "solicitado", entrega: "sin_confirmacion", reenvio, correccion, destinatario: mascara(destino) }, 201);
        }
        if (r.estado === "no_disponible") return await rechazarPost("envio_posterior_pendiente", MENSAJE_PENDIENTE_UI, 409, destino);
        await auditarCorreo(r.estado === "rechazado" ? "digifact.correo_posterior_rechazado" : "digifact.correo_posterior_fallido", { proveedor: "digifact", destinatario: mascara(destino), codigo: String(r.codigo).replace(/[^a-z0-9_]/gi, "_").slice(0, 50), reenvio });
        return c.json({ estado: r.estado, codigo: r.codigo, mensaje: r.estado === "rechazado" ? "Digifact rechazó la solicitud de envío (revisa la dirección)." : "No se pudo solicitar el envío a Digifact; puedes reintentar." }, r.estado === "rechazado" ? 422 : 502);
      } finally { await cerrarReserva(reservaId, aceptada); enCursoPosterior.delete(llave); }
    }
    if (accion === "certificar-todo") {
      // UNA sola petición para «Certificar en TEST»: revisar (si hace falta) → preparar → certificar. Son EXACTAMENTE los mismos pasos y controles de siempre (cada uno con su permiso, su validación y su idempotencia), pero se evitan
      // dos viajes del navegador y las lecturas repetidas. La confirmación explícita sigue siendo obligatoria; la referencia y la huella del emisor las toma el servidor de la preparación que acaba de hacer.
      const pc = await pedirCorreo(); if (pc.rechazo) return pc.rechazo;
      if (typeof c.revisar !== "function") return null;
      let d0 = await doc();
      if (d0.estadoPreparacion === "borrador") {
        if (!ctx.permisos.includes("borradores.revisar")) throw new ErrorFelGt("NO_AUTORIZADO", "Tu rol no puede marcar el documento como revisado, paso previo a certificar");
        const v = Number(b.version); if (!Number.isInteger(v) || v < 1) throw new ErrorFelGt("ENTRADA", "Falta la versión del documento");
        await c.revisar(docId, v); d0 = { ...d0, estadoPreparacion: "revisado" };   // revisar solo cambia el estado de preparación (y la versión): no hace falta releer el documento completo
      }
      // La reserva de los topes (TEST) y la preparación son INDEPENDIENTES: van a la vez (la preparación no envía nada a Digifact; si la reserva se rechaza, la operación queda solo «preparada», como tras cualquier reintento). Digifact se llama únicamente con la reserva ya concedida.
      // Además, la sesión de Digifact se precalienta EN PARALELO (login ≈ 0,6 s solo en frío; sin enviar nada, sin permisos nuevos: exige el mismo de certificar y nunca falla hacia afuera): al llegar a certificar, el token ya está.
      await limiteVerificar();
      const [rvR, prepR] = await Promise.allSettled([reservarCorreo(pc.correo), med("preparar", () => svc.preparar(ctx, d0, { correo: pc.correo })), svc.precalentarSesion ? svc.precalentarSesion(ctx, d0) : Promise.resolve()]);
      if (rvR.status === "rejected") { if (prepR.status === "fulfilled") { /* nada que cerrar: no se reservó */ } throw rvR.reason; }
      const rv = rvR.value; if (rv.rechazo) return rv.rechazo;   // topes de TEST (por día)
      if (prepR.status === "rejected") { await cerrarReserva(rv.reserva, false); throw prepR.reason; }
      const prep = prepR.value; let res: Awaited<ReturnType<typeof svc.certificar>>;
      try { res = await med("certificar_svc", () => svc.certificar(ctx, d0, { operacionId: prep.operacionId, confirmacion: b.confirmacion, referencia: prep.referencia, huellaEmisor: prep.huellaEmisor, correo: pc.correo, formatos: b.formatos })); }
      catch (e) { await cerrarReserva(rv.reserva, false); throw e; }
      { const r = res as { prevueloMs?: number; tiempoDigifactMs?: number }; if (typeof r.prevueloMs === "number") marcar("prevuelo", r.prevueloMs); if (typeof r.tiempoDigifactMs === "number") marcar("dfx_total", r.tiempoDigifactMs); }   // tiempos de PARED (no sumas de llamadas en paralelo): chequeo previo y total de Digifact
      // El resultado fiscal ya está confirmado: el cierre de la reserva y la lectura del documento actualizado van a la vez; NADA del correo se espera (Digifact solo confirma la SOLICITUD; la entrega al buzón no la conoce nadie en NEXA).
      let actualizado: unknown, uso: Awaited<ReturnType<typeof usoMes>> = null;
      await Promise.all([med("correo_cerrar", () => cerrarReserva(rv.reserva, salioCertificada(res))), (async () => { if (c.detalle) { try { actualizado = await c.detalle(docId); } catch { /* la pantalla lo pedirá como siempre */ } } })(), (async () => { uso = await usoMes(); })()]);
      if (pc.correo) await auditarTiempos(res);
      if (salioCertificada(res)) { try { c.alCertificar?.(docId, b); } catch { /* el envío posterior nunca afecta la certificación */ } }
      return c.json({ ...res, preparacion: { operacionId: prep.operacionId, referencia: prep.referencia }, ...(actualizado ? { documento_actualizado: actualizado } : {}), ...(uso ? { uso_mes: uso } : {}) });
    }
    if (accion === "validar" || accion === "preparar" || accion === "certificar") {
      const pc = await pedirCorreo(); if (pc.rechazo) return pc.rechazo;
      if (accion === "validar") return c.json(await svc.validar(ctx, await doc(), { correo: pc.correo }));
      // El destinatario queda ATADO a la preparación: «correo_ref» es una huella de (empresa, documento, operación, correo). Al certificar se exige la misma, así que lo que se revisó y lo que se envía no pueden diferir,
      // y cambiar después el correo del cliente (o escribir otro en el navegador) no altera el destinatario de la operación. Es solo una huella: el correo completo no se guarda ni se devuelve.
      const refCorreo = async (operacionId: string, correo: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${c.empresa}|${docId}|${operacionId}|${correo.toLowerCase()}`)))].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join("");
      if (accion === "preparar") { const r = await svc.preparar(ctx, await doc(), { correo: pc.correo }); return c.json(pc.correo ? { ...r, correoRef: await refCorreo(r.operacionId, pc.correo) } : r); }
      if (pc.correo) {
        const ref = typeof b.correo_ref === "string" ? b.correo_ref : "";
        if (!ref) return c.json({ codigo: "correo_sin_preparacion", mensaje: "Prepara de nuevo la certificación con este correo antes de certificar." }, 400);
        if (ref !== await refCorreo(String(b.operacionId ?? ""), pc.correo)) return c.json({ codigo: "correo_distinto", mensaje: "El correo no coincide con el de la preparación. Prepara de nuevo la certificación con el correo que quieres usar." }, 409);
      }
      await limiteVerificar();
      const rv = await reservarCorreo(pc.correo); if (rv.rechazo) return rv.rechazo;   // topes de TEST (por día)
      let res: Awaited<ReturnType<typeof svc.certificar>>;
      try { res = await svc.certificar(ctx, await doc(), { operacionId: b.operacionId, confirmacion: b.confirmacion, referencia: b.referencia, huellaEmisor: b.huellaEmisor, correo: pc.correo, formatos: b.formatos }); } catch (e) { await cerrarReserva(rv.reserva, false); throw e; }
      let actualizado: unknown, uso: Awaited<ReturnType<typeof usoMes>> = null;   // cierre de la reserva, lectura del documento y uso del mes a la vez; el correo no se espera
      await Promise.all([med("correo_cerrar", () => cerrarReserva(rv.reserva, salioCertificada(res))), (async () => { if (c.detalle) { try { actualizado = await c.detalle(docId); } catch { /* la pantalla lo pedirá como siempre */ } } })(), (async () => { uso = await usoMes(); })()]);
      if (pc.correo) await auditarTiempos(res);
      if (accion === "certificar" && salioCertificada(res)) { try { c.alCertificar?.(docId, b); } catch { /* el envío posterior nunca afecta la certificación */ } }
      return c.json({ ...res, ...(actualizado ? { documento_actualizado: actualizado } : {}), ...(uso ? { uso_mes: uso } : {}) });
    }
    if (accion === "conciliar") return c.json(await svc.conciliar(ctx, b.operacionId));
    // ANULACIÓN en TEST: apagada por omisión (el servicio responde «anulacion_no_habilitada»); permiso, ANULAR, motivo, empresa, documento certificado en TEST y una sola llamada los exige el SERVIDOR
    if (accion === "anular") {
      const res = await svc.anular(ctx, await doc(), { motivo: b.motivo, confirmacion: b.confirmacion });
      try { c.alAnular?.(docId); } catch { /* el aviso nunca afecta la anulación */ }
      let actualizado: unknown; if (c.detalle) { try { actualizado = await c.detalle(docId); } catch { /* la pantalla lo pedirá como siempre */ } }
      return c.json(actualizado ? { ...res, documento_actualizado: actualizado } : res);
    }
    if (accion === "conciliar-anulacion") {
      await doc();   // el documento debe existir y estar en el alcance de la persona
      const res = await svc.conciliarAnulacion(ctx, b.anulacionId);
      try { c.alAnular?.(docId); } catch { /* el aviso nunca afecta la anulación */ }
      let actualizado: unknown; if (c.detalle) { try { actualizado = await c.detalle(docId); } catch { /* la pantalla lo pedirá como siempre */ } }
      return c.json(actualizado ? { ...res, documento_actualizado: actualizado } : res);
    }
    return null;
  } catch (e) {
    if (e instanceof ErrorBd && e.codigo === "FEL_LIMITE_MENSUAL") return c.json({ codigo: "limite_mensual", mensaje: e.message.replace(/^FEL_[A-Z_]+:\s*/, "") }, 409);   // la ruta unificada adjunta el documento guardado (no se pierde)
    if (e instanceof ErrorFelGt) return c.json({ codigo: e.codigo.toLowerCase(), mensaje: e.message, ...(e.errores ? { errores: e.errores } : {}), ...(e.detalle ? { detalle: e.detalle } : {}) }, e.status);
    throw e;
  }
}
