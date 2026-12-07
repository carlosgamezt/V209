// Paso manual «anular-test» (src/anulacion_prueba.ts) contra un Digifact SIMULADO: confirmación y entradas antes de la red, receptor y fecha tomados de la consulta, consulta previa, una sola llamada, y salida SIN NIT, nombres, motivo ni credenciales.
import assert from "node:assert/strict";
import { DigifactGt } from "../src/digifact_gt.ts";
import type { PeticionHttp, RespuestaHttp } from "../src/digifact.ts";
import { anularEnTest, fechaParaAnular, redactar, validarEntradaAnulacion } from "../src/anulacion_prueba.ts";

const CLAVE = "CLAVE-INVENTADA-PARA-PRUEBAS-9", AUT = "BDE0DEC2-5ABE-468E-A6F1-0AB3637F2764", NIT_RECEPTOR = "44653948", NOMBRE = "EMPRESA RECEPTORA INVENTADA, S.A.", MOTIVO = "Error en los datos del receptor";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const TOKEN = `${b64({ alg: "HS256" })}.${b64({ sub: "x", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma-secreta-del-token-xxxx`;
const ok = (o: unknown, estado = 200): RespuestaHttp => ({ estado, cuerpo: typeof o === "string" ? o : JSON.stringify(o) });
function mundo(o: { cancel?: () => RespuestaHttp; estatus?: string | null; fecha?: string; receptor?: string; noEncontrado?: boolean; consultaCaida?: boolean; reporteAnulado?: boolean } = {}) {
  const llamadas: PeticionHttp[] = []; let anulado = o.estatus === "ANULADO";
  const c = new DigifactGt({ ambiente: "test", nit: "5888492", usuario: "USUARIO_TEST", obtenerClave: () => CLAVE, permitirAnulacion: true, transporte: async (p) => {
    llamadas.push(p); if (p.ruta === "/login/get_token") return ok({ token: TOKEN });
    if (p.ruta === "/CancelFelGT") { const r = (o.cancel ?? (() => ok({ Codigo: "1", Mensaje: `Anulación Exitosa ${NIT_RECEPTOR}12`, Autorizacion: AUT })))(); if (r.estado === 200 && JSON.parse(r.cuerpo).Codigo === "1") anulado = true; return r; }
    const q = new URL("https://x" + p.ruta).searchParams, d1 = q.get("DATA1");
    if (d1 === "SHARED_GETDTEINFO") { if (o.consultaCaida) return ok({}, 500); if (o.noEncontrado) return ok({ RESPONSE: [] }); const f: Record<string, unknown> = { GUID: AUT, SERIE: "A", NUMERO: "5", TIPO_DTE: "FACT", NIT_COMPRADOR: o.receptor ?? NIT_RECEPTOR, NOMBRE_COMPRADOR: NOMBRE, TOTAL: "100", FECHA_DE_EMISION: o.fecha ?? "2026-11-16T10:00:00" }; if (o.estatus !== null) f.ESTATUS = anulado ? "ANULADO" : ""; return ok({ RESPONSE: [f] }); }
    if (d1 === "SHARED_GETREPORTDAILYACUSES") return ok({ REQUEST_DATA: [{ Respuesta: "1" }], RESPONSE: [{ GUID: AUT, SERIE: "A", NUMERO: "5", TIPO_DTE: "FACT", NE: "2", ACUSE_RECEPCION_ESTADO: "ACEPTADO_SAT", FECHA_DE_CERTIFICACION: "x", REFERENCIA_INTERNA: "R", ESTATUS: o.reporteAnulado || anulado ? "ANULADO" : "" }] });
    return ok({}, 404);
  } });
  return { c, llamadas, cancel: () => llamadas.filter((l) => l.ruta === "/CancelFelGT").length };
}
const E = { confirmar: "ANULAR-TEST", autorizacion: AUT, motivo: MOTIVO };
const sinSecretos = (x: unknown) => { const t = JSON.stringify(x); for (const s of [CLAVE, "firma-secreta", NIT_RECEPTOR, NOMBRE, MOTIVO, "5888492"]) assert.ok(!t.includes(s), `la salida no contiene «${s.slice(0, 8)}…»`); };

