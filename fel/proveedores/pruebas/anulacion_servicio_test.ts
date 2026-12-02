// ANULACIÓN en Digifact TEST (servicio ServicioFelGt) contra un Digifact SIMULADO fiel al contrato del cliente real (POST /CancelFelGT, GET /Shared SHARED_GETDTEINFO y reporte de acuses).
// Ninguna prueba toca la red ni usa credenciales reales. Cubre: escritura previa, una sola llamada, éxito, rechazo, incierto (timeout, 5xx, 429, ilegible, corte), doble clic simultáneo, permisos, empresa ajena,
// confirmación, documento no certificado / ya anulado, conciliación en ambos sentidos, consulta previa, interruptor apagado, reinicio del proceso, y las brechas de consulta de documentos e integridad XML/PDF.
// Uso: deno test -A pruebas/anulacion_servicio_test.ts
import assert from "node:assert/strict";
import { DigifactGt, ErrorDigifact, crearDigifactGt } from "../src/digifact_gt.ts";
import type { PeticionHttp, RespuestaHttp } from "../src/digifact.ts";
import { AlmacenAnulacionMemoria, AlmacenGtMemoria, CONFIRMACION_TEST, ErrorFelGt, ServicioFelGt, AUTORIZACION_CICLO, type ContextoFel, type DocumentoFel } from "../src/felgt_servicio.ts";
import { facturaPrueba } from "./digifact_gt_fixture.ts";

const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9", AUT = "BDE0DEC2-5ABE-468E-A6F1-0AB3637F2764", OTRA_AUT = "11111111-2222-4333-8444-555555555555", HUELLA = "0123456789abcdef";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const ok = (o: unknown, estado = 200): RespuestaHttp => ({ estado, cuerpo: typeof o === "string" ? o : JSON.stringify(o) });
const EMPRESA_A = "10000000-0000-0000-0000-00000000000a", EMPRESA_B = "10000000-0000-0000-0000-00000000000b";
const XML_REAL = `<?xml version="1.0" encoding="UTF-8"?><dte:GTDocumento><dte:NumeroAutorizacion Numero="5" Serie="A001">${AUT}</dte:NumeroAutorizacion></dte:GTDocumento>`, PDF_REAL = "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n";
const CERT = { code: "1", message: "Procesado Correctamente", authNumber: AUT, batch: "A001", serial: "5", enrolledTimeStamp: "2026-11-16T10:00:05", responseData1: btoa(XML_REAL), responseData3: btoa(PDF_REAL) };
const AHORA = new Date("2026-11-16T16:00:00Z");
const PERMISOS = ["borradores.ver", "clientes.ver", "fiscal.ver", "fiscal.certificar", "fiscal.anular", "fiscal.conciliar"];
const ctx = (empresaId = EMPRESA_A, permisos: string[] = PERMISOS): ContextoFel => ({ empresaId, actorId: "u-" + empresaId.slice(-1), permisos });
const doc = (empresaId = EMPRESA_A, id = "d1", extra: Partial<DocumentoFel> = {}): DocumentoFel => ({ id, empresaId, estadoPreparacion: "revisado", estadoFiscal: "ninguno", receptor: { tipoId: "CF", id: "CF", nombre: "CONSUMIDOR FINAL" },
  lineas: [{ tipo: "Servicio", descripcion: "Servicio de prueba NEXA FEL", cantidad: "1", precioUnitario: "100", descuento: "0", unidad: "SER" }], ...extra });
const certificado = (extra: Partial<DocumentoFel> = {}, id = "d1", empresa = EMPRESA_A) => doc(empresa, id, { estadoFiscal: "certificado", ...extra });
const MOTIVO = "Error en los datos del receptor";
const A = { motivo: MOTIVO, confirmacion: "ANULAR" };

/** Cómo responde el Digifact SIMULADO a POST /CancelFelGT; «efecto»: si Digifact realmente anula el DTE aunque la respuesta se pierda. */
type Esc = { respuesta: () => RespuestaHttp | never; efecto: boolean };
const lanza = (nombre: string) => () => { throw Object.assign(new Error("x"), { name: nombre }); };
const ESC: Record<string, Esc> = {
  exito: { respuesta: () => ok({ Codigo: "1", Mensaje: "Anulación Exitosa", Autorizacion: AUT }), efecto: true },
  rechazo: { respuesta: () => ok({ Codigo: "0", Mensaje: "El documento no se puede anular" }), efecto: false },
  timeout_aplicado: { respuesta: lanza("TiempoAgotado"), efecto: true }, timeout_no_aplicado: { respuesta: lanza("TiempoAgotado"), efecto: false },
  corte: { respuesta: lanza("Error"), efecto: true }, http500: { respuesta: () => ok({}, 500), efecto: false }, http503: { respuesta: () => ok("", 503), efecto: true }, http429: { respuesta: () => ok({}, 429), efecto: false }, http408: { respuesta: () => ok({}, 408), efecto: true },
  ilegible: { respuesta: () => ok("<html>basura</html>"), efecto: true }, sin_codigo: { respuesta: () => ok({ Mensaje: "algo" }), efecto: true }, codigo500: { respuesta: () => ok({ Codigo: "500", Mensaje: "error interno" }), efecto: false },
  otra_autorizacion: { respuesta: () => ok({ Codigo: "1", Mensaje: "Anulación Exitosa", Autorizacion: OTRA_AUT }), efecto: true },
};

