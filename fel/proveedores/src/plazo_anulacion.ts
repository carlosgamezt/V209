// PLAZO Y CONDICIONES DE ANULACIÓN DE UN DTE (FEL Guatemala): una sola implementación, pura (sin red, sin base, sin reloj propio), usada por el servidor para el documento de Digifact TEST y para el simulado.
// Informe de fuentes, certeza y preguntas abiertas: docs/anulacion-normativa-sat.md (LÉELO antes de cambiar nada aquí).
//
// LO CONFIRMADO EN FUENTE OFICIAL (SAT, «Reglas y Validaciones» v2.2, abril 2026, secciones 2.12.6, 2.13 y 2.20; mensajes FEL_ANU375/376 del catálogo oficial de mensajes):
//   · Receptor distinto de CF: la «fecha de anulación» no puede exceder la fecha de VENCIMIENTO DE LA DECLARACIÓN MENSUAL DEL IVA del período impositivo al que corresponde el documento, medido por la FECHA DE EMISIÓN (no la de certificación).
//   · Receptor CF y tipo de DTE FACT, FCAM, FPEQ, FCAP, FEPE, FESP, FARP, FCRP, FPEC, FCPC o FACP: solo el día de la emisión y el día posterior.
//   · Fuera de esos límites la SAT NO rechaza sin más: la anulación pasa a un módulo de ANULACIÓN EXTEMPORÁNEA, queda «pendiente de autorización» y solo la SAT la aprueba.
//   · La fecha de anulación no puede ser anterior a la de emisión (FEL_ANU376). Las comparaciones son por día (se desprecian horas, minutos y segundos).
//   · Todas las fechas son de la hora de Guatemala (UTC−06:00 todo el año, sin horario de verano).
// LO INFERIDO (NO está en ninguna fuente oficial que se haya podido leer; por eso es PARÁMETRO con valor conservador y advertencia):
//   · Cuál es el día exacto de vencimiento de la declaración mensual del IVA. Por omisión: el último día HÁBIL (lunes a viernes, sin feriados salvo los configurados) del mes siguiente al de la emisión (el más temprano de los plausibles).
//   · Qué hacer con un receptor CF y un tipo de DTE que la SAT no lista: por omisión se aplica la regla CF (la más estricta).
//   · El margen de seguridad antes de medianoche (30 s): el certificador estampa la fecha de anulación al recibir la solicitud, no al validarla aquí.
import { diasEntre, fechaReal, hoyGt, sumarDias } from "./fecha_emision.ts";
import { esFeriadoGuatemala } from "./feriados_gt.ts";

export const FUENTE_PLAZO_ANULACION = "SAT · Reglas y Validaciones v2.2 (abril 2026), 2.12.6 y 2.13";
/** Tipos de DTE a los que la SAT aplica la regla «día de emisión y día posterior» cuando el receptor es CF (CONFIRMADO, 2.12.6). */
export const TIPOS_REGLA_CF_SAT: readonly string[] = Object.freeze(["FACT", "FCAM", "FPEQ", "FCAP", "FEPE", "FESP", "FARP", "FCRP", "FPEC", "FCPC", "FACP"]);
/** Notas de crédito y débito solo pueden referenciar una factura (FACT o FCAM): SAT 3.8.1 (CONFIRMADO). */
const ORIGEN_ADMITIDO_NOTA: readonly string[] = ["FACT", "FCAM"];
/** Desfase fijo de Guatemala respecto de UTC, en horas. */
const GT_HORAS = 6;

