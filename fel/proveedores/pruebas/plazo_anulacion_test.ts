// PLAZO DE ANULACIÓN (proveedores/src/plazo_anulacion.ts): la regla pura, sin red ni base. Cada prueba nombra qué parte de la norma o qué supuesto inferido protege.
// Fuente de lo CONFIRMADO: SAT «Reglas y Validaciones» v2.2 (2.12.6 y 2.13); ver docs/anulacion-normativa-sat.md. Lo INFERIDO (día exacto de vencimiento del IVA, tipos CF no listados, margen) es parámetro.
// Uso: deno test pruebas/plazo_anulacion_test.ts
import assert from "node:assert/strict";
import { evaluarPlazoAnulacion, fechaGuatemalaDe, limiteIva, normalizarParametrosPlazo, PARAMETROS_PLAZO_ANULACION_POR_OMISION as OMISION, TIPOS_REGLA_CF_SAT, ultimoDiaDelMes, type ParametrosPlazoAnulacion } from "../src/plazo_anulacion.ts";

/** Instante de Guatemala (UTC−06:00) → Date. */
const gt = (s: string) => new Date(`${s}-06:00`);
const SIN_MARGEN: Partial<ParametrosPlazoAnulacion> = { margenSegundos: 0 };
const iva = (emision: string, ahora: string, parametros: Partial<ParametrosPlazoAnulacion> = SIN_MARGEN, extra: Record<string, unknown> = {}) => evaluarPlazoAnulacion({ fechaEmision: emision, receptorId: "44653948", tipoDte: "FACT", ahora: gt(ahora), parametros, ...extra });
const cf = (emision: string, ahora: string, parametros: Partial<ParametrosPlazoAnulacion> = SIN_MARGEN, tipo = "FACT") => evaluarPlazoAnulacion({ fechaEmision: emision, receptorId: "CF", tipoDte: tipo, ahora: gt(ahora), parametros });

Deno.test("valores de omisión CONSERVADORES: el plazo se aplica, último día hábil, 30 s de margen, CF = emisión + 1 día, asuetos de Guatemala por ley y ningún otro feriado inventado", () => {
  assert.deepEqual({ ...OMISION }, { aplicar: true, modoIva: "ultimo_dia_habil", margenDias: 0, margenSegundos: 30, cfDiasDespues: 1, feriados: [], calendarioGt: true });
  assert.ok(Object.isFrozen(OMISION), "los valores de omisión no se pueden alterar desde fuera");
  assert.deepEqual([...TIPOS_REGLA_CF_SAT], ["FACT", "FCAM", "FPEQ", "FCAP", "FEPE", "FESP", "FARP", "FCRP", "FPEC", "FCPC", "FACP"], "los 11 tipos que lista la SAT (2.12.6)");
});

Deno.test("parámetros: lo ausente toma la omisión sin aviso; lo presente pero NO válido toma la omisión CON aviso; nunca se apaga el plazo por un valor ilegible", () => {
  assert.deepEqual(normalizarParametrosPlazo(undefined), { parametros: { ...OMISION }, advertencias: [] });
  assert.deepEqual(normalizarParametrosPlazo(null).advertencias, []); assert.deepEqual(normalizarParametrosPlazo("texto").advertencias, []); assert.deepEqual(normalizarParametrosPlazo([1]).parametros, { ...OMISION });
  const ok = normalizarParametrosPlazo({ aplicar: false, modoIva: "ultimo_dia_calendario", margenDias: 3, margenSegundos: 90, cfDiasDespues: 2, feriados: ["2026-12-25", "2026-06-30", "2026-06-30"] });
  assert.deepEqual(ok.parametros, { aplicar: false, modoIva: "ultimo_dia_calendario", margenDias: 3, margenSegundos: 90, cfDiasDespues: 2, feriados: ["2026-06-30", "2026-12-25"], calendarioGt: true }, "feriados sin repetir y ordenados"); assert.deepEqual(ok.advertencias, []);
  for (const [campo, malo] of [["aplicar", "no"], ["aplicar", 0], ["modoIva", "otro"], ["modoIva", 1], ["margenDias", -1], ["margenDias", 29], ["margenDias", 1.5], ["margenDias", "2"], ["margenSegundos", 3601], ["margenSegundos", NaN], ["cfDiasDespues", 31], ["cfDiasDespues", -1], ["feriados", "2026-12-25"], ["feriados", ["2026-02-30"]], ["feriados", ["2026-12-25", 5]], ["calendarioGt", "si"], ["calendarioGt", 1]] as const) {
    const r = normalizarParametrosPlazo({ [campo]: malo }); assert.equal(r.advertencias.length, 1, `${campo}=${String(malo)} avisa`); assert.deepEqual(r.parametros, { ...OMISION }, `${campo}=${String(malo)} vuelve a la omisión`); assert.equal(r.parametros.aplicar, true);
  }
  assert.equal(normalizarParametrosPlazo({ feriados: Array.from({ length: 401 }, (_, i) => `2026-01-${String((i % 28) + 1).padStart(2, "0")}`) }).advertencias.length, 1, "lista de feriados desmesurada");
});