interface Opc { escenario?: string; habilitada?: boolean; clientePermite?: boolean; almacenAnul?: AlmacenAnulacionMemoria | null; autorizada?: boolean; espera?: number; ahora?: () => Date; sinFilaEstatus?: boolean; documento?: (p: PeticionHttp) => RespuestaHttp }
function mundo(opc: Opc = {}) {
  const llamadas: PeticionHttp[] = []; let ultimaReferencia: string | null = null;
  const sim = { escenario: opc.escenario ?? "exito", dte: "vigente" as "vigente" | "anulado", consulta: "ok" as "ok" | "http500" | "ilegible" | "sin_estatus" | "no_encontrado", reporte: "ok" as "ok" | "vacio" | "http500", certificado: false, cancelaciones: [] as PeticionHttp[], enCancelacion: undefined as undefined | (() => Promise<void>) };
  const filaReporte = () => ({ NIT_EMISOR: "5888492", NE: "2", TIPO_DTE: "FACT", GUID: AUT, SERIE: "A001", NUMERO: "5", ESTATUS: sim.dte === "anulado" ? "ANULADO" : "", FECHA_DE_CERTIFICACION: "11/16/2026 10:00:05 AM", TOTAL: "100", REFERENCIA_INTERNA: String(ultimaReferencia).toUpperCase(), ACUSE_RECEPCION_ESTADO: "ACEPTADO_SAT" });
  const transporte = async (p: PeticionHttp): Promise<RespuestaHttp> => {
    llamadas.push(p);
    if (p.ruta === "/login/get_token") return ok({ token: TOKEN });
    if (p.ruta.startsWith("/v2/transform/nuc_json")) { ultimaReferencia = (JSON.parse(p.cuerpo!).AdditionalDocumentInfo.AdditionalInfo[0].Code as string); sim.certificado = true; return ok(CERT); }
    if (p.ruta === "/CancelFelGT") {
      sim.cancelaciones.push(p); await sim.enCancelacion?.();
      const e = ESC[sim.escenario]; if (e.efecto) sim.dte = "anulado";
      return e.respuesta();
    }
    if (p.ruta.startsWith("/GetDocument")) return (opc.documento ?? (() => ok({ RESPONSE: [] })))(p);
    if (p.ruta.startsWith("/Shared")) {
      const q = new URL("https://x" + p.ruta).searchParams, d1 = q.get("DATA1");
      if (d1 === "SHARED_GETDTEINFO") {
        if (sim.consulta === "http500") return ok({}, 500); if (sim.consulta === "ilegible") return ok("no es json"); if (sim.consulta === "no_encontrado" || !sim.certificado) return ok({ RESPONSE: [] });
        const f: Record<string, unknown> = { GUID: AUT, SERIE: "A001", NUMERO: "5", TIPO_DTE: "FACT", NIT_COMPRADOR: "CF", TOTAL: "100", FECHA_DE_EMISION: "2026-11-16T10:00:00", ESTATUS: sim.dte === "anulado" ? "ANULADO" : "" };
        if (sim.consulta === "sin_estatus") delete f.ESTATUS; return ok({ RESPONSE: [f] });
      }
      if (d1 === "SHARED_GETREPORTDAILYACUSES") return sim.reporte === "http500" ? ok({}, 500) : sim.certificado && sim.reporte === "ok" ? ok({ REQUEST_DATA: [{ Respuesta: "1" }], RESPONSE: [filaReporte()] }) : ok({ REQUEST_DATA: [{ Respuesta: "0" }], RESPONSE: [] });
    }
    return ok({}, 404);
  };
  const cliente = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, transporte, permitirAnulacion: opc.clientePermite ?? true });
  const almacen = AlmacenGtMemoria.persistenteSimulado(), almacenAnul = opc.almacenAnul === null ? undefined : (opc.almacenAnul ?? AlmacenAnulacionMemoria.persistenteSimulado());
  let autorizada: string | null = opc.autorizada === false ? null : AUTORIZACION_CICLO; const aud: { evento: string; detalle: Record<string, unknown> }[] = [];
  let reloj = opc.ahora ?? (() => AHORA);
  const emisor = { emisor: facturaPrueba().emisor, huella: HUELLA };
  const armar = (alm: AlmacenGtMemoria, an?: AlmacenAnulacionMemoria) => new ServicioFelGt({ clienteDe: (e) => (e === EMPRESA_A ? cliente : null), emisorDe: (e) => (e === EMPRESA_A ? emisor : null), almacen: alm, autorizaPrueba: () => autorizada, ahora: () => reloj(),
    auditar: (evento, _c, detalle) => { aud.push({ evento, detalle }); }, esperaAnulacionMs: opc.espera ?? 0,
    ...(opc.habilitada === false ? {} : { anulacionHabilitada: (e: string) => e === EMPRESA_A }), ...(an ? { almacenAnulacion: an } : {}) });
  const s = armar(almacen, almacenAnul);
  return { s, armar, llamadas, almacen, almacenAnul, aud, sim, cliente, autorizar: (a: string | null) => { autorizada = a; }, relojA: (f: () => Date) => { reloj = f; }, cancelaciones: () => sim.cancelaciones.length,
    /** certifica un documento (UNA vez, con Digifact simulado) y devuelve su contexto */
    async certificarDoc(id = "d1") {
      const c = ctx(), d = doc(EMPRESA_A, id); const p = await s.preparar(c, d);
      const r = await s.certificar(c, d, { operacionId: p.operacionId, confirmacion: CONFIRMACION_TEST, referencia: p.referencia, huellaEmisor: p.huellaEmisor }); assert.equal(r.operacion.estado, "certificada");
      return r;
    } };
}
const rechaza = async (p: Promise<unknown>, codigo: string, msg = "") => { await assert.rejects(p, (e: unknown) => e instanceof ErrorFelGt && e.codigo === codigo, `se esperaba ${codigo}${msg ? " · " + msg : ""}`); };
const salioAlgo = (m: ReturnType<typeof mundo>) => m.cancelaciones() > 0;
const docEstado = (m: ReturnType<typeof mundo>, id = "d1") => m.almacenAnul?.estadoDocumento.get(id);

