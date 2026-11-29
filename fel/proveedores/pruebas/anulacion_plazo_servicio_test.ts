// PLAZO DE ANULACIÓN en el servicio ServicioFelGt (Digifact TEST): rechazo con código estable ANTES de consultar, escribir o enviar nada; parámetros de plataforma leídos en cada petición; emisión (no certificación);
// zona horaria; documento no certificado; plazo informativo para la pantalla; conciliación; y la respuesta «pendiente de autorización» de la SAT (extemporánea) que NO es un rechazo.
// Cliente de Digifact SIMULADO con contadores (ninguna prueba toca la red ni usa credenciales). Uso: deno test pruebas/anulacion_plazo_servicio_test.ts
import assert from "node:assert/strict";
import { AlmacenAnulacionMemoria, AlmacenGtMemoria, AUTORIZACION_CICLO, ErrorFelGt, ServicioFelGt, type ClienteAnulacionGt, type ContextoFel, type DocumentoFel, type OperacionGt } from "../src/felgt_servicio.ts";
import type { ParametrosPlazoAnulacion } from "../src/plazo_anulacion.ts";
import { facturaPrueba } from "./digifact_gt_fixture.ts";

const EMPRESA = "10000000-0000-0000-0000-00000000000a", AUT = "BDE0DEC2-5ABE-468E-A6F1-0AB3637F2764", HUELLA = "0123456789abcdef", NIT = "44653948";
const PERMISOS = ["borradores.ver", "clientes.ver", "fiscal.ver", "fiscal.certificar", "fiscal.anular", "fiscal.conciliar"];
const ctx = (permisos: string[] = PERMISOS): ContextoFel => ({ empresaId: EMPRESA, actorId: "u-a", permisos });
const gt = (s: string) => new Date(`${s}-06:00`);
const A = { motivo: "Error en los datos del receptor", confirmacion: "ANULAR" };
const doc = (extra: Partial<DocumentoFel> = {}): DocumentoFel => ({ id: "d1", empresaId: EMPRESA, estadoPreparacion: "revisado", estadoFiscal: "certificado", receptor: { tipoId: "NIT", id: NIT, nombre: "RECEPTOR" }, tipoDte: "FACT",
  lineas: [{ tipo: "Servicio", descripcion: "Servicio de prueba", cantidad: "1", precioUnitario: "100", descuento: "0", unidad: "SER" }], ...extra });
const cfDoc = (extra: Partial<DocumentoFel> = {}) => doc({ receptor: { tipoId: "CF", id: "CF", nombre: "CONSUMIDOR FINAL" }, ...extra });