Deno.test("fechaGuatemalaDe: día simple, hora local sin desfase (como se certificó), con desfase se CONVIERTE a Guatemala, y lo que no es fecha real es null", () => {
  assert.equal(fechaGuatemalaDe("2026-10-30"), "2026-10-30"); assert.equal(fechaGuatemalaDe("2026-10-30T10:25:09"), "2026-10-30"); assert.equal(fechaGuatemalaDe("2026-10-30T10:25:09-06:00"), "2026-10-30");
  assert.equal(fechaGuatemalaDe("2026-11-01T05:30:00Z"), "2026-10-31", "05:30 UTC del 1 de nov. = 23:30 del 31 de oct. en Guatemala");
  assert.equal(fechaGuatemalaDe("2026-10-31T23:30:00-06:00"), "2026-10-31"); assert.equal(fechaGuatemalaDe("2026-11-01T01:30:00+02:00"), "2026-10-31", "otro desfase se convierte");
  assert.equal(fechaGuatemalaDe("2026-10-30T10:25:09.123"), "2026-10-30");
  for (const malo of ["2026-02-30", "2026-13-01", "2026-10-30T25:00:00", "2026-10-30T10:61:00", "30/10/2026", "", " ", null, undefined, 5, {}, "2026-10-30 10:00:00", "2026-10-30T10:00:00-0600"]) assert.equal(fechaGuatemalaDe(malo as unknown), null, `«${String(malo)}»`);
});

Deno.test("último día del mes y límite del IVA: mes de 28/29/30/31 días, cambio de año, fin de semana, feriados y margen en días", () => {
  assert.equal(ultimoDiaDelMes("2026-02-10"), "2026-02-28"); assert.equal(ultimoDiaDelMes("2028-02-10"), "2028-02-29", "año bisiesto"); assert.equal(ultimoDiaDelMes("2026-04-01"), "2026-04-30"); assert.equal(ultimoDiaDelMes("2026-12-31"), "2026-12-31");
  const p = (x: Partial<ParametrosPlazoAnulacion> = {}) => normalizarParametrosPlazo({ calendarioGt: false, ...x }).parametros;   // mecánica pura: sin el calendario de Guatemala (tiene su propia prueba)
  // octubre 2026: el 31 es sábado → hábil = viernes 30; calendario = 31
  assert.equal(limiteIva("2026-09-15", p()), "2026-10-30"); assert.equal(limiteIva("2026-09-15", p({ modoIva: "ultimo_dia_calendario" })), "2026-10-31"); assert.equal(limiteIva("2026-09-15", p({ modoIva: "fin_mes_emision" })), "2026-09-30");
  assert.equal(limiteIva("2026-10-30", p()), "2026-11-30", "el 30 de nov. es lunes"); assert.equal(limiteIva("2026-12-10", p()), "2027-01-29", "cambio de año: el 31 de ene. de 2027 es domingo → viernes 29");
  assert.equal(limiteIva("2026-12-10", p({ modoIva: "ultimo_dia_calendario" })), "2027-01-31"); assert.equal(limiteIva("2028-01-15", p()), "2028-02-29", "bisiesto: el 29 de feb. de 2028 es martes");
  assert.equal(limiteIva("2027-01-15", p()), "2027-02-26", "28 de feb. de 2027 es domingo → viernes 26");
  assert.equal(limiteIva("2026-05-20", p()), "2026-06-30"); assert.equal(limiteIva("2026-05-20", p({ feriados: ["2026-06-30"] })), "2026-06-29", "un feriado configurado retrocede al día hábil anterior");
  assert.equal(limiteIva("2026-05-20", p({ feriados: ["2026-06-30", "2026-06-29"] })), "2026-06-26", "dos feriados seguidos y luego el fin de semana: salta al viernes");
  assert.equal(limiteIva("2026-05-20", p({ modoIva: "ultimo_dia_calendario", feriados: ["2026-06-30"] })), "2026-06-30", "los feriados solo cuentan en el modo hábil");
  assert.equal(limiteIva("2026-10-30", p({ margenDias: 2 })), "2026-11-28", "el margen en días se RESTA del límite");
});