Deno.test("INTERRUPTOR APAGADO por omisión: sin habilitarla no se consulta ni se envía NADA a Digifact; con el servicio habilitado pero el cliente cerrado, tampoco se anula", async () => {
  const m = mundo({ habilitada: false }); await m.certificarDoc(); const antes = m.llamadas.length;
  assert.equal(m.s.anulacionHabilitada(EMPRESA_A), false);
  await rechaza(m.s.anular(ctx(), certificado(), A), "ANULACION_NO_HABILITADA");
  assert.equal(m.llamadas.length, antes, "ni una sola llamada a Digifact"); assert.deepEqual(await m.s.estadoAnulaciones(ctx(), "d1"), []);
  assert.equal((await m.almacenAnul!.deDocumento(EMPRESA_A, "d1")).length, 0, "ni una escritura");
  // sin almacén de anulaciones: apagada aunque el interruptor esté
  const sinAlm = mundo({ almacenAnul: null }); await sinAlm.certificarDoc(); assert.equal(sinAlm.s.anulacionHabilitada(EMPRESA_A), false); await rechaza(sinAlm.s.anular(ctx(), certificado(), A), "ANULACION_NO_HABILITADA");
  // defensa en profundidad: el servicio la admite pero el CLIENTE de Digifact está cerrado (permitirAnulacion apagado): nada sale y el documento sigue certificado
  const c = mundo({ clientePermite: false }); await c.certificarDoc();
  const r = await c.s.anular(ctx(), certificado(), A); assert.equal(c.cancelaciones(), 0); assert.equal(r.reutilizada, false); assert.ok("error" in r && r.error?.tipo === "no_permitido");
  assert.equal(r.anulacion.estado, "no_enviada"); assert.equal(docEstado(c), "certificado");
  // la conciliación sin almacén también se niega
  await rechaza(sinAlm.s.conciliarAnulacion(ctx(), "x"), "ANULACION_NO_HABILITADA");
});

Deno.test("éxito: ESCRITURA PREVIA antes de llamar (anulando + documento «anulación solicitada»), UNA llamada, resultado anulada ⇒ documento ANULADO y auditoría de cada paso", async () => {
  const m = mundo(); await m.certificarDoc();
  let visto: { estado?: string; doc?: string } = {};
  m.sim.enCancelacion = async () => { visto = { estado: (await m.almacenAnul!.deDocumento(EMPRESA_A, "d1"))[0]?.estado, doc: docEstado(m) }; };
  const r = await m.s.anular(ctx(), certificado(), A);
  assert.deepEqual(visto, { estado: "anulando", doc: "anulacion_solicitada" }, "al llamar a Digifact la base ya sabía que se estaba anulando");
  assert.equal(m.cancelaciones(), 1); assert.equal(r.reutilizada, false); assert.equal(r.anulacion.estado, "anulada"); assert.equal(docEstado(m), "anulado");
  const cuerpo = JSON.parse(m.sim.cancelaciones[0].cuerpo!);
  assert.deepEqual(cuerpo, { Taxid: "5888492", Autorizacion: AUT, IdReceptor: "CF", FechaEmisionDocumentoAnular: "2026-11-16T10:00:00", MotivoAnulacion: MOTIVO, Username: "USUARIO_TEST" }, "cuerpo exacto del contrato, con receptor y fecha tal como se certificaron");
  assert.equal((await m.s.estadoAnulaciones(ctx(), "d1"))[0].estado, "anulada");
  const ev = m.aud.map((a) => a.evento).filter((e) => e.includes("anulacion")); assert.deepEqual(ev, ["digifact_test.anulacion_iniciada", "digifact_test.anulacion_anulada"], "auditoría: inicio y resultado");
  const todo = JSON.stringify(m.aud) + JSON.stringify(r); for (const secreto of [CLAVE, "firma-secreta", MOTIVO]) assert.ok(!todo.includes(secreto), `ni la auditoría ni la respuesta contienen «${secreto.slice(0, 8)}…»`);
});

Deno.test("rechazo confirmado: vuelve a CERTIFICADO con el motivo del rechazo; se puede pedir otra anulación (nueva operación) y jamás se anula dos veces", async () => {
  const m = mundo({ escenario: "rechazo" }); await m.certificarDoc();
  const r = await m.s.anular(ctx(), certificado(), A);
  assert.equal(r.anulacion.estado, "rechazada"); assert.equal(r.anulacion.resultado?.codigo, "0"); assert.match(String(r.anulacion.resultado?.mensaje), /no se puede anular/); assert.equal(docEstado(m), "certificado");
  m.sim.escenario = "exito";
  const r2 = await m.s.anular(ctx(), certificado(), A); assert.equal(r2.anulacion.estado, "anulada"); assert.notEqual(r2.anulacion.id, r.anulacion.id); assert.equal(m.cancelaciones(), 2); assert.equal(docEstado(m), "anulado");
  const r3 = await m.s.anular(ctx(), certificado(), A); assert.equal(r3.reutilizada, true); assert.equal(r3.anulacion.estado, "anulada"); assert.equal(m.cancelaciones(), 2, "ya anulada: no hay tercera llamada");
});