Deno.test("anular-test: sin la confirmación ANULAR-TEST, sin UUID o con motivo fuera de rango no se llama a nadie", async () => {
  const m = mundo();
  for (const [e, codigo] of [[{ ...E, confirmar: "ANULAR" }, 3], [{ ...E, confirmar: undefined }, 3], [{ ...E, confirmar: "anular-test" }, 3], [{ ...E, autorizacion: "no-es-uuid" }, 2], [{ ...E, autorizacion: "" }, 2], [{ ...E, motivo: "ab" }, 2], [{ ...E, motivo: "x".repeat(201) }, 2], [{ ...E, motivo: "   " }, 2]] as const) {
    const r = await anularEnTest(m.c, e); assert.equal(r.codigoSalida, codigo, JSON.stringify(e)); assert.equal(r.salida.noSeEnvioNada, true); assert.ok(validarEntradaAnulacion(e));
  }
  assert.equal(m.llamadas.length, 0, "ni siquiera inicia sesión"); assert.equal(validarEntradaAnulacion(E), null);
});

Deno.test("anular-test: éxito — UNA llamada con receptor y fecha tomados de la consulta de Digifact; la salida solo lleva el resultado (sin NIT, nombres, motivo ni credenciales)", async () => {
  const m = mundo(); const r = await anularEnTest(m.c, E); assert.equal(r.codigoSalida, 0); assert.equal(r.salida.resultado, "anulado"); assert.deepEqual(r.salida.consultaPosterior, { anulado: true }); assert.equal(m.cancel(), 1);
  const cuerpo = JSON.parse(m.llamadas.find((l) => l.ruta === "/CancelFelGT")!.cuerpo!); assert.equal(cuerpo.IdReceptor, NIT_RECEPTOR); assert.equal(cuerpo.FechaEmisionDocumentoAnular, "2026-11-16T10:00:00"); assert.equal(cuerpo.MotivoAnulacion, MOTIVO);
  sinSecretos(r.salida); assert.match(String(r.salida.mensaje), /\*\*\*/, "las secuencias largas de dígitos del mensaje se ocultan");
});

Deno.test("anular-test: consulta previa — ya anulado (por consulta o por reporte) no se envía; sin certeza tampoco; documento o formato dudosos no se envían", async () => {
  for (const o of [{ estatus: "ANULADO" }, { estatus: null, reporteAnulado: true }]) { const m = mundo(o); const r = await anularEnTest(m.c, E); assert.equal(r.codigoSalida, 0); assert.equal(r.salida.resultado, "ya_anulado"); assert.equal(m.cancel(), 0); sinSecretos(r.salida); }
  for (const [nombre, o] of [["consulta caída", { consultaCaida: true }], ["no encontrado", { noEncontrado: true }], ["fecha irreconocible", { fecha: "16/11/2026" }], ["receptor raro", { receptor: "12-34 X" }]] as const) {
    const m = mundo(o); const r = await anularEnTest(m.c, E); assert.equal(r.codigoSalida, 1, nombre); assert.equal(r.salida.noSeEnvioNada, true, nombre); assert.equal(m.cancel(), 0, nombre); sinSecretos(r.salida);
  }
});

Deno.test("anular-test: rechazo y resultado incierto — una sola llamada, sin reintento, con consulta posterior de solo lectura y salida sin datos sensibles", async () => {
  const rech = mundo({ cancel: () => ok({ Codigo: "0", Mensaje: `No se puede anular a ${NIT_RECEPTOR}` }) }); const a = await anularEnTest(rech.c, E); assert.equal(a.salida.resultado, "rechazado"); assert.equal(a.codigoSalida, 1); assert.equal(rech.cancel(), 1); sinSecretos(a.salida);
  for (const cancel of [() => { throw Object.assign(new Error("x"), { name: "TiempoAgotado" }); }, () => ok({}, 503), () => ok({}, 429), () => ok("basura")]) {
    const m = mundo({ cancel }); const r = await anularEnTest(m.c, E); assert.equal(r.salida.resultado, "desconocido"); assert.equal(r.salida.noSeReenvio, true); assert.equal(r.codigoSalida, 1); assert.equal(m.cancel(), 1, "UNA sola llamada"); assert.ok(r.salida.consultaPosterior); sinSecretos(r.salida);
  }
  const noAut = mundo({ cancel: () => ok({}, 401) }); const n = await anularEnTest(noAut.c, E); assert.equal(n.salida.resultado, "no_se_proceso"); assert.equal(n.codigoSalida, 1); sinSecretos(n.salida);
});