Deno.test("DENTRO del plazo (no CF): se informa hasta cuándo y cuántos días quedan; la regla es la del IVA", () => {
  const r = iva("2026-10-30T10:25:09", "2026-11-29T09:00:00"); // domingo 29 de nov.; el límite es el lunes 30
  assert.equal(r.estado, "vigente"); assert.equal(r.regla, "iva"); assert.equal(r.codigo, undefined); assert.equal(r.inferido, true);
  assert.equal(r.venceDia, "2026-11-30"); assert.equal(r.diasRestantes, 1); assert.equal(r.periodo, "2026-10"); assert.equal(r.fechaEmision, "2026-10-30"); assert.equal(r.hoy, "2026-11-29");
  assert.match(r.mensaje, /hasta el 30\/11\/2026/); assert.match(r.mensaje, /queda 1 día/); assert.match(r.mensaje, /octubre de 2026/);
  assert.equal(r.sugerencia, undefined); assert.ok(r.advertencias.some((a) => /no consta en la fuente oficial/.test(a)), "avisa que el día exacto del IVA es un supuesto");
  assert.equal(iva("2026-10-30", "2026-11-30T12:00:00").mensaje.includes("vence hoy"), true); assert.equal(iva("2026-10-30", "2026-11-30T12:00:00").diasRestantes, 0);
  assert.equal(iva("2026-11-02", "2026-11-02T08:00:00").estado, "vigente", "el mismo día de la emisión"); assert.equal(r.fuente.includes("v2.2"), true);
});

Deno.test("EL ÚLTIMO INSTANTE (no CF, sin margen): el último milisegundo del día de vencimiento todavía vale; el primero del día siguiente ya no", () => {
  const venceFin = new Date("2026-12-01T05:59:59.999Z"), venceYa = new Date("2026-12-01T06:00:00.000Z");   // 23:59:59.999 del lunes 30 de nov. y 00:00:00.000 del martes 1 de dic. en Guatemala
  const e = { fechaEmision: "2026-10-30", receptorId: "44653948", tipoDte: "FACT", parametros: SIN_MARGEN };
  const dentro = evaluarPlazoAnulacion({ ...e, ahora: venceFin }), fuera = evaluarPlazoAnulacion({ ...e, ahora: venceYa });
  assert.equal(dentro.estado, "vigente"); assert.equal(dentro.diasRestantes, 0); assert.equal(dentro.segundosRestantes, 0, "queda menos de un segundo");
  assert.equal(fuera.estado, "vencido"); assert.equal(fuera.codigo, "ANULACION_FUERA_DE_PLAZO"); assert.equal(fuera.diasRestantes, -1); assert.equal(fuera.segundosRestantes, 0 - 0, "justo en el instante límite"); assert.equal(fuera.noEnviarDesde, "2026-12-01T06:00:00.000Z");
  assert.equal(evaluarPlazoAnulacion({ ...e, ahora: new Date(venceYa.getTime() + 1) }).segundosRestantes, -1);
  // con el margen de omisión (30 s) el último instante se adelanta 30 s
  const d = { ...e, parametros: undefined };
  assert.equal(evaluarPlazoAnulacion({ ...d, ahora: new Date("2026-12-01T05:59:29.999Z") }).estado, "vigente"); assert.equal(evaluarPlazoAnulacion({ ...d, ahora: new Date("2026-12-01T05:59:30.000Z") }).estado, "vencido");
  assert.equal(evaluarPlazoAnulacion({ ...d, ahora: new Date("2026-12-01T05:59:29.999Z") }).noEnviarDesde, "2026-12-01T05:59:30.000Z");
});