export type ModoVencimientoIva = "ultimo_dia_habil" | "ultimo_dia_calendario" | "fin_mes_emision";
export interface ParametrosPlazoAnulacion {
  /** true: fuera de plazo (o plazo no verificable) se RECHAZA. false: solo se informa y el servidor deja pasar (el certificador/SAT decide). */
  aplicar: boolean;
  /** Cómo se calcula el vencimiento de la declaración del IVA del período de la emisión (INFERIDO). */
  modoIva: ModoVencimientoIva;
  /** Días que se RESTAN al límite del IVA (margen de prudencia, p. ej. por un feriado no configurado). 0–28. No afecta a la regla CF. */
  margenDias: number;
  /** Segundos antes de medianoche (hora de Guatemala) desde los que ya no se envía (el certificador estampa la fecha al recibir). 0–3600. Afecta a ambas reglas. */
  margenSegundos: number;
  /** Regla CF: días posteriores al de la emisión en que aún se puede anular (CONFIRMADO: 1). 0–30. */
  cfDiasDespues: number;
  /** Feriados (AAAA-MM-DD) que no cuentan como día hábil en el modo «ultimo_dia_habil». Vacío por omisión: no se inventa un calendario. */
  feriados: readonly string[];
  /** true: además de `feriados`, no cuentan como hábiles los asuetos de Guatemala (feriados_gt.ts: Código de Trabajo art. 127 y Decreto 19-2018, criterio conservador). */
  calendarioGt: boolean;
}
export const PARAMETROS_PLAZO_ANULACION_POR_OMISION: Readonly<ParametrosPlazoAnulacion> = Object.freeze({ aplicar: true, modoIva: "ultimo_dia_habil", margenDias: 0, margenSegundos: 30, cfDiasDespues: 1, feriados: Object.freeze([]) as readonly string[], calendarioGt: true });
const MODOS: readonly string[] = ["ultimo_dia_habil", "ultimo_dia_calendario", "fin_mes_emision"];
const entero = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);

/** Valida lo que entregue la configuración. Un valor ausente toma el de omisión (sin aviso); uno PRESENTE pero no válido también, y se avisa. Nunca falla y nunca deja el plazo sin aplicar por un valor ilegible. */
export function normalizarParametrosPlazo(entrada: unknown): { parametros: ParametrosPlazoAnulacion; advertencias: string[] } {
  const e = (entrada && typeof entrada === "object" ? entrada : {}) as Record<string, unknown>, o = PARAMETROS_PLAZO_ANULACION_POR_OMISION, adv: string[] = [];
  const num = (k: "margenDias" | "margenSegundos" | "cfDiasDespues", min: number, max: number): number => { if (e[k] === undefined) return o[k]; const v = entero(e[k], min, max); if (v === null) { adv.push(`Parámetro «${k}» no válido: se usa ${o[k]}.`); return o[k]; } return v; };
  let aplicar = o.aplicar; if (e.aplicar !== undefined) { if (typeof e.aplicar === "boolean") aplicar = e.aplicar; else adv.push("Parámetro «aplicar» no válido: se usa «sí».") }
  let modoIva = o.modoIva; if (e.modoIva !== undefined) { if (typeof e.modoIva === "string" && MODOS.includes(e.modoIva)) modoIva = e.modoIva as ModoVencimientoIva; else adv.push(`Parámetro «modoIva» no válido: se usa «${o.modoIva}».`); }
  let feriados: readonly string[] = o.feriados; if (e.feriados !== undefined) {
    if (Array.isArray(e.feriados) && e.feriados.length <= 400 && e.feriados.every((f) => typeof f === "string" && fechaReal(f))) feriados = Object.freeze([...new Set(e.feriados as string[])].sort());
    else adv.push("Parámetro «feriados» no válido (se esperan fechas AAAA-MM-DD reales): se ignora.");
  }
  let calendarioGt = o.calendarioGt; if (e.calendarioGt !== undefined) { if (typeof e.calendarioGt === "boolean") calendarioGt = e.calendarioGt; else adv.push("Parámetro «calendarioGt» no válido: se usa «sí»."); }
  return { parametros: { calendarioGt, aplicar, modoIva, margenDias: num("margenDias", 0, 28), margenSegundos: num("margenSegundos", 0, 3600), cfDiasDespues: num("cfDiasDespues", 0, 30), feriados }, advertencias: adv };
}