for (const esc of ["timeout_aplicado", "timeout_no_aplicado", "corte", "http500", "http503", "http429", "http408", "ilegible", "sin_codigo", "codigo500", "otra_autorizacion"]) {
  Deno.test(`resultado INCIERTO (${esc}): «desconocida», documento BLOQUEADO, UNA llamada, sin reintento automático (repetir, volver a pedir y conciliar sin certeza no reenvían)`, async () => {
    const m = mundo({ escenario: esc }); await m.certificarDoc();
    const r = await m.s.anular(ctx(), certificado(), A);
    assert.equal(r.anulacion.estado, "desconocida", esc); assert.equal(docEstado(m), "anulacion_solicitada", "documento bloqueado"); assert.equal(m.cancelaciones(), 1); assert.match(String("aviso" in r ? r.aviso : ""), /BLOQUEADO/);
    // repetir (doble clic tardío, reintento del navegador, otra persona): la MISMA operación; ninguna llamada nueva
    for (let i = 0; i < 3; i++) { const x = await m.s.anular(ctx(), certificado({ estadoFiscal: "anulacion_solicitada" }), A); assert.equal(x.reutilizada, true); assert.equal(x.anulacion.id, r.anulacion.id); }
    assert.equal(m.cancelaciones(), 1, "NUNCA se reintenta sola ni a petición mientras sea desconocida");
    // la conciliación solo LEE: sin certeza (consulta caída) sigue bloqueada
    m.sim.consulta = "http500"; const c = await m.s.conciliarAnulacion(ctx(), r.anulacion.id); assert.equal(c.resultado, "indeterminado"); assert.equal(docEstado(m), "anulacion_solicitada"); assert.equal(m.cancelaciones(), 1);
    // con certeza: lo que Digifact diga de verdad (en los escenarios «aplicado» el DTE SÍ quedó anulado; en los demás sigue vigente)
    m.sim.consulta = "ok"; const f = await m.s.conciliarAnulacion(ctx(), r.anulacion.id);
    if (ESC[esc].efecto) { assert.equal(f.resultado, "anulada"); assert.equal(docEstado(m), "anulado"); } else { assert.equal(f.resultado, "certificado"); assert.equal(docEstado(m), "certificado"); }
    assert.equal(m.cancelaciones(), 1, "conciliar nunca llama a /CancelFelGT");
    if (!ESC[esc].efecto) { const otra = await m.s.anular(ctx(), certificado(), A); assert.equal(m.cancelaciones(), 2); assert.notEqual(otra.anulacion.id, r.anulacion.id, "tras confirmar que NO se anuló, una persona puede pedir otra"); }
  });
}

Deno.test("excepción inesperada del adaptador (no es de Digifact): «desconocida», nunca éxito ni reenvío", async () => {
  const m = mundo(); await m.certificarDoc();
  const roto = { ...m.cliente, consultarDte: m.cliente.consultarDte.bind(m.cliente), conciliarPorReferencia: m.cliente.conciliarPorReferencia.bind(m.cliente), consultarNit: m.cliente.consultarNit.bind(m.cliente), certificar: m.cliente.certificar.bind(m.cliente), obtenerDocumento: m.cliente.obtenerDocumento.bind(m.cliente), anular: () => { throw new TypeError("fallo interno"); } };
  const an = AlmacenAnulacionMemoria.persistenteSimulado();
  const s = new ServicioFelGt({ clienteDe: () => roto as unknown as DigifactGt, emisorDe: () => ({ emisor: facturaPrueba().emisor, huella: HUELLA }), almacen: m.almacen, autorizaPrueba: () => AUTORIZACION_CICLO, ahora: () => AHORA, anulacionHabilitada: () => true, almacenAnulacion: an });
  const r = await s.anular(ctx(), certificado(), A); assert.equal(r.anulacion.estado, "desconocida"); assert.equal(r.anulacion.resultado?.motivoDesconocido, "excepcion_del_adaptador"); assert.equal(an.estadoDocumento.get("d1"), "anulacion_solicitada");
});

Deno.test("DOBLE CLIC / dos pestañas simultáneas: exactamente UNA llamada a /CancelFelGT; las demás reciben la misma operación", async () => {
  const m = mundo(); await m.certificarDoc();
  m.sim.enCancelacion = async () => { await new Promise((r) => setTimeout(r, 25)); };   // Digifact tarda: los demás clics llegan mientras tanto
  const rs = await Promise.all(Array.from({ length: 6 }, () => m.s.anular(ctx(), certificado(), A)));
  assert.equal(m.cancelaciones(), 1, "una sola anulación aunque se pulse seis veces a la vez"); assert.equal(rs.filter((r) => !r.reutilizada).length, 1);
  assert.equal(new Set(rs.map((r) => r.anulacion.id)).size, 1, "todos hablan de la misma operación"); assert.equal((await m.almacenAnul!.deDocumento(EMPRESA_A, "d1")).length, 1);
  // dos procesos (dos servicios sobre el MISMO almacén y la misma base) tampoco anulan dos veces
  const m2 = mundo(); await m2.certificarDoc(); m2.sim.enCancelacion = async () => { await new Promise((r) => setTimeout(r, 25)); };
  const otro = m2.armar(m2.almacen, m2.almacenAnul);
  await Promise.all([m2.s.anular(ctx(), certificado(), A), otro.anular(ctx(), certificado(), A)]); assert.equal(m2.cancelaciones(), 1);
});