Deno.test("VENCIDO (no CF): código estable, mensaje claro con la fecha límite y el período, y la sugerencia de nota de crédito (la factura puede ser origen de una nota)", () => {
  const r = iva("2026-10-30", "2026-12-01T00:00:00");
  assert.equal(r.estado, "vencido"); assert.equal(r.codigo, "ANULACION_FUERA_DE_PLAZO"); assert.equal(r.regla, "iva"); assert.equal(r.diasRestantes, -1); assert.equal(r.aplicar, true);
  assert.match(r.mensaje, /Fuera de plazo para anular/); assert.match(r.mensaje, /venció el 30\/11\/2026/); assert.match(r.mensaje, /octubre de 2026/); assert.match(r.mensaje, /No se envió nada/);
  assert.equal(r.sugerencia?.notaCredito, true); assert.match(r.sugerencia!.texto, /nota de crédito/); assert.match(r.sugerencia!.texto, /artículo 29|art\. 29/); assert.match(r.sugerencia!.texto, /dos meses/); assert.match(r.sugerencia!.texto, /extemporánea/);
  // semanas después
  assert.equal(iva("2026-10-30", "2027-03-15T12:00:00").estado, "vencido");
});

Deno.test("NOTA DE CRÉDITO solo se sugiere cuando CORRESPONDE: un documento que no puede ser origen de una nota (NCRE, NDEB, FPEQ…) recibe la explicación, no la sugerencia", () => {
  for (const [tipo, nota] of [["FACT", true], ["FCAM", true], ["NCRE", false], ["NDEB", false], ["FPEQ", false], ["FCAP", false], ["RECI", false]] as const) {
    const r = evaluarPlazoAnulacion({ fechaEmision: "2026-08-10", receptorId: "44653948", tipoDte: tipo, ahora: gt("2026-12-15T10:00:00"), parametros: SIN_MARGEN });
    assert.equal(r.estado, "vencido", tipo); assert.equal(r.sugerencia?.notaCredito, nota, `${tipo}: nota de crédito ${nota ? "sí" : "no"}`); assert.match(r.sugerencia!.texto, /extemporánea/);
    if (!nota) assert.match(r.sugerencia!.texto, /FACT o FCAM/, tipo);
  }
});

