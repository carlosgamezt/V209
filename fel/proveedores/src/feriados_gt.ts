// FERIADOS DE GUATEMALA para el plazo de anulación (último día HÁBIL del mes siguiente a la emisión). Puro: sin red, sin base, sin reloj.
// Fuentes: Código de Trabajo, art. 127 (asuetos con goce de salario); Decreto 42-2010 reformado por el Decreto 19-2018 (Ley que Promueve el Turismo Interno: el
// 30 de junio se goza el lunes anterior si cae martes o miércoles, o el lunes siguiente si cae de jueves a domingo); Corte de Constitucionalidad, expediente 5536-2018
// (17-mar-2020): el 1 de mayo y el 20 de octubre NO se trasladan.
// Criterio CONSERVADOR (un día de más solo adelanta el límite, nunca lo atrasa): (1) los medios días (Miércoles Santo, 24 y 31 de diciembre) cuentan como no hábiles;
// (2) del 30 de junio cuentan la fecha original y el lunes al que se traslada; (3) el 15 de agosto (solo ciudad capital) cuenta para todos.
// Los días que la SAT declare inhábiles por su cuenta se agregan con la variable del servidor FEL_ANULACION_FERIADOS (se suman a este calendario).

export const FUENTE_FERIADOS_GT = "Código de Trabajo art. 127; Decreto 19-2018; CC exp. 5536-2018";

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

/** Domingo de Pascua (calendario gregoriano, algoritmo anónimo de Meeus/Jones/Butcher). */
export function domingoDePascua(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, mes, dia);
}

/** Lunes al que se traslada un asueto según el Decreto 19-2018: martes o miércoles → lunes anterior; jueves a domingo → lunes siguiente; lunes → el mismo. */
export function lunesDeTraslado(fecha: string): string {
  const t = Date.parse(fecha + "T00:00:00Z"), dow = new Date(t).getUTCDay();   // 0 domingo … 6 sábado
  const delta = dow === 1 ? 0 : dow === 2 ? -1 : dow === 3 ? -2 : dow === 0 ? 1 : 8 - dow;
  return new Date(t + delta * 86_400_000).toISOString().slice(0, 10);
}

const cache = new Map<number, readonly string[]>();
/** Días NO hábiles de Guatemala en el año dado (AAAA-MM-DD, ordenados, sin repetir), con el criterio conservador del encabezado. */
export function feriadosGuatemala(anio: number): readonly string[] {
  if (!Number.isInteger(anio) || anio < 2000 || anio > 2200) return [];
  const hecho = cache.get(anio); if (hecho) return hecho;
  const pascua = Date.parse(domingoDePascua(anio) + "T00:00:00Z"), santo = (n: number) => new Date(pascua - n * 86_400_000).toISOString().slice(0, 10);
  const ejercito = iso(anio, 6, 30);
  const dias = [
    iso(anio, 1, 1),
    santo(4), santo(3), santo(2), santo(1),   // Miércoles (medio día), Jueves, Viernes y Sábado Santos
    iso(anio, 5, 1), ejercito, lunesDeTraslado(ejercito), iso(anio, 8, 15), iso(anio, 9, 15), iso(anio, 10, 20), iso(anio, 11, 1),
    iso(anio, 12, 24), iso(anio, 12, 25), iso(anio, 12, 31),
  ];
  const r = Object.freeze([...new Set(dias)].sort());
  cache.set(anio, r);
  return r;
}

/** ¿Es feriado de Guatemala (calendario propio) la fecha AAAA-MM-DD? */
export function esFeriadoGuatemala(fecha: string): boolean { return feriadosGuatemala(Number(fecha.slice(0, 4))).includes(fecha); }