Deno.test("PERMISOS: sin «fiscal.anular» no se anula (ni con certificar o ver), y conciliar exige «fiscal.conciliar»; nada sale ni se escribe", async () => {
  const m = mundo(); await m.certificarDoc(); const antes = m.llamadas.length;
  for (const permisos of [[], ["fiscal.ver"], ["fiscal.ver", "fiscal.certificar", "fiscal.conciliar", "borradores.ver"], ["fiscal.conciliar"]]) await rechaza(m.s.anular(ctx(EMPRESA_A, permisos), certificado(), A), "NO_AUTORIZADO", permisos.join());
  await rechaza(m.s.anular({ empresaId: "", actorId: "u", permisos: PERMISOS }, certificado(), A), "NO_AUTORIZADO", "contexto vacío");
  assert.equal(m.llamadas.length, antes); assert.equal((await m.almacenAnul!.deDocumento(EMPRESA_A, "d1")).length, 0);
  const inc = mundo({ escenario: "http500" }); await inc.certificarDoc(); const r = await inc.s.anular(ctx(), certificado(), A);
  for (const permisos of [[], ["fiscal.ver", "fiscal.anular"]]) await rechaza(inc.s.conciliarAnulacion(ctx(EMPRESA_A, permisos), r.anulacion.id), "NO_AUTORIZADO", "conciliar " + permisos.join());
  assert.equal(inc.cancelaciones(), 1);
});

Deno.test("EMPRESA AJENA: otra empresa no anula, no concilia, no ve anulaciones ni usa la operación de otra; sin canal propio nada sale", async () => {
  const m = mundo(); await m.certificarDoc(); const r0 = mundo({ escenario: "http500" }); await r0.certificarDoc(); const inc = await r0.s.anular(ctx(), certificado(), A);
  const antes = m.llamadas.length;
  await rechaza(m.s.anular(ctx(EMPRESA_B), certificado(), A), "NO_ENCONTRADO", "documento de A con contexto de B");   // el documento no pertenece a la empresa del contexto
  await rechaza(m.s.anular(ctx(EMPRESA_B), certificado({}, "d1", EMPRESA_B), A), "ANULACION_NO_HABILITADA", "el interruptor es solo de la empresa de la prueba");
  await rechaza(r0.s.conciliarAnulacion(ctx(EMPRESA_B), inc.anulacion.id), "NO_ENCONTRADO", "B no ve la anulación de A");
  assert.deepEqual(await m.s.estadoAnulaciones(ctx(EMPRESA_B), "d1"), []); assert.equal(m.llamadas.length, antes); assert.equal(m.cancelaciones(), 0);
  // un documento «de B» con el mismo id que uno de A no hereda su certificación
  const servB = new ServicioFelGt({ clienteDe: () => m.cliente, emisorDe: () => ({ emisor: facturaPrueba().emisor, huella: HUELLA }), almacen: m.almacen, autorizaPrueba: () => AUTORIZACION_CICLO, ahora: () => AHORA, anulacionHabilitada: () => true, almacenAnulacion: m.almacenAnul });
  await rechaza(servB.anular(ctx(EMPRESA_B), certificado({}, "d1", EMPRESA_B), A), "ESTADO", "sin certificación en TEST propia"); assert.equal(m.cancelaciones(), 0);
});

Deno.test("CONFIRMACIÓN y MOTIVO los exige el servidor: ANULAR exacto, motivo de 3 a 200; nada sale ni se escribe", async () => {
  const m = mundo(); await m.certificarDoc(); const antes = m.llamadas.length;
  for (const confirmacion of [undefined, "", "anular", "Anular", "ANULAR ", " ANULAR", "SI", "ANULAR-TEST", 1, null, ["ANULAR"]]) await rechaza(m.s.anular(ctx(), certificado(), { motivo: MOTIVO, confirmacion }), "CONFIRMACION", String(confirmacion));
  for (const motivo of [undefined, null, 5, "", "  ", "ab", " a ", "x".repeat(201)]) await rechaza(m.s.anular(ctx(), certificado(), { motivo, confirmacion: "ANULAR" }), "ENTRADA", String(motivo).slice(0, 10));
  assert.equal(m.llamadas.length, antes, "nada salió hacia Digifact"); assert.equal((await m.almacenAnul!.deDocumento(EMPRESA_A, "d1")).length, 0, "nada se escribió"); assert.equal(docEstado(m), undefined);
  // los extremos válidos SÍ pasan (3 y 200 caracteres)
  const a = await m.s.anular(ctx(), certificado(), { motivo: "abc", confirmacion: "ANULAR" }); assert.equal(a.anulacion.estado, "anulada");
  const n = mundo(); await n.certificarDoc(); const b = await n.s.anular(ctx(), certificado(), { motivo: "y".repeat(200), confirmacion: "ANULAR" }); assert.equal(b.anulacion.estado, "anulada");
  assert.equal(JSON.parse(n.sim.cancelaciones[0].cuerpo!).MotivoAnulacion.length, 200);
});