Deno.test("CONSUMIDOR FINAL: solo el día de la emisión y el día siguiente (CONFIRMADO); mensaje y código propios; el límite cae al final del día siguiente", () => {
  const e = "2026-11-27T10:00:00";   // viernes
  const a = cf(e, "2026-11-27T10:00:00"), b = cf(e, "2026-11-28T23:59:59"), c = cf(e, "2026-11-29T00:00:00");
  assert.equal(a.estado, "vigente"); assert.equal(a.regla, "cf"); assert.equal(a.venceDia, "2026-11-28"); assert.equal(a.diasRestantes, 1); assert.equal(a.inferido, false, "para un tipo que la SAT lista, la regla es CONFIRMADA"); assert.deepEqual(a.advertencias, []);
  assert.equal(b.estado, "vigente"); assert.equal(b.diasRestantes, 0); assert.equal(c.estado, "vencido"); assert.equal(c.codigo, "ANULACION_FUERA_DE_PLAZO"); assert.match(c.mensaje, /Consumidor Final solo se puede anular el día de su emisión y el día siguiente/);
  assert.match(a.mensaje, /Consumidor Final solo se anula el día de su emisión y el día siguiente/);
  // el IVA no entra: un CF de hace tres días ya está fuera aunque sobren semanas del período del IVA
  assert.equal(cf("2026-11-20T10:00:00", "2026-11-23T09:00:00").estado, "vencido"); assert.equal(iva("2026-11-20T10:00:00", "2026-11-23T09:00:00").estado, "vigente", "el mismo documento con NIT sí está dentro del IVA");
  for (const r of ["CF", "cf", " Cf ", "cF"]) assert.equal(evaluarPlazoAnulacion({ fechaEmision: e, receptorId: r, tipoDte: "FACT", ahora: gt("2026-11-29T00:00:00"), parametros: SIN_MARGEN }).regla, "cf", `«${r}» es Consumidor Final`);
  // el margen en DÍAS no se aplica a la regla CF (el margen en segundos sí)
  assert.equal(cf(e, "2026-11-28T12:00:00", { margenSegundos: 0, margenDias: 5 }).estado, "vigente");
  assert.equal(cf(e, "2026-11-28T23:59:29", { margenSegundos: 60 }).estado, "vencido", "60 s de margen: desde 23:59:00 ya no");
});

Deno.test("CF con un tipo de DTE que la SAT NO lista: se aplica la regla CF (la más estricta) y se avisa del supuesto; los 11 tipos listados no llevan aviso", () => {
  for (const t of TIPOS_REGLA_CF_SAT) { const r = cf("2026-11-27", "2026-11-28T12:00:00", SIN_MARGEN, t); assert.equal(r.inferido, false, t); assert.deepEqual(r.advertencias, [], t); assert.equal(r.regla, "cf", t); }
  for (const t of ["NCRE", "FAAE", "RECI", "FACA"]) { const r = cf("2026-11-27", "2026-11-28T12:00:00", SIN_MARGEN, t); assert.equal(r.regla, "cf", t); assert.equal(r.inferido, true, t); assert.ok(r.advertencias.some((a) => a.includes(`«${t}»`)), t); }
  assert.equal(cf("2026-11-27", "2026-11-28T12:00:00", SIN_MARGEN, "fact").inferido, false, "minúsculas");
  assert.equal(evaluarPlazoAnulacion({ fechaEmision: "2026-11-27", receptorId: "CF", ahora: gt("2026-11-28T12:00:00"), parametros: SIN_MARGEN }).inferido, false, "sin tipo = FACT (documentos de antes del selector)");
});

Deno.test("EMISIÓN, no certificación: un documento emitido el 30 de oct. y certificado el 2 de nov. es del PERÍODO DE OCTUBRE; la fecha de certificación solo se informa", () => {
  const e = { fechaEmision: "2026-10-30T10:00:00", fechaCertificacion: "2026-11-02T09:00:00", receptorId: "44653948", tipoDte: "FACT", parametros: SIN_MARGEN };
  const dentro = evaluarPlazoAnulacion({ ...e, ahora: gt("2026-11-30T20:00:00") }), fuera = evaluarPlazoAnulacion({ ...e, ahora: gt("2026-12-15T10:00:00") });
  assert.equal(dentro.periodo, "2026-10"); assert.equal(dentro.venceDia, "2026-11-30"); assert.equal(dentro.estado, "vigente"); assert.equal(dentro.fechaCertificacion, "2026-11-02"); assert.equal(dentro.fechaEmision, "2026-10-30");
  assert.equal(fuera.estado, "vencido", "con la fecha de certificación el período sería noviembre (límite 31 de dic.): por eso se prueba el 15 de dic.");
  // CF: el límite cuenta desde la emisión aunque se certificara después; el documento puede nacer ya fuera de plazo
  const c = evaluarPlazoAnulacion({ fechaEmision: "2026-10-30T23:00:00", fechaCertificacion: "2026-11-02T09:00:00", receptorId: "CF", tipoDte: "FACT", ahora: gt("2026-11-02T09:05:00"), parametros: SIN_MARGEN });
  assert.equal(c.estado, "vencido"); assert.equal(c.venceDia, "2026-10-31");
  // la fecha de certificación ilegible no cambia nada y se muestra como null
  assert.equal(evaluarPlazoAnulacion({ ...e, fechaCertificacion: "basura", ahora: gt("2026-11-30T20:00:00") }).fechaCertificacion, null);
});