export interface SugerenciaPlazo {
  /** true si corresponde proponer una nota de crédito que referencie el documento (solo si el documento puede ser origen de una nota). */
  notaCredito: boolean;
  texto: string;
}
export type EstadoPlazo = "vigente" | "vencido" | "no_verificable";
export interface PlazoAnulacion {
  estado: EstadoPlazo;
  /** Código estable cuando NO está vigente (y la API lo devuelve en minúsculas). */
  codigo?: "ANULACION_FUERA_DE_PLAZO" | "PLAZO_NO_VERIFICABLE";
  /** «iva»: vencimiento de la declaración mensual del IVA. «cf»: día de emisión y día posterior (receptor Consumidor Final). null si no se pudo determinar. */
  regla: "iva" | "cf" | null;
  /** true si el límite depende de algo INFERIDO (no confirmado en fuente oficial): la interfaz lo dice. */
  inferido: boolean;
  /** Si el servidor BLOQUEA cuando no está vigente (parámetro). */
  aplicar: boolean;
  /** Hoy en Guatemala (AAAA-MM-DD), según el reloj del SERVIDOR. */
  hoy: string;
  /** Fecha de emisión del documento en hora de Guatemala (AAAA-MM-DD). La norma mide el plazo por ella, no por la de certificación. */
  fechaEmision: string | null;
  /** Fecha de certificación en hora de Guatemala, solo informativa (nunca decide el plazo). */
  fechaCertificacion: string | null;
  /** Mes de la emisión (AAAA-MM): el período impositivo del IVA al que pertenece el documento. */
  periodo: string | null;
  /** ÚLTIMO día (inclusive, hora de Guatemala) en que se puede anular, ya con los márgenes en días. */
  venceDia: string | null;
  /** Primer instante (ISO, UTC) en que YA NO se envía: medianoche de Guatemala del día siguiente a `venceDia` menos el margen en segundos. */
  noEnviarDesde: string | null;
  /** Días calendario hasta `venceDia` (0 = vence hoy; negativo = ya venció). */
  diasRestantes: number | null;
  /** Segundos hasta `noEnviarDesde` (negativo = ya pasó). */
  segundosRestantes: number | null;
  mensaje: string;
  sugerencia?: SugerenciaPlazo;
  /** Supuestos inferidos y parámetros no válidos que la persona responsable debe conocer. */
  advertencias: string[];
  fuente: string;
}

const dmy = (iso: string) => iso.split("-").reverse().join("/");
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const nombreMes = (periodo: string) => `${MESES[Number(periodo.slice(5, 7)) - 1]} de ${periodo.slice(0, 4)}`;
const diaSemana = (f: string) => new Date(f + "T00:00:00Z").getUTCDay();   // 0 = domingo … 6 = sábado
/** Último día calendario del mes de la fecha dada (AAAA-MM-DD). */
export function ultimoDiaDelMes(fecha: string): string { const y = Number(fecha.slice(0, 4)), m = Number(fecha.slice(5, 7)); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); }
/** Un día cualquiera del mes siguiente al de la fecha dada. */
function mesSiguiente(fecha: string): string { const y = Number(fecha.slice(0, 4)), m = Number(fecha.slice(5, 7)); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); }

/** Fecha de emisión → AAAA-MM-DD de Guatemala. Admite «AAAA-MM-DD», «AAAA-MM-DDThh:mm:ss» (sin desfase = ya es hora de Guatemala, como se envió) y con desfase («-06:00», «Z», «+hh:mm»), que se convierte. null si no es una fecha real. */
export function fechaGuatemalaDe(valor: unknown): string | null {
  if (typeof valor !== "string") return null; const s = valor.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return fechaReal(s) ? s : null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) { const d = s.slice(0, 10); if (!fechaReal(d)) return null; const hh = Number(s.slice(11, 13)), mm = Number(s.slice(14, 16)); return hh < 24 && mm < 60 ? d : null; }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) { const ms = Date.parse(s); return Number.isNaN(ms) ? null : hoyGt(new Date(ms)); }
  return null;
}