interface Opc { emision?: string; certificacion?: string; ahora?: string; parametros?: () => Partial<ParametrosPlazoAnulacion> | undefined | Promise<Partial<ParametrosPlazoAnulacion> | undefined>; sinParametros?: boolean; respuesta?: () => unknown; consultaVigente?: boolean }
/** Servicio con UNA operación certificada ya guardada (emisión y certificación a gusto) y un cliente de Digifact simulado que cuenta lo que se le pide. */
async function mundo(o: Opc = {}) {
  const c = { anular: 0, consultar: 0, reporte: 0 }; let reloj = gt(o.ahora ?? "2026-11-29T09:00:00");
  const aud: { evento: string; detalle: Record<string, unknown> }[] = [];
  const cliente = {
    anular: async () => { c.anular++; return (o.respuesta?.() ?? { tipo: "anulado", autorizacion: AUT, crudoSaneado: { Codigo: "1", Mensaje: "Anulación Exitosa", Autorizacion: AUT } }) as never; },
    consultarDte: async () => { c.consultar++; return { encontrado: true as const, tipoDte: "FACT", autorizacion: AUT, serie: "A001", numero: "5", fechaEmision: "x", nitComprador: NIT, total: "100", anulado: o.consultaVigente === false ? true : false }; },
    conciliarPorReferencia: async () => { c.reporte++; return { tipo: "no_encontrado" } as never; },
    consultarNit: async () => ({ encontrado: false }) as never, certificar: async () => { throw new Error("no se certifica aquí"); }, obtenerDocumento: async () => ({ encontrado: false }) as never,
  } as unknown as ClienteAnulacionGt;
  const almacen = AlmacenGtMemoria.persistenteSimulado(), almAnul = AlmacenAnulacionMemoria.persistenteSimulado();
  const op: OperacionGt = { id: "op-1", empresaId: EMPRESA, documentoId: "d1", referencia: "11111111-2222-4333-8444-555555555555", hash: "h", huellaEmisor: HUELLA, fechaEmision: `${o.emision ?? "2026-10-30T10:25:09"}-06:00`, establecimiento: 2, total: "100",
    estado: "certificada", creada: 0, actualizada: 0, actorId: "u-a", intentoDelDocumento: 1, intentosConciliacion: 0, resultado: { autorizacion: AUT, serie: "A001", numero: "5", fechaCertificacion: o.certificacion ?? "2026-11-02T09:00:00" } };
  await almacen.crear(op);
  let parametros = o.parametros;
  const s = new ServicioFelGt({ clienteDe: (e) => (e === EMPRESA ? cliente : null), emisorDe: (e) => (e === EMPRESA ? { emisor: facturaPrueba().emisor, huella: HUELLA } : null), almacen, autorizaPrueba: () => AUTORIZACION_CICLO, ahora: () => reloj,
    auditar: (evento, _c, detalle) => { aud.push({ evento, detalle }); }, esperaAnulacionMs: 0, anulacionHabilitada: (e) => e === EMPRESA, almacenAnulacion: almAnul, ...(o.sinParametros ? {} : { parametrosPlazoAnulacion: () => parametros?.() }) });
  return { s, c, almAnul, aud, almacen, relojA: (f: string) => { reloj = gt(f); }, params: (f: Opc["parametros"]) => { parametros = f; } };
}
const rechaza = async (p: Promise<unknown>, codigo: string): Promise<ErrorFelGt> => { let err: unknown; try { await p; } catch (e) { err = e; } assert.ok(err instanceof ErrorFelGt, `se esperaba ErrorFelGt ${codigo}`); assert.equal(err.codigo, codigo); return err; };
const nadaSalio = async (m: Awaited<ReturnType<typeof mundo>>) => { assert.equal(m.c.anular, 0, "no se llamó a /CancelFelGT"); assert.equal(m.c.consultar, 0, "ni siquiera la consulta previa"); assert.equal(m.c.reporte, 0); assert.equal((await m.almAnul.deDocumento(EMPRESA, "d1")).length, 0, "ni una escritura de anulación"); assert.equal(m.almAnul.estadoDocumento.get("d1"), undefined, "el documento sigue como estaba"); };

Deno.test("DENTRO del plazo: se anula con UNA llamada; el plazo informativo coincide con lo que valida el servidor", async () => {
  const m = await mundo({ ahora: "2026-11-29T09:00:00" });   // emitido el 30/oct, certificado el 2/nov; hoy domingo 29/nov; límite lunes 30/nov
  const p = await m.s.plazoAnulacion(ctx(), doc()); assert.equal(p?.estado, "vigente"); assert.equal(p?.venceDia, "2026-11-30"); assert.equal(p?.regla, "iva");
  const r = await m.s.anular(ctx(), doc(), A); assert.equal(r.reutilizada, false); assert.equal(r.anulacion.estado, "anulada"); assert.equal(m.c.anular, 1); assert.equal(m.almAnul.estadoDocumento.get("d1"), "anulado");
  assert.ok(!m.aud.some((x) => x.evento === "digifact_test.anulacion_fuera_de_plazo"));
});