Deno.test("ZONA HORARIA de Guatemala (UTC−6, sin horario de verano): «hoy» y el período se miden en hora de Guatemala, nunca en UTC", () => {
  // 20:00 del 29 de nov. en Guatemala ya es el 30 en UTC: hoy sigue siendo el 29
  const r = iva("2026-10-30", "2026-11-29T20:00:00"); assert.equal(r.hoy, "2026-11-29"); assert.equal(r.diasRestantes, 1);
  assert.equal(evaluarPlazoAnulacion({ fechaEmision: "2026-10-30", receptorId: "44653948", tipoDte: "FACT", ahora: new Date("2026-12-01T03:00:00Z"), parametros: SIN_MARGEN }).hoy, "2026-11-30", "03:00 UTC del 1 de dic. = 21:00 del 30 de nov. en Guatemala");
  assert.equal(evaluarPlazoAnulacion({ fechaEmision: "2026-10-30", receptorId: "44653948", tipoDte: "FACT", ahora: new Date("2026-12-01T03:00:00Z"), parametros: SIN_MARGEN }).estado, "vigente", "en UTC ya sería diciembre y estaría vencido");
  // un CF emitido a las 22:00 del viernes (04:00 UTC del sábado) sigue siendo del viernes
  const c = evaluarPlazoAnulacion({ fechaEmision: "2026-11-28T04:00:00Z", receptorId: "CF", tipoDte: "FACT", ahora: gt("2026-11-28T10:00:00"), parametros: SIN_MARGEN });
  assert.equal(c.fechaEmision, "2026-11-27"); assert.equal(c.venceDia, "2026-11-28"); assert.equal(c.estado, "vigente");
  // todo el año: sin horario de verano (enero y julio dan el mismo desfase)
  for (const ahora of ["2026-01-15T12:00:00Z", "2026-07-15T12:00:00Z"]) assert.equal(evaluarPlazoAnulacion({ fechaEmision: "2026-01-01", receptorId: "CF", ahora: new Date(ahora), parametros: SIN_MARGEN }).hoy, ahora.slice(0, 10));
  // medianoche exacta: 23:59:59 del 29 y 00:00:00 del 30 en Guatemala
  assert.equal(evaluarPlazoAnulacion({ fechaEmision: "2026-10-30", receptorId: "44653948", tipoDte: "FACT", ahora: new Date("2026-11-30T05:59:59.000Z"), parametros: SIN_MARGEN }).hoy, "2026-11-29");
  assert.equal(evaluarPlazoAnulacion({ fechaEmision: "2026-10-30", receptorId: "44653948", tipoDte: "FACT", ahora: new Date("2026-11-30T06:00:00.000Z"), parametros: SIN_MARGEN }).hoy, "2026-11-30");
});

