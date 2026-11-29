// Rutas de la API de la demostración que conectan el formulario de NEXA FEL con Digifact TEST. TODA llamada a Digifact ocurre aquí, en el servidor:
// el navegador solo habla con estas rutas (misma sesión, misma cabecera de la demostración) y NUNCA recibe credenciales, tokens ni documentos en bruto.
// La empresa, la persona y los permisos salen de la SESIÓN y de la base de datos; nunca de lo que mande el navegador.
import type { BdDemo } from "./bd.ts";
import { marcar } from "./medicion.ts";
import { enAlcance, type Alcance } from "./alcance_establecimientos.ts";
import { tiposDisponibles } from "./tipos_disponibles.ts";
import { ErrorFelGt, type ContextoFel, type DocumentoFel, type ServicioFelGt } from "../../proveedores/src/felgt_servicio.ts";
import { consultarReceptorNit, crearLimitador, ErrorReceptorNit, TOPE_REAL_GLOBAL, TOPE_REAL_POR_EMPRESA } from "./receptor_nit.ts";
import type { ConsultorNit } from "./digifact_nit_entorno.ts";
import type { ConsultorCui } from "./digifact_cui_entorno.ts";
import { tiposCertificablesTest } from "./tipos_prueba.ts";
import { correoConFormatoNuc, type PoliticaCorreoDigifact } from "./digifact_correo_entorno.ts";
import { consultarReceptorCui, TOPE_CUI_GLOBAL, TOPE_CUI_POR_EMPRESA } from "./receptor_cui.ts";

type Obj = Record<string, unknown>;
export interface CtxDigifact {
  m: string; ruta: string; a: { clave: string; id: string }; empresa: string;
  cuerpo: () => Promise<Obj>; id: (x: string) => string; json: (x: unknown, s?: number) => Response; permisos: () => Promise<string[]>;
  detalle?: (id: string) => Promise<unknown>;
  alcance?: Alcance | null;   // alcance de establecimientos de la persona (solo si la función está encendida): un documento fuera de él responde «no encontrado»
  revisar?: (id: string, version: number) => Promise<void>;   // marca el borrador como revisado (misma regla que POST …/estado)   // el documento ya armado: la respuesta de «certificar» lo lleva para que la pantalla NO tenga que pedirlo de nuevo
}
const limitadores = new WeakMap<BdDemo, (empresa: string) => boolean>();   // un tope de consultas de NIT por minuto y por empresa (simulador), por base de datos
const limitadoresCui = new WeakMap<BdDemo, { sim: (e: string) => boolean; empresa: (e: string) => boolean; global: () => boolean }>();   // consulta de CUI (dato personal): simulador 20/min por empresa; REAL 5/min por empresa + tope global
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
  return {
    id: String(d.id), empresaId: String(d.empresa_id), estadoPreparacion: String(d.estado_preparacion), estadoFiscal: String(d.estado_fiscal),
    tipoDte: String(d.tipo_dte ?? "FACT"),
    ...(d.establecimiento_id ? { establecimientoId: String(d.establecimiento_id), ...(/^[0-9]{1,4}$/.test(String(d.est_codigo ?? "")) ? { establecimientoCodigo: Number(d.est_codigo) } : {}) } : {}),   // leído de la base, nunca del navegador
    ...(d.fecha_emision_prevista ? { fechaEmisionPrevista: String(d.fecha_emision_prevista).slice(0, 10) } : {}),   // la fecha ELEGIDA: es la que viaja en Header.IssuedDateTime
    ...(ro ? { origen: { tipo: String(ro.tipo), autorizacion: String(ro.autorizacion), fechaEmision: String(ro.fecha_emision), serie: String(ro.serie), numero: String(ro.numero), receptorId: String(ro.receptor_id) } } : {}),
    ...(d.motivo_ajuste ? { motivoAjuste: String(d.motivo_ajuste) } : {}), ...(d.tipo_recibo ? { tipoRecibo: String(d.tipo_recibo) } : {}),
    receptor: { tipoId: (["NIT", "CUI", "CF"].includes(tipo) ? tipo : "EXT") as "NIT", id: tipo === "CF" ? "CF" : String(d.c_num ?? "").replace(/-/g, ""), nombre: String(d.c_nombre ?? "").trim() || (tipo === "CF" ? "CONSUMIDOR FINAL" : "") },
    lineas: ls.map((l) => ({ tipo: String(l.concepto_tipo ?? "servicio").toLowerCase() === "bien" ? "Bien" as const : "Servicio" as const, descripcion: String(l.descripcion), cantidad: String(l.cantidad), precioUnitario: String(l.precio_unitario),
      descuento: String(l.descuento ?? "0"), ...(l.unidad_medida ? { unidad: String(l.unidad_medida).slice(0, 20) } : {}) })),
  };
}