Deno.test("EL ÚLTIMO INSTANTE y el siguiente, por el servicio: 23:59:29 del último día pasa (margen de omisión 30 s); 23:59:30 ya no y NO sale nada", async () => {
  const dentro = await mundo({ ahora: "2026-11-30T23:59:29" }); assert.equal((await dentro.s.anular(ctx(), doc(), A)).anulacion.estado, "anulada");
  const fuera = await mundo({ ahora: "2026-11-30T23:59:30" }); await rechaza(fuera.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO"); await nadaSalio(fuera);
  const sinMargen = await mundo({ ahora: "2026-11-30T23:59:59", parametros: () => ({ margenSegundos: 0 }) }); assert.equal((await sinMargen.s.anular(ctx(), doc(), A)).anulacion.estado, "anulada", "con margen 0, el último segundo vale");
});

Deno.test("VENCIDO: código estable, mensaje claro, plazo y sugerencia en el detalle, auditoría sin el motivo, y NADA sale ni se escribe (ni consulta previa)", async () => {
  const m = await mundo({ ahora: "2026-12-01T00:00:00" });
  const e = await rechaza(m.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO"); assert.equal(e.status, 422);
  assert.match(e.message, /Fuera de plazo para anular/); assert.match(e.message, /30\/11\/2026/); assert.match(e.message, /No se envió nada/);
  const pl = e.detalle?.plazo as Record<string, unknown>; assert.equal(pl.estado, "vencido"); assert.equal(pl.venceDia, "2026-11-30"); assert.equal((pl.sugerencia as { notaCredito: boolean }).notaCredito, true); assert.equal(pl.periodo, "2026-10");
  await nadaSalio(m);
  const a = m.aud.find((x) => x.evento === "digifact_test.anulacion_fuera_de_plazo"); assert.ok(a); assert.equal(a!.detalle.regla, "iva"); assert.ok(!JSON.stringify(m.aud).includes(A.motivo), "el texto del motivo no va a la auditoría");
  // repetir no cambia nada
  await rechaza(m.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO"); await nadaSalio(m);
  // el plazo informativo dice lo mismo
  assert.equal((await m.s.plazoAnulacion(ctx(), doc()))?.estado, "vencido");
});

Deno.test("CONSUMIDOR FINAL por el servicio: emitido el viernes, el sábado vale, el domingo 00:00 no", async () => {
  const sab = await mundo({ emision: "2026-11-27T10:00:00", ahora: "2026-11-28T23:59:00" }); assert.equal((await sab.s.anular(ctx(), cfDoc(), A)).anulacion.estado, "anulada");
  const dom = await mundo({ emision: "2026-11-27T10:00:00", ahora: "2026-11-29T00:00:00" }); const e = await rechaza(dom.s.anular(ctx(), cfDoc(), A), "ANULACION_FUERA_DE_PLAZO"); assert.match(e.message, /Consumidor Final solo se puede anular el día de su emisión y el día siguiente/); await nadaSalio(dom);
  assert.equal(((e.detalle?.plazo as Record<string, unknown>).regla), "cf");
});

Deno.test("EMISIÓN, no certificación: emitido el 30/oct y certificado el 2/nov, el 15/dic. está vencido (con la fecha de certificación aún habría plazo hasta el 31/dic.)", async () => {
  const m = await mundo({ emision: "2026-10-30T10:25:09", certificacion: "2026-11-02T09:00:00", ahora: "2026-12-15T10:00:00" });
  const e = await rechaza(m.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO"); const pl = e.detalle?.plazo as Record<string, unknown>; assert.equal(pl.periodo, "2026-10"); assert.equal(pl.fechaCertificacion, "2026-11-02"); await nadaSalio(m);
});

Deno.test("ZONA HORARIA: a las 20:00 del 30/nov. en Guatemala (02:00 UTC del 1/dic.) AÚN hay plazo; el reloj del servidor en UTC no decide", async () => {
  const m = await mundo({ ahora: "2026-11-30T20:00:00" });
  assert.equal(new Date(gt("2026-11-30T20:00:00")).toISOString(), "2026-12-01T02:00:00.000Z");
  const p = await m.s.plazoAnulacion(ctx(), doc()); assert.equal(p?.hoy, "2026-11-30"); assert.equal(p?.estado, "vigente"); assert.equal((await m.s.anular(ctx(), doc(), A)).anulacion.estado, "anulada");
});

Deno.test("PARÁMETROS DE PLATAFORMA: se leen en CADA petición (un cambio rige de inmediato), con valores no válidos o una lectura que falla se usa la omisión (el plazo SIEMPRE se aplica) y «aplicar: no» deja pasar", async () => {
  // emitido el 15/sep.; hoy sábado 31/oct.: con el último día hábil (viernes 30) venció; con el último día calendario (sábado 31) no
  const m = await mundo({ emision: "2026-09-15T09:00:00", ahora: "2026-10-31T12:00:00" });
  await rechaza(m.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO"); await nadaSalio(m);
  m.params(() => ({ modoIva: "ultimo_dia_calendario" })); assert.equal((await m.s.plazoAnulacion(ctx(), doc()))?.estado, "vigente", "el cambio rige en la siguiente petición, sin reiniciar nada");
  assert.equal((await m.s.anular(ctx(), doc(), A)).anulacion.estado, "anulada");
  // lectura que falla / parámetro no válido: omisión (vencido)
  const f = await mundo({ emision: "2026-09-15T09:00:00", ahora: "2026-10-31T12:00:00", parametros: () => { throw new Error("la base no responde"); } }); await rechaza(f.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO"); await nadaSalio(f);
  const malo = await mundo({ emision: "2026-09-15T09:00:00", ahora: "2026-10-31T12:00:00", parametros: () => ({ modoIva: "otro", aplicar: "no" } as never) }); const e = await rechaza(malo.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO");
  assert.ok((e.detalle?.plazo as { advertencias: string[] }).advertencias.some((x) => x.includes("modoIva")), "se avisa del valor no válido");
  const sin = await mundo({ emision: "2026-09-15T09:00:00", ahora: "2026-10-31T12:00:00", sinParametros: true }); await rechaza(sin.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO");   // sin configuración conectada: omisión
  // apagado explícito por la plataforma: no bloquea (la SAT/el certificador decide), y la pantalla sigue viendo «vencido»
  const off = await mundo({ emision: "2026-09-15T09:00:00", ahora: "2026-10-31T12:00:00", parametros: () => ({ aplicar: false }) });
  assert.equal((await off.s.plazoAnulacion(ctx(), doc()))?.estado, "vencido"); assert.equal((await off.s.plazoAnulacion(ctx(), doc()))?.aplicar, false); assert.equal((await off.s.anular(ctx(), doc(), A)).anulacion.estado, "anulada"); assert.equal(off.c.anular, 1);
  // margen y días del CF por configuración
  const cfg = await mundo({ emision: "2026-11-20T10:00:00", ahora: "2026-11-23T09:00:00", parametros: () => ({ cfDiasDespues: 3 }) }); assert.equal((await cfg.s.anular(ctx(), cfDoc(), A)).anulacion.estado, "anulada");
});

Deno.test("DOCUMENTO NO CERTIFICADO: el plazo no se evalúa (ESTADO como siempre) y la pantalla no recibe plazo; sin permiso de ver, tampoco", async () => {
  const m = await mundo({ ahora: "2026-12-20T09:00:00" });   // aunque el plazo hubiera vencido
  for (const estado of ["ninguno", "pendiente_certificacion", "por_verificar", "anulado", "anulacion_solicitada"]) {
    await rechaza(m.s.anular(ctx(), doc({ estadoFiscal: estado }), A), "ESTADO"); assert.equal(await m.s.plazoAnulacion(ctx(), doc({ estadoFiscal: estado })), null, estado);
  }
  await nadaSalio(m);
  await rechaza(m.s.plazoAnulacion(ctx(["borradores.ver"]), doc()), "NO_AUTORIZADO");
  // certificado en la base pero sin operación certificada en Digifact TEST (p. ej. simulado): sin plazo de TEST
  const sinOp = await mundo({ ahora: "2026-11-29T09:00:00" }); assert.equal(await sinOp.s.plazoAnulacion(ctx(), doc({ id: "otro" })), null);
});

Deno.test("FECHA DE EMISIÓN ILEGIBLE (con formato válido pero inexistente): PLAZO_NO_VERIFICABLE, falla cerrado y no sale nada", async () => {
  const m = await mundo({ emision: "2026-13-45T10:00:00", ahora: "2026-11-29T09:00:00" });
  const e = await rechaza(m.s.anular(ctx(), doc(), A), "PLAZO_NO_VERIFICABLE"); assert.equal(e.status, 422); assert.match(e.message, /fecha de emisión/); await nadaSalio(m);
  assert.equal((await m.s.plazoAnulacion(ctx(), doc()))?.estado, "no_verificable");
});

Deno.test("EL PLAZO NO PASA POR ENCIMA DE LAS DEMÁS GARANTÍAS: sin permiso, sin confirmación o sin interruptor se rechaza igual que antes, y una anulación ya hecha se reutiliza aunque el plazo haya vencido", async () => {
  const m = await mundo({ ahora: "2026-11-29T09:00:00" });
  await rechaza(m.s.anular(ctx(["fiscal.ver"]), doc(), A), "NO_AUTORIZADO"); await rechaza(m.s.anular(ctx(), doc(), { ...A, confirmacion: "anular" }), "CONFIRMACION"); await rechaza(m.s.anular(ctx(), doc(), { ...A, motivo: "x" }), "ENTRADA"); await nadaSalio(m);
  const r = await m.s.anular(ctx(), doc(), A); assert.equal(r.anulacion.estado, "anulada");
  m.relojA("2026-12-31T09:00:00");   // ya vencido: repetir la petición NO es un error, es la misma anulación (idempotencia)
  const otra = await m.s.anular(ctx(), doc({ estadoFiscal: "anulado" }), A); assert.equal(otra.reutilizada, true); assert.equal(m.c.anular, 1, "una sola llamada en total");
});

Deno.test("«PENDIENTE DE AUTORIZACIÓN» (FEL_ANU001, anulación extemporánea de la SAT) NO es un rechazo: queda «desconocida», el documento BLOQUEADO y sin reintento; un rechazo normal sigue siendo rechazo", async () => {
  const pend = await mundo({ ahora: "2026-11-29T09:00:00", respuesta: () => ({ tipo: "rechazado_confirmado", codigo: "0", mensaje: "Su transacción de anulación se encuentra pendiente de autorización por parte de la Administración Tributaria. La respuesta le estará llegando a su correo electrónico." }) });
  const r = await pend.s.anular(ctx(), doc(), A); assert.equal(r.anulacion.estado, "desconocida"); assert.equal(r.anulacion.resultado?.motivoDesconocido, "pendiente_autorizacion_sat"); assert.equal(pend.almAnul.estadoDocumento.get("d1"), "anulacion_solicitada", "bloqueado, no «certificado»");
  assert.equal(pend.c.anular, 1); assert.ok("aviso" in r && /BLOQUEADO/.test(String(r.aviso)));
  const otra = await pend.s.anular(ctx(), doc({ estadoFiscal: "anulacion_solicitada" }), A); assert.equal(otra.reutilizada, true); assert.equal(pend.c.anular, 1, "sin reintento");
  for (const mensaje of ["La anulación extemporánea no fue procesada.", "FEL_ANU001 en cola"]) { const x = await mundo({ ahora: "2026-11-29T09:00:00", respuesta: () => ({ tipo: "rechazado_confirmado", codigo: "0", mensaje }) }); assert.equal((await x.s.anular(ctx(), doc(), A)).anulacion.estado, "desconocida", mensaje); }
  const rech = await mundo({ ahora: "2026-11-29T09:00:00", respuesta: () => ({ tipo: "rechazado_confirmado", codigo: "0", mensaje: "El documento no se puede anular" }) });
  const q = await rech.s.anular(ctx(), doc(), A); assert.equal(q.anulacion.estado, "rechazada"); assert.equal(rech.almAnul.estadoDocumento.get("d1"), "certificado");
});

Deno.test("CONCILIACIÓN: si Digifact muestra el documento VIGENTE el documento vuelve a certificado y se informa el plazo restante; un nuevo intento vuelve a medir el plazo", async () => {
  const m = await mundo({ ahora: "2026-11-29T09:00:00", respuesta: () => { throw Object.assign(new Error("x"), { name: "TiempoAgotado" }); } });
  const r = await m.s.anular(ctx(), doc(), A).catch((e) => e); assert.ok(!(r instanceof Error), String(r)); assert.equal(r.anulacion.estado, "desconocida");
  m.relojA("2026-11-29T09:10:00");
  const c = await m.s.conciliarAnulacion(ctx(), r.anulacion.id); assert.equal(c.resultado, "certificado");
  assert.equal(c.plazoAnulacion?.estado, "vigente"); assert.equal(c.plazoAnulacion?.venceDia, "2026-11-30"); assert.equal(m.almAnul.estadoDocumento.get("d1"), "certificado");
  // el plazo vence mientras tanto: el nuevo intento se rechaza y no envía nada más
  m.relojA("2026-12-02T09:00:00"); const antes = m.c.anular; await rechaza(m.s.anular(ctx(), doc(), A), "ANULACION_FUERA_DE_PLAZO"); assert.equal(m.c.anular, antes, "ninguna llamada nueva");
  assert.equal((await m.s.plazoAnulacion(ctx(), doc()))?.estado, "vencido");
});