Deno.test("anular-test: utilidades — fecha en formato de la anulación y redacción de dígitos largos", () => {
  assert.equal(fechaParaAnular("2026-11-16T10:00:00-06:00"), "2026-11-16T10:00:00"); assert.equal(fechaParaAnular("2026-11-16 10:00:00"), "2026-11-16T10:00:00"); assert.equal(fechaParaAnular("11/16/2026 10:00:00 AM"), null); assert.equal(fechaParaAnular(""), null);
  assert.equal(redactar("NIT 12345678 y 99 ok"), "NIT *** y 99 ok"); assert.equal(redactar("x".repeat(200)).length, 80); assert.equal(redactar(null), "");
});

Deno.test("anular-test: PLAZO (solo si el llamador da «ahora»; el script real lo da) — fuera de plazo NO se llama a /CancelFelGT y la salida lleva el código estable; dentro se anula; los parámetros mandan; sin «ahora» no se verifica", async () => {
  const gt = (s: string) => new Date(`${s}-06:00`);   // el DTE del simulado se emitió el 16/11/2026 con NIT: el límite del IVA es el miércoles 30/12/2026 (el 31 es asueto de medio día: no cuenta como hábil)
  const fuera = mundo(); const r = await anularEnTest(fuera.c, { ...E, ahora: gt("2027-01-05T10:00:00") });
  assert.equal(r.codigoSalida, 1); assert.equal(r.salida.noSeEnvioNada, true); assert.equal(r.salida.codigo, "anulacion_fuera_de_plazo"); assert.equal(r.salida.venceDia, "2026-12-30"); assert.match(String(r.salida.motivo), /Fuera de plazo para anular/); assert.equal(fuera.cancel(), 0, "ni una llamada a /CancelFelGT"); sinSecretos(r.salida);
  const dentro = mundo(); const ok2 = await anularEnTest(dentro.c, { ...E, ahora: gt("2026-12-30T10:00:00") }); assert.equal(ok2.codigoSalida, 0); assert.equal(ok2.salida.resultado, "anulado"); assert.equal(dentro.cancel(), 1);
  const ultimo = mundo(); assert.equal((await anularEnTest(ultimo.c, { ...E, ahora: gt("2026-12-30T23:59:31") })).codigoSalida, 1, "con el margen de omisión (30 s) ya no se envía"); assert.equal(ultimo.cancel(), 0);
  const conParam = mundo(); assert.equal((await anularEnTest(conParam.c, { ...E, ahora: gt("2027-01-05T10:00:00"), parametrosPlazo: { aplicar: false } })).codigoSalida, 0, "«aplicar: false» deja pasar"); assert.equal(conParam.cancel(), 1);
  const cal = mundo({ fecha: "2026-09-15T10:00:00" }); assert.equal((await anularEnTest(cal.c, { ...E, ahora: gt("2026-10-31T12:00:00") })).codigoSalida, 1, "emitido el 15/09: el sábado 31/10 ya pasó el último día hábil"); assert.equal(cal.cancel(), 0);
  const cal2 = mundo({ fecha: "2026-09-15T10:00:00" }); assert.equal((await anularEnTest(cal2.c, { ...E, ahora: gt("2026-10-31T12:00:00"), parametrosPlazo: { modoIva: "ultimo_dia_calendario" } })).codigoSalida, 0, "con el modo «último día calendario» aún hay plazo"); assert.equal(cal2.cancel(), 1);
  const cf = mundo({ receptor: "CF", fecha: "2026-11-16T10:00:00" }); assert.equal((await anularEnTest(cf.c, { ...E, ahora: gt("2026-11-18T09:00:00") })).codigoSalida, 1, "Consumidor Final: solo el día y el siguiente"); assert.equal(cf.cancel(), 0);
  const sin = mundo(); assert.equal((await anularEnTest(sin.c, E)).codigoSalida, 0, "sin «ahora» el comportamiento de siempre"); assert.equal(sin.cancel(), 1);
  const raro = mundo({ fecha: "2026-13-45T10:00:00" }); const q = await anularEnTest(raro.c, { ...E, ahora: gt("2026-12-01T10:00:00") }); assert.equal(q.salida.codigo, "plazo_no_verificable"); assert.equal(raro.cancel(), 0);
});