Deno.test("DOCUMENTO: solo uno certificado EN TEST se anula; no certificado, ya anulado, simulado o de receptor no admitido se rechazan antes de escribir o enviar", async () => {
  const m = mundo(); await m.certificarDoc();
  for (const estado of ["ninguno", "pendiente_certificacion", "por_verificar", "rechazado", "anulado", "anulacion_solicitada"]) await rechaza(m.s.anular(ctx(), certificado({ estadoFiscal: estado }), A), "ESTADO", estado);
  await rechaza(m.s.anular(ctx(), certificado({}, "d-sin-certificar"), A), "ESTADO", "sin operación certificada en Digifact TEST (p. ej. certificado por un simulador)");
  await rechaza(m.s.anular(ctx(), certificado({ receptor: { tipoId: "NIT", id: "44-65", nombre: "X" } }), A), "VALIDACION", "un receptor que no cabe en la anulación");
  assert.equal(m.cancelaciones(), 0); assert.equal((await m.almacenAnul!.deDocumento(EMPRESA_A, "d1")).length, 0);
  // receptor NIT: viaja tal cual (mayúsculas)
  const n = mundo(); const c = ctx(); const d = doc(EMPRESA_A, "d1", { receptor: { tipoId: "NIT", id: "44653948", nombre: "EMPRESA DE PRUEBA, S.A." } }); const p = await n.s.preparar(c, d);
  await n.s.certificar(c, d, { operacionId: p.operacionId, confirmacion: CONFIRMACION_TEST, referencia: p.referencia, huellaEmisor: p.huellaEmisor });
  await n.s.anular(c, { ...d, estadoFiscal: "certificado" }, A); assert.equal(JSON.parse(n.sim.cancelaciones[0].cuerpo!).IdReceptor, "44653948");
  // una vez anulado, el documento ya no admite otra anulación y repetir devuelve la misma operación (sin llamar)
  const r = await m.s.anular(ctx(), certificado(), A); assert.equal(r.anulacion.estado, "anulada"); const otra = await m.s.anular(ctx(), certificado({ estadoFiscal: "anulado" }), A); assert.equal(otra.reutilizada, true); assert.equal(m.cancelaciones(), 1);
});

Deno.test("AUTORIZACIÓN de la prueba: sin «CICLO-TEST» ni la referencia de esa certificación no se anula (mismo control que certificar)", async () => {
  const m = mundo(); const cert = await m.certificarDoc(); m.autorizar(null);
  await rechaza(m.s.anular(ctx(), certificado(), A), "PRUEBA_NO_AUTORIZADA"); m.autorizar("00000000-0000-5000-8000-000000000009"); await rechaza(m.s.anular(ctx(), certificado(), A), "PRUEBA_NO_AUTORIZADA", "otra referencia");
  assert.equal(m.cancelaciones(), 0); m.autorizar(cert.operacion.referencia); assert.equal((await m.s.anular(ctx(), certificado(), A)).anulacion.estado, "anulada", "autorizada expresamente la referencia certificada");
});

Deno.test("CONSULTA PREVIA: si Digifact YA muestra el documento anulado no se envía nada; si no se puede comprobar, tampoco (y no se escribe)", async () => {
  const m = mundo(); await m.certificarDoc(); m.sim.dte = "anulado";   // alguien lo anuló directamente en Digifact
  const r = await m.s.anular(ctx(), certificado(), A); assert.equal(m.cancelaciones(), 0, "jamás anular dos veces"); assert.equal(r.anulacion.estado, "anulada"); assert.equal(r.anulacion.resultado?.fuente, "consulta_previa"); assert.equal(docEstado(m), "anulado"); assert.match(String("aviso" in r ? r.aviso : ""), /NO se envió nada/);
  for (const falla of ["http500", "ilegible", "no_encontrado"] as const) {
    const n = mundo(); await n.certificarDoc(); n.sim.consulta = falla; n.sim.reporte = "vacio";   // ni la consulta ni el reporte de acuses dan certeza
    await rechaza(n.s.anular(ctx(), certificado(), A), "PREVUELO", falla); assert.equal(n.cancelaciones(), 0); assert.equal((await n.almacenAnul!.deDocumento(EMPRESA_A, "d1")).length, 0, "nada escrito: se puede repetir cuando Digifact responda");
    n.sim.consulta = "ok"; assert.equal((await n.s.anular(ctx(), certificado(), A)).anulacion.estado, "anulada");
  }
  // la consulta no encuentra el DTE pero el reporte de acuses sí: se usa el reporte (y se anula una sola vez)
  const rr = mundo(); await rr.certificarDoc(); rr.sim.consulta = "no_encontrado"; assert.equal((await rr.s.anular(ctx(), certificado(), A)).anulacion.estado, "anulada"); assert.equal(rr.cancelaciones(), 1);
  const rc = mundo(); await rc.certificarDoc(); rc.sim.consulta = "no_encontrado"; rc.sim.dte = "anulado"; await rc.s.anular(ctx(), certificado(), A); assert.equal(rc.cancelaciones(), 0, "el reporte lo muestra anulado: no se envía");
  // la consulta del DTE no trae estatus: se usa el reporte de acuses (que sí lo trae) para no anular dos veces
  const s = mundo(); await s.certificarDoc(); s.sim.consulta = "sin_estatus"; s.sim.dte = "anulado";
  const x = await s.s.anular(ctx(), certificado(), A); assert.equal(s.cancelaciones(), 0); assert.equal(x.anulacion.resultado?.fuente, "consulta_previa");
  const v = mundo(); await v.certificarDoc(); v.sim.consulta = "sin_estatus"; assert.equal((await v.s.anular(ctx(), certificado(), A)).anulacion.estado, "anulada"); assert.equal(v.cancelaciones(), 1);
});