/** Atiende las rutas de Digifact. Devuelve null si la ruta no es de este módulo. */
export async function rutasDigifact(c: CtxDigifact, bd: BdDemo, svc: ServicioFelGt | undefined, consultor?: ConsultorNit, consultorCui?: ConsultorCui, politicaCorreo?: PoliticaCorreoDigifact): Promise<Response | null> {
  const { m, ruta } = c; let r: RegExpExecArray | null;
  const esNit = m === "POST" && ruta === "/api/digifact/nit", esEstado = m === "GET" && ruta === "/api/digifact/estado", esReceptor = m === "POST" && ruta === "/api/receptores/nit", esReceptorCui = m === "POST" && ruta === "/api/receptores/cui";
  const rd = (m === "POST" || m === "GET") && (r = /^\/api\/documentos\/([^/]+)\/digifact(?:\/(validar|preparar|certificar|certificar-todo|conciliar|anular|conciliar-anulacion|consultar|xml|pdf|correo|destinatario))?$/.exec(ruta));
  const esCalentar = m === "POST" && ruta === "/api/digifact/calentar";
  if (esCalentar) {   // pide por adelantado el TOKEN de Digifact TEST (solo inicio de sesión: no envía ni consulta ningún documento) para que la primera certificación no espere ese paso
    const ctxK: ContextoFel = { empresaId: c.empresa, actorId: c.a.id, permisos: await c.permisos() };
    if (svc && ctxK.permisos.includes("fiscal.certificar")) { const b = await c.cuerpo().catch(() => ({} as Record<string, unknown>)); try { await svc.calentar(ctxK, { consulta: b.consulta === true }); } catch { /* la certificación mostrará el motivo real */ } }
    return c.json({ ok: true });
  }
  if (!esNit && !esEstado && !esReceptor && !esReceptorCui && !rd) return null;
  if (esReceptor) {   // autollenado del nombre del receptor: CF local, Digifact TEST si está habilitado, o simulador con datos ficticios (siempre desde el servidor, con la empresa y los permisos de la SESIÓN)
    if (!limitadores.has(bd)) limitadores.set(bd, crearLimitador());
    if (!limitesReales.has(bd)) { const e = crearLimitador(TOPE_REAL_POR_EMPRESA), g = crearLimitador(TOPE_REAL_GLOBAL); limitesReales.set(bd, { empresa: e, global: () => g("*") }); }
    const ctxR: ContextoFel = { empresaId: c.empresa, actorId: c.a.id, permisos: await c.permisos() };
    try {
      const b = await c.cuerpo();
      return c.json(await consultarReceptorNit(ctxR, b.nit, { consultor, limitador: limitadores.get(bd)!, limitadorReal: limitesReales.get(bd)!.empresa, limitadorGlobal: limitesReales.get(bd)!.global, auditar: async (evento, empresa, actor, datos) => { await bd.rpc("fel_auditar", { p_empresa: empresa, p_actor: actor, p_accion: evento, p_entidad: "receptor", p_entidad_id: "", p_datos: JSON.stringify(datos) }); } }));
    } catch (e) { if (e instanceof ErrorReceptorNit) return c.json({ codigo: e.codigo, mensaje: e.message }, e.status); throw e; }
  }
  if (esReceptorCui) {   // autollenado del nombre por CUI/DPI: Digifact TEST solo para la empresa autorizada, o simulador rotulado; el CUI nunca se registra ni se devuelve
    if (!limitadoresCui.has(bd)) { const sim = crearLimitador(), e = crearLimitador(TOPE_CUI_POR_EMPRESA), g = crearLimitador(TOPE_CUI_GLOBAL); limitadoresCui.set(bd, { sim, empresa: e, global: () => g("*") }); }
    const lc = limitadoresCui.get(bd)!, ctxC: ContextoFel = { empresaId: c.empresa, actorId: c.a.id, permisos: await c.permisos() };
    try {
      const b = await c.cuerpo();
      return c.json(await consultarReceptorCui(ctxC, b.cui, { consultor: consultorCui, limitador: lc.sim, limitadorReal: lc.empresa, limitadorGlobal: lc.global, auditar: async (evento, empresa, actor, datos) => { await bd.rpc("fel_auditar", { p_empresa: empresa, p_actor: actor, p_accion: evento, p_entidad: "receptor", p_entidad_id: "", p_datos: JSON.stringify(datos) }); } }));
    } catch (e) { if (e instanceof ErrorReceptorNit) return c.json({ codigo: e.codigo, mensaje: e.message }, e.status); throw e; }
  }
  if (esEstado) return c.json({ habilitado: !!svc, certificacion: !!svc, consultaNit: !!consultor && c.empresa.toLowerCase() === consultor.empresaId, consultaCui: !!consultorCui && c.empresa.toLowerCase() === consultorCui.empresaId, correoDigifact: { habilitado: !!politicaCorreo && await politicaCorreo.habilitadaPara(c.empresa), ambiente: politicaCorreo ? await politicaCorreo.ambiente(c.empresa) : "TEST", puedeAdministrarDestinatarios: (await c.permisos()).includes("correos.destinatarios_prueba") }, ambiente: "TEST", produccion: "bloqueada", anulacion: svc?.anulacionHabilitada(c.empresa) ? "test" : "cerrada", confirmacionAnulacion: "ANULAR", notaCredito: "cerrada", confirmacion: "CERTIFICAR-TEST", almacenamiento: svc ? (svc.almacenPersistente ? "persistente" : "temporal") : null, ...(svc ? { empresaConCanal: svc.estadoCanal(c.empresa).canal, ciclo: svc.estadoCanal(c.empresa).ciclo } : {}) });   // «certificacion» y «consultaNit» son interruptores distintos
  if (!svc) return c.json(NO_HABILITADO, 503);
  const ctx: ContextoFel = { empresaId: c.empresa, actorId: c.a.id, permisos: await c.permisos() };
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
        const x = await bd.rpc("fel_sys_auditoria_ultima", { p_empresa: c.empresa, p_accion: "digifact_test.correo_solicitado", p_entidad: "documento", p_entidad_id: docId }) as { ocurrido_en: unknown; datos: Obj } | null;
        const datosCorreo: Obj = typeof x?.datos === "string" ? (() => { try { return JSON.parse(x.datos as unknown as string) as Obj; } catch { return {}; } })() : (x?.datos ?? {});   // tolera registros guardados como cadena JSON
        return c.json({ solicitado: !!x, destinatario: x ? String(datosCorreo.destinatario ?? "") : null, cuando: x ? (x.ocurrido_en instanceof Date ? x.ocurrido_en.toISOString() : String(x.ocurrido_en)) : null, entrega: "sin_confirmacion" });
      }
      if (accion === "destinatario") {   // el correo REGISTRADO del cliente de ESTE documento, para prellenar la casilla. Solo de la empresa de la sesión (el cliente se busca con la empresa del documento, nunca con lo que mande el navegador) y solo para quien puede certificar.
        if (!politicaCorreo || !(await politicaCorreo.habilitadaPara(c.empresa))) return c.json({ codigo: "correo_no_habilitado", mensaje: politicaCorreo ? await politicaCorreo.motivoNoHabilitada(c.empresa) : "El envío de la factura por correo de Digifact no está habilitado para esta empresa." }, 403);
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
    const pedirCorreo = async (): Promise<{ correo?: string; rechazo?: Response }> => {
      if (b.enviar_correo !== true) return {};
      if (!politicaCorreo || !(await politicaCorreo.habilitadaPara(c.empresa))) return { rechazo: c.json({ codigo: "correo_no_habilitado", mensaje: politicaCorreo ? await politicaCorreo.motivoNoHabilitada(c.empresa) : "El envío de la factura por correo de Digifact no está habilitado para esta empresa." }, 403) };
      const x = typeof b.correo === "string" ? b.correo.trim() : ""; const v = await politicaCorreo.autorizar({ empresaId: c.empresa, permisos: ctx.permisos }, x);
      if (!v.ok) return { rechazo: c.json({ codigo: v.codigo.toLowerCase(), mensaje: v.mensaje }, v.codigo === "CORREO_INVALIDO" ? 400 : 403) };
      return { correo: x };
    };
    if (accion === "certificar-todo") {
      // UNA sola petición para «Certificar en TEST»: revisar (si hace falta) → preparar → certificar. Son EXACTAMENTE los mismos pasos y controles de siempre (cada uno con su permiso, su validación y su idempotencia), pero se evitan
      // dos viajes del navegador y las lecturas repetidas. La confirmación explícita sigue siendo obligatoria; la referencia y la huella del emisor las toma el servidor de la preparación que acaba de hacer.
      const pc = await pedirCorreo(); if (pc.rechazo) return pc.rechazo;
      if (typeof c.revisar !== "function") return null;
      let d0 = await doc();
      if (d0.estadoPreparacion === "borrador") {
        if (!ctx.permisos.includes("borradores.revisar")) throw new ErrorFelGt("NO_AUTORIZADO", "Tu rol no puede marcar el documento como revisado, paso previo a certificar");
        const v = Number(b.version); if (!Number.isInteger(v) || v < 1) throw new ErrorFelGt("ENTRADA", "Falta la versión del documento");
        await c.revisar(docId, v); d0 = await doc();
      }
      const prep = await svc.preparar(ctx, d0, { correo: pc.correo });
      const res = await svc.certificar(ctx, d0, { operacionId: prep.operacionId, confirmacion: b.confirmacion, referencia: prep.referencia, huellaEmisor: prep.huellaEmisor, correo: pc.correo, formatos: b.formatos });
      { const r = res as { prevueloMs?: number; tiempoDigifactMs?: number }; if (typeof r.prevueloMs === "number") marcar("prevuelo", r.prevueloMs); if (typeof r.tiempoDigifactMs === "number") marcar("dfx_total", r.tiempoDigifactMs); }   // tiempos de PARED (no sumas de llamadas en paralelo): chequeo previo y total de Digifact
      let actualizado: unknown; if (c.detalle) { try { actualizado = await c.detalle(docId); } catch { /* la pantalla lo pedirá como siempre */ } }
      return c.json({ ...res, preparacion: { operacionId: prep.operacionId, referencia: prep.referencia }, ...(actualizado ? { documento_actualizado: actualizado } : {}) });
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
      const res = await svc.certificar(ctx, await doc(), { operacionId: b.operacionId, confirmacion: b.confirmacion, referencia: b.referencia, huellaEmisor: b.huellaEmisor, correo: pc.correo, formatos: b.formatos });
      let actualizado: unknown; if (c.detalle) { try { actualizado = await c.detalle(docId); } catch { /* la pantalla lo pedirá como siempre */ } }
      return c.json(actualizado ? { ...res, documento_actualizado: actualizado } : res);
    }
    if (accion === "conciliar") return c.json(await svc.conciliar(ctx, b.operacionId));
    // ANULACIÓN en TEST: apagada por omisión (el servicio responde «anulacion_no_habilitada»); permiso, ANULAR, motivo, empresa, documento certificado en TEST y una sola llamada los exige el SERVIDOR
    if (accion === "anular") {
      const res = await svc.anular(ctx, await doc(), { motivo: b.motivo, confirmacion: b.confirmacion });
      let actualizado: unknown; if (c.detalle) { try { actualizado = await c.detalle(docId); } catch { /* la pantalla lo pedirá como siempre */ } }
      return c.json(actualizado ? { ...res, documento_actualizado: actualizado } : res);
    }
    if (accion === "conciliar-anulacion") {
      await doc();   // el documento debe existir y estar en el alcance de la persona
      const res = await svc.conciliarAnulacion(ctx, b.anulacionId);
      let actualizado: unknown; if (c.detalle) { try { actualizado = await c.detalle(docId); } catch { /* la pantalla lo pedirá como siempre */ } }
      return c.json(actualizado ? { ...res, documento_actualizado: actualizado } : res);
    }
    return null;
  } catch (e) {
    if (e instanceof ErrorFelGt) return c.json({ codigo: e.codigo.toLowerCase(), mensaje: e.message, ...(e.errores ? { errores: e.errores } : {}), ...(e.detalle ? { detalle: e.detalle } : {}) }, e.status);
    throw e;
  }
}