Deno.test("PARÁMETRO CAMBIADO: el plazo sigue a la configuración (modo, margen en días, días del CF, feriados, apagado) y cada cambio es inmediato", () => {
  const ahora = "2026-10-31T12:00:00";   // sábado
  const porOmision = iva("2026-09-15T09:00:00", ahora, undefined);
  assert.equal(porOmision.venceDia, "2026-10-30"); assert.equal(porOmision.estado, "vencido", "por omisión el último día hábil es el viernes 30");
  assert.equal(iva("2026-09-15T09:00:00", ahora, { modoIva: "ultimo_dia_calendario" }).estado, "vigente", "con el último día calendario (sábado 31) aún hay plazo");
  assert.equal(iva("2026-09-15T09:00:00", "2026-10-02T12:00:00", { modoIva: "fin_mes_emision" }).estado, "vencido", "el modo más estricto: solo el mes de la emisión");
  assert.equal(iva("2026-10-30T09:00:00", "2026-11-28T12:00:00", { margenDias: 3 }).estado, "vencido", "margen de 3 días: el límite pasa del 30 al 27 de nov.");
  assert.equal(cf("2026-11-20T10:00:00", "2026-11-23T09:00:00", { margenSegundos: 0, cfDiasDespues: 3 }).estado, "vigente", "CF con 3 días posteriores");
  assert.equal(cf("2026-11-20T10:00:00", "2026-11-21T09:00:00", { margenSegundos: 0, cfDiasDespues: 0 }).estado, "vencido", "CF solo el día de la emisión");
  // «aplicar: false»: el cálculo sigue (la pantalla lo muestra) pero la bandera dice que el servidor NO bloquea
  const off = iva("2026-09-15T09:00:00", ahora, { margenSegundos: 0, aplicar: false }); assert.equal(off.estado, "vencido"); assert.equal(off.aplicar, false);
  // un valor ilegible NO apaga el plazo: vuelve a la omisión y avisa
  const malo = iva("2026-09-15T09:00:00", ahora, { modoIva: "nada" as never }); assert.equal(malo.estado, "vencido"); assert.equal(malo.aplicar, true); assert.ok(malo.advertencias.some((a) => a.includes("modoIva")));
});

Deno.test("NO VERIFICABLE: fecha de emisión ilegible o futura, receptor ausente → falla CERRADO con código estable y sin adivinar", () => {
  const base = { receptorId: "44653948", tipoDte: "FACT", ahora: gt("2026-11-29T10:00:00"), parametros: SIN_MARGEN };
  for (const f of [undefined, null, "", "basura", "2026-02-30T10:00:00", "29/11/2026", 20261129]) { const r = evaluarPlazoAnulacion({ ...base, fechaEmision: f }); assert.equal(r.estado, "no_verificable", String(f)); assert.equal(r.codigo, "PLAZO_NO_VERIFICABLE"); assert.equal(r.venceDia, null); assert.equal(r.regla, null); assert.equal(r.diasRestantes, null); assert.match(r.mensaje, /No se envió nada/); }
  for (const rec of [undefined, null, "", "  ", 44653948]) assert.equal(evaluarPlazoAnulacion({ ...base, fechaEmision: "2026-11-01", receptorId: rec }).estado, "no_verificable", String(rec));
  const futura = evaluarPlazoAnulacion({ ...base, fechaEmision: "2026-11-30T10:00:00" }); assert.equal(futura.estado, "no_verificable"); assert.match(futura.mensaje, /posterior a hoy/, "FEL_ANU376: la anulación no puede ser anterior a la emisión");
  assert.equal(evaluarPlazoAnulacion({ ...base, fechaEmision: "2026-11-29T23:00:00" }).estado, "vigente", "emitido hoy más tarde (hora local) vale: se compara por día");
});

Deno.test("MONOTONÍA: con el reloj avanzando de hora en hora, cada documento pasa de vigente a vencido UNA sola vez y no vuelve (cruza fin de mes y de año)", () => {
  for (const [emi, rec] of [["2026-12-20", "44653948"], ["2026-12-31", "CF"], ["2028-01-30", "44653948"]] as const) {
    let ya = false, cambios = 0, previo = "";
    for (let h = 0; h < 24 * 75; h++) {
      const r = evaluarPlazoAnulacion({ fechaEmision: emi, receptorId: rec, tipoDte: "FACT", ahora: new Date(Date.parse(`${emi}T06:00:00Z`) + h * 3_600_000), parametros: SIN_MARGEN });
      assert.ok(r.estado === "vigente" || r.estado === "vencido", `${emi} +${h} h: ${r.estado}`);
      if (previo && r.estado !== previo) cambios++; previo = r.estado; if (r.estado === "vencido") ya = true; else assert.equal(ya, false, `${emi} +${h} h: volvió a estar vigente`);
    }
    assert.equal(cambios, 1, `${emi} (${rec}): exactamente un cambio`);
  }
});