Deno.test("CONCILIACIÓN en ambos sentidos: anulado ⇒ se adopta; vigente ⇒ vuelve a certificado (tras la espera mínima); sin certeza ⇒ bloqueada y contada; solo lectura", async () => {
  let ahora = AHORA.getTime();
  const m = mundo({ escenario: "timeout_aplicado", espera: 120_000, ahora: () => new Date(ahora) }); await m.certificarDoc();
  const r = await m.s.anular(ctx(), certificado(), A); assert.equal(r.anulacion.estado, "desconocida");
  // Digifact SÍ anuló (el timeout ocultó la respuesta): se adopta aunque sea pronto
  const a = await m.s.conciliarAnulacion(ctx(), r.anulacion.id); assert.equal(a.resultado, "anulada"); assert.equal(a.anulacion.resultado?.fuente, "conciliacion"); assert.equal(docEstado(m), "anulado");
  assert.equal((await m.s.conciliarAnulacion(ctx(), r.anulacion.id)).resultado, "sin_cambios", "ya cerrada: no cambia");
  // Digifact NO anuló: antes de la espera mínima no se concluye (podría seguir en proceso); después, vuelve a certificado
  const n = mundo({ escenario: "timeout_no_aplicado", espera: 120_000, ahora: () => new Date(ahora) }); await n.certificarDoc();
  const r2 = await n.s.anular(ctx(), certificado(), A);
  const pronto = await n.s.conciliarAnulacion(ctx(), r2.anulacion.id); assert.equal(pronto.resultado, "demasiado_pronto"); assert.equal(pronto.anulacion.estado, "desconocida"); assert.equal(pronto.anulacion.intentosConciliacion, 1); assert.equal(docEstado(n), "anulacion_solicitada");
  ahora += 121_000; const tarde = await n.s.conciliarAnulacion(ctx(), r2.anulacion.id); assert.equal(tarde.resultado, "certificado"); assert.equal(tarde.anulacion.estado, "rechazada"); assert.equal(tarde.anulacion.resultado?.codigo, "no_anulado_confirmado"); assert.equal(docEstado(n), "certificado");
  assert.equal(n.cancelaciones(), 1, "la conciliación jamás llama a /CancelFelGT");
  assert.ok(n.llamadas.filter((l) => l.ruta !== "/CancelFelGT" && !l.ruta.startsWith("/v2/") && l.ruta !== "/login/get_token").every((l) => l.metodo === "GET"), "todo lo demás es consulta de solo lectura");
  const ev = n.aud.map((x) => x.evento); assert.ok(ev.includes("digifact_test.anulacion_conciliacion_sin_resultado") && ev.includes("digifact_test.anulacion_conciliada"), "auditoría de cada paso de la conciliación");
});

Deno.test("PROCESO CAÍDO a mitad de la anulación: «anulando» huérfana pasa a «desconocida» al conciliar; un servicio NUEVO sobre el mismo almacén (reinicio) no la repite", async () => {
  let ahora = AHORA.getTime(); const m = mundo({ ahora: () => new Date(ahora) }); await m.certificarDoc();
  const huerfana = { id: crypto.randomUUID(), empresaId: EMPRESA_A, documentoId: "d1", operacionCertId: (await m.almacen.deDocumento(EMPRESA_A, "d1"))[0].id, autorizacion: AUT, nitReceptor: "CF", fechaEmision: "2026-11-16T10:00:00", motivo: MOTIVO, estado: "anulando" as const, creada: ahora, actualizada: ahora, actorId: "u-a", intentosConciliacion: 0 };
  await m.almacenAnul!.iniciar(huerfana);   // el proceso murió justo después de la escritura previa, sin saber si llamó
  const reiniciado = m.armar(m.almacen, m.almacenAnul); const x = await reiniciado.anular(ctx(), certificado({ estadoFiscal: "anulacion_solicitada" }), A); assert.equal(x.reutilizada, true); assert.equal(m.cancelaciones(), 0, "tras el reinicio NO se vuelve a llamar");
  assert.equal((await reiniciado.conciliarAnulacion(ctx(), huerfana.id)).resultado, "sin_cambios", "recién escrita: aún puede estar en vuelo");
  ahora += 3 * 60_000; const c = await reiniciado.conciliarAnulacion(ctx(), huerfana.id); assert.equal(c.resultado, "certificado"); assert.equal(c.anulacion.estado, "rechazada"); assert.equal(m.cancelaciones(), 0);
});

Deno.test("sin almacén PERSISTENTE de anulaciones no se envía nada; un cliente sin anulación no puede usarla; receptor y fecha vienen del servidor", async () => {
  const m = mundo({ almacenAnul: new AlmacenAnulacionMemoria() }); await m.certificarDoc(); await rechaza(m.s.anular(ctx(), certificado(), A), "ALMACEN_NO_PERSISTENTE"); assert.equal(m.cancelaciones(), 0);
  const s = new ServicioFelGt({ clienteDe: () => ({ ambiente: m.cliente.ambiente, consultarNit: m.cliente.consultarNit.bind(m.cliente), certificar: m.cliente.certificar.bind(m.cliente), conciliarPorReferencia: m.cliente.conciliarPorReferencia.bind(m.cliente), obtenerDocumento: m.cliente.obtenerDocumento.bind(m.cliente) }), emisorDe: () => ({ emisor: facturaPrueba().emisor, huella: HUELLA }),
    almacen: m.almacen, autorizaPrueba: () => AUTORIZACION_CICLO, ahora: () => AHORA, anulacionHabilitada: () => true, almacenAnulacion: AlmacenAnulacionMemoria.persistenteSimulado() });
  await rechaza(s.anular(ctx(), certificado(), A), "SIN_CANAL");
});