/** Último día (inclusive) en que se puede anular un documento NO CF, según el modo (INFERIDO: ver el encabezado). */
export function limiteIva(fechaEmision: string, p: ParametrosPlazoAnulacion): string {
  const finEmision = ultimoDiaDelMes(fechaEmision);
  let limite = p.modoIva === "fin_mes_emision" ? finEmision : ultimoDiaDelMes(mesSiguiente(fechaEmision));
  if (p.modoIva === "ultimo_dia_habil") { const fer = new Set(p.feriados); for (let i = 0; i < 40 && (diaSemana(limite) === 0 || diaSemana(limite) === 6 || (fer.has(limite) || (p.calendarioGt !== false && esFeriadoGuatemala(limite)))); i++) limite = sumarDias(limite, -1); }
  return p.margenDias ? sumarDias(limite, -p.margenDias) : limite;
}

export interface EntradaPlazo {
  /** Fecha de emisión tal como se certificó (o la elegida en el documento simulado). */
  fechaEmision: unknown;
  /** Identificación del receptor del DTE: «CF» o NIT/CUI. */
  receptorId: unknown;
  /** Tipo de DTE (FACT, FCAM, NCRE…). Ausente = FACT (documentos de antes del selector). */
  tipoDte?: string | null;
  /** Fecha/hora de certificación (solo informativa). */
  fechaCertificacion?: unknown;
  /** Reloj del servidor. */
  ahora: Date;
  parametros?: Partial<ParametrosPlazoAnulacion> | ParametrosPlazoAnulacion;
}