Deno.test("VENCIDO a CF: no sugiere nota de crédito (la SAT no la admite a Consumidor Final, regla 5004 de Digifact)", () => {
  const r = cf("2026-11-02", "2026-11-10T10:00:00");
  assert.equal(r.estado, "vencido"); assert.equal(r.sugerencia?.notaCredito, false); assert.match(r.sugerencia!.texto, /Consumidor Final/); assert.match(r.sugerencia!.texto, /extemporánea/);
});

Deno.test("CALENDARIO DE GUATEMALA (Código de Trabajo art. 127, Decreto 19-2018, CC 5536-2018): los asuetos no son días hábiles para el límite del IVA", async () => {
  const { feriadosGuatemala, domingoDePascua, lunesDeTraslado } = await import("../src/feriados_gt.ts");
  assert.equal(domingoDePascua(2026), "2026-04-05"); assert.equal(domingoDePascua(2027), "2027-03-28"); assert.equal(domingoDePascua(2024), "2024-03-31");
  assert.equal(lunesDeTraslado("2026-06-30"), "2026-06-29", "martes → lunes anterior"); assert.equal(lunesDeTraslado("2027-06-30"), "2027-06-28", "miércoles → lunes anterior");
  assert.equal(lunesDeTraslado("2028-06-30"), "2028-07-03", "viernes → lunes siguiente"); assert.equal(lunesDeTraslado("2030-06-30"), "2030-07-01", "domingo → lunes siguiente");
  const f26 = feriadosGuatemala(2026);
  for (const d of ["2026-01-01", "2026-04-01", "2026-04-02", "2026-04-03", "2026-04-04", "2026-05-01", "2026-06-29", "2026-06-30", "2026-08-15", "2026-09-15", "2026-10-20", "2026-11-01", "2026-12-24", "2026-12-25", "2026-12-31"]) assert.ok(f26.includes(d), d);
  assert.ok(!f26.includes("2026-05-04") && !f26.includes("2026-10-19"), "el 1 de mayo y el 20 de octubre NO se trasladan (CC 5536-2018)");
  const p = (x: Partial<ParametrosPlazoAnulacion> = {}) => normalizarParametrosPlazo(x).parametros;
  assert.equal(limiteIva("2026-05-20", p()), "2026-06-26", "junio 2026: martes 30 (Día del Ejército) y lunes 29 (traslado) no son hábiles → viernes 26");
  assert.equal(limiteIva("2026-11-10", p()), "2026-12-30", "diciembre 2026: el 31 (jueves, medio día) no cuenta → miércoles 30");
  assert.equal(limiteIva("2027-02-10", p()), "2027-03-31", "marzo 2027: el miércoles 31 es hábil (la Semana Santa empieza el 24)");
  assert.equal(limiteIva("2029-02-10", p()), "2029-03-27", "marzo 2029: Pascua el 1 de abril → miércoles 28 a sábado 31 Santos → martes 27");
  assert.equal(limiteIva("2026-05-20", p({ calendarioGt: false })), "2026-06-30", "se puede apagar el calendario (queda solo lo configurado)");
  assert.equal(limiteIva("2026-09-10", p({ feriados: ["2026-10-30"] })), "2026-10-29", "los días configurados se SUMAN al calendario");
  const r = evaluarPlazoAnulacion({ fechaEmision: "2026-05-20", receptorId: "44653948", tipoDte: "FACT", ahora: gt("2026-06-27T10:00:00"), parametros: SIN_MARGEN });
  assert.equal(r.estado, "vencido"); assert.equal(r.venceDia, "2026-06-26"); assert.ok(r.advertencias.some((a) => a.includes("asuetos de Guatemala")), "la advertencia dice que se usan los asuetos");
});