Deno.test("PRODUCCIÓN BLOQUEADA: el cliente no se crea para producción ni con anulación habilitada; ninguna petición va a otro servidor", async () => {
  assert.throws(() => crearDigifactGt({ ambiente: "produccion" as "test", nit: "5888492", usuario: "U", obtenerClave: () => CLAVE, permitirAnulacion: true }), (e: unknown) => e instanceof ErrorDigifact && e.tipo === "no_permitido");
  const m = mundo(); await m.certificarDoc(); await m.s.anular(ctx(), certificado(), A);
  assert.ok(m.llamadas.every((l) => !/^https?:/.test(l.ruta) && (l.ruta === "/CancelFelGT" || l.ruta.startsWith("/") )), "rutas relativas: el transporte real las ata a testnucgt.digifact.com/api");
});

Deno.test("BRECHA cerrada: consulta de un documento por su autorización (solo lectura, sin nombres ni importes) con permiso, empresa y coincidencia", async () => {
  const m = mundo(); await m.certificarDoc();
  const r = await m.s.consultarDocumento(ctx(), "d1"); assert.deepEqual(r, { encontrado: true, coincideAutorizacion: true, coincideSerieNumero: true, anulado: false });
  assert.ok(!JSON.stringify(r).includes("EMPRESA") && !JSON.stringify(r).includes("5888492"));
  await m.s.anular(ctx(), certificado(), A); assert.equal((await m.s.consultarDocumento(ctx(), "d1") as { anulado: boolean | null }).anulado, true);
  m.sim.consulta = "sin_estatus"; assert.equal((await m.s.consultarDocumento(ctx(), "d1") as { anulado: boolean | null }).anulado, null, "sin estatus no se adivina");
  m.sim.consulta = "no_encontrado"; assert.deepEqual(await m.s.consultarDocumento(ctx(), "d1"), { encontrado: false });
  m.sim.consulta = "http500"; await rechaza(m.s.consultarDocumento(ctx(), "d1"), "ENTRADA");
  await rechaza(m.s.consultarDocumento(ctx(EMPRESA_A, []), "d1"), "NO_AUTORIZADO"); await rechaza(m.s.consultarDocumento(ctx(EMPRESA_B), "d1"), "NO_ENCONTRADO"); await rechaza(m.s.consultarDocumento(ctx(), "otro"), "NO_ENCONTRADO");
});

Deno.test("BRECHA cerrada: INTEGRIDAD del XML/PDF fiscal — la huella guardada se compara con la que Digifact entrega hoy; si difiere se avisa y NUNCA se reemplaza lo guardado", async () => {
  let entrega: { xml?: string; pdf?: string } | null = { xml: btoa(XML_REAL), pdf: btoa(PDF_REAL) };
  const m = mundo({ documento: () => ok(entrega ? { RESPONSE: [{ responseData1: entrega.xml, responseData3: entrega.pdf }] } : { RESPONSE: [] }) }); await m.certificarDoc();
  const guardadoXml = await m.s.descargar(ctx(), "d1", "xml");
  for (const tipo of ["xml", "pdf"]) { const r = await m.s.verificarIntegridad(ctx(), "d1", tipo); assert.equal(r.resultado, "coincide", tipo); assert.equal(r.sha256Local, r.sha256Digifact); }
  entrega = { xml: btoa(XML_REAL.replace("A001", "A002")), pdf: btoa(PDF_REAL) };   // Digifact entrega otro XML (¡alerta!)
  const d = await m.s.verificarIntegridad(ctx(), "d1", "xml"); assert.equal(d.resultado, "difiere"); assert.notEqual(d.sha256Local, d.sha256Digifact); assert.ok(m.aud.some((a) => a.evento === "digifact_test.integridad_difiere"));
  assert.equal((await m.s.verificarIntegridad(ctx(), "d1", "pdf")).resultado, "coincide", "el PDF sigue igual");
  assert.deepEqual((await m.s.descargar(ctx(), "d1", "xml")).contenido, guardadoXml.contenido, "lo guardado no se tocó");
  entrega = null; assert.equal((await m.s.verificarIntegridad(ctx(), "d1", "xml")).resultado, "no_disponible");
  await rechaza(m.s.verificarIntegridad(ctx(), "d1", "html"), "ENTRADA"); await rechaza(m.s.verificarIntegridad(ctx(EMPRESA_B), "d1", "xml"), "NO_ENCONTRADO"); await rechaza(m.s.verificarIntegridad(ctx(EMPRESA_A, []), "d1", "xml"), "NO_AUTORIZADO");
  // sin copia local no hay con qué comparar
  const sc = mundo({ documento: () => ok({ RESPONSE: [] }) }); const c = ctx(), d1 = doc(EMPRESA_A, "d1"); const p = await sc.s.preparar(c, d1);
  await sc.s.certificar(c, d1, { operacionId: p.operacionId, confirmacion: CONFIRMACION_TEST, referencia: p.referencia, huellaEmisor: p.huellaEmisor, formatos: ["XML"] });
  const x = await sc.s.verificarIntegridad(c, "d1", "pdf"); assert.ok(["sin_copia_local", "coincide", "no_disponible"].includes(x.resultado));
});