/** Evalúa si un documento certificado SE PUEDE anular ahora, y hasta cuándo. Nunca lanza: lo que no se puede determinar es «no_verificable» (falla cerrado cuando `aplicar`). */
export function evaluarPlazoAnulacion(e: EntradaPlazo): PlazoAnulacion {
  const { parametros: p, advertencias } = normalizarParametrosPlazo(e.parametros), hoy = hoyGt(e.ahora), tipo = (e.tipoDte ?? "FACT").toString().toUpperCase();
  const base = { aplicar: p.aplicar, hoy, fuente: FUENTE_PLAZO_ANULACION };
  const fechaCert = fechaGuatemalaDe(e.fechaCertificacion);
  const nulo = (mensaje: string): PlazoAnulacion => ({ ...base, estado: "no_verificable", codigo: "PLAZO_NO_VERIFICABLE", regla: null, inferido: false, fechaEmision: null, fechaCertificacion: fechaCert, periodo: null, venceDia: null, noEnviarDesde: null, diasRestantes: null, segundosRestantes: null, mensaje, advertencias });
  const emi = fechaGuatemalaDe(e.fechaEmision);
  if (!emi) return nulo("No se pudo verificar el plazo de anulación: la fecha de emisión del documento no es válida. No se envió nada.");
  if (typeof e.receptorId !== "string" || !e.receptorId.trim()) return nulo("No se pudo verificar el plazo de anulación: falta la identificación del receptor. No se envió nada.");
  if (hoy < emi) return nulo(`No se pudo verificar el plazo de anulación: la fecha de emisión (${dmy(emi)}) es posterior a hoy (${dmy(hoy)}) y la anulación no puede ser anterior a la emisión. No se envió nada.`);
  const esCf = e.receptorId.trim().toUpperCase() === "CF", regla: "iva" | "cf" = esCf ? "cf" : "iva", periodo = emi.slice(0, 7);
  let inferido = !esCf;   // el vencimiento del IVA es inferido; la regla CF para los tipos que lista la SAT, no
  if (esCf && !TIPOS_REGLA_CF_SAT.includes(tipo)) { inferido = true; advertencias.push(`La SAT no lista el tipo de DTE «${tipo}» en la regla de Consumidor Final: se aplica igualmente (la más estricta). Confírmalo con tu contador.`); }
  if (!esCf) advertencias.push(`El día exacto de vencimiento de la declaración mensual del IVA no consta en la fuente oficial leída: se calcula con el modo «${p.modoIva}»${p.modoIva === "ultimo_dia_habil" ? ` (último día hábil de lunes a viernes${p.calendarioGt !== false ? ", sin los asuetos de Guatemala" : ""}${p.feriados.length ? ` ni ${p.feriados.length} feriado(s) configurado(s)` : p.calendarioGt !== false ? "" : "; NO se conocen feriados: configúralos"})` : ""}${p.margenDias ? ` con ${p.margenDias} día(s) de margen` : ""}. Confírmalo con tu contador y ajusta el parámetro.`);
  const venceDia = esCf ? sumarDias(emi, p.cfDiasDespues) : limiteIva(emi, p);
  const finDia = Date.parse(sumarDias(venceDia, 1) + `T0${GT_HORAS}:00:00Z`), noEnviarMs = finDia - p.margenSegundos * 1000, ahoraMs = e.ahora.getTime();
  const diasRestantes = diasEntre(hoy, venceDia), segundosRestantes = Math.floor((noEnviarMs - ahoraMs) / 1000), vigente = ahoraMs < noEnviarMs;
  const comun = { ...base, regla, inferido, fechaEmision: emi, fechaCertificacion: fechaCert, periodo, venceDia, noEnviarDesde: new Date(noEnviarMs).toISOString(), diasRestantes, segundosRestantes, advertencias };
  const cuando = (n: number) => (n === 0 ? "vence hoy" : n === 1 ? "queda 1 día" : `quedan ${n} días`);
  if (vigente) {
    const detalleRegla = esCf ? "Un documento a Consumidor Final solo se anula el día de su emisión y el día siguiente." : `Es el plazo del período ${nombreMes(periodo)} (vencimiento de la declaración mensual del IVA).`;
    return { ...comun, estado: "vigente", mensaje: `Se puede anular hasta el ${dmy(venceDia)} (hora de Guatemala): ${cuando(diasRestantes)}. ${detalleRegla}` };
  }
  const motivo = esCf
    ? `Un documento a Consumidor Final solo se puede anular el día de su emisión y el día siguiente (hasta el ${dmy(venceDia)}); este se emitió el ${dmy(emi)}.`
    : `El plazo venció el ${dmy(venceDia)}: es el límite para el período ${nombreMes(periodo)}, al que pertenece la fecha de emisión (${dmy(emi)}) del documento.`;
  const puedeNota = !esCf && !["NCRE", "NDEB"].includes(tipo) && ORIGEN_ADMITIDO_NOTA.includes(tipo);   // a CF la SAT no admite nota de crédito (regla 5004 de Digifact)
  const sugerencia: SugerenciaPlazo = puedeNota
    ? { notaCredito: true, texto: "Para corregir la operación sin anular el documento, emite una nota de crédito que lo referencie (devoluciones, anulaciones o descuentos: Ley del IVA, art. 29 literal d). Ojo: la SAT no reconoce como crédito fiscal una nota emitida más de dos meses después de la factura (art. 17). Una anulación fuera de plazo solo la autoriza la SAT (anulación extemporánea): consulta a tu contador." }
    : { notaCredito: false, texto: `Una anulación fuera de plazo solo la autoriza la SAT (anulación extemporánea): consulta a tu contador. ${esCf ? "A Consumidor Final la SAT no admite nota de crédito." : `Las notas de crédito solo pueden referenciar una factura (FACT o FCAM)${["NCRE", "NDEB"].includes(tipo) ? "; este documento ya es una nota" : `; este documento es ${tipo}`}.`}` };
  return { ...comun, estado: "vencido", codigo: "ANULACION_FUERA_DE_PLAZO", mensaje: `Fuera de plazo para anular. ${motivo} No se envió nada.`, sugerencia };
}
