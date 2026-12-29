// NEXA Hotel · v731 · TURISMO HOSPEDAJE (10 %) en la factura del hospedaje, como las facturas reales de hotel (Carlos, 29-dic-2026).
// Los precios del hotel ya incluyen IVA 12 % y turismo: el total NO cambia, solo se desglosa. El hospedaje lleva los dos impuestos; los consumos (restaurante, lavandería…) solo IVA.
// La marca «turismo» de cada línea (porcentaje en texto) viaja en el documento guardado: con ella se certifica y con ella se imprime, así lo impreso es siempre lo certificado.
import { desgloseTurismo } from "./_fel/felgt_servicio.ts";
import { aMicro } from "./_fel/nuc_gt.ts";
import type { LineaHotel } from "./handler.ts";

/** La línea del hospedaje la arma PostgreSQL (hot.fel_contexto) y es siempre la primera: «Hospedaje habitación 101 · 2 noches (…)». Un consumo con otro nombre nunca coincide. */
const RE_HOSPEDAJE = /^Hospedaje( habitación .*)? · \d+ noches? \(/;
const cent = (l: LineaHotel): number => Math.round((Number(l.cantidad) * Number(l.precioUnitario) - Number(l.descuento || 0)) * 100);
export const esHospedaje = (l: LineaHotel | undefined): boolean => !!l && RE_HOSPEDAJE.test(l.descripcion);
/** Porcentaje de la política del hotel como texto («10»), o null si no aplica. */
export function pctTurismo(v: unknown): string | null { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= 50 ? String(Math.round(n * 100) / 100) : null; }
export const sinMarca = (ls: LineaHotel[]): LineaHotel[] => ls.map(({ turismo: _t, ...l }) => l);
export const conMarca = (ls: LineaHotel[], pct: string | null): LineaHotel[] => pct && esHospedaje(ls[0]) ? [{ ...ls[0], turismo: pct }, ...ls.slice(1)] : ls;

/** Hospedaje (en centavos) que aún no tiene factura. Las facturas ya enviadas sin marca cuentan primero como hospedaje, salvo que lleven el detalle de la cuenta. */
export function hospedajePendiente(cuenta: LineaHotel[], enviadas: LineaHotel[][]): number {
  if (!esHospedaje(cuenta[0])) return 0;
  const total = cent(cuenta[0]); let hecho = 0;
  for (const ls of enviadas) {
    const deHosp = ls.some((l) => l.turismo) ? ls.filter((l) => l.turismo) : esHospedaje(ls[0]) ? [ls[0]] : ls;
    hecho = Math.min(total, hecho + deHosp.reduce((a, l) => a + cent(l), 0));
  }
  return total - hecho;
}

/** Importes de lo certificado para la impresión: precio de cada línea (sin turismo, como en la SAT) e impuestos sumados. null si el documento no lleva turismo (se imprime como siempre). */
export function importesConTurismo(lineas: LineaHotel[]): { precios: string[]; iva: { gravable: string; iva: string; turismo: string; total: string } } | null {
  if (!lineas.some((l) => l.turismo)) return null;
  const m = (t: string) => aMicro(t || "0") ?? 0n, txt = (v: bigint) => { const c = (v + 5_000n) / 10_000n; return { c, t: `${c / 100n}.${String(c % 100n).padStart(2, "0")}` }; };
  let iva = 0n, tur = 0n, total = 0n;
  const precios = lineas.map((l) => {
    const q = m(l.cantidad), p = m(l.precioUnitario), d = m(l.descuento);
    if (l.turismo) { const x = desgloseTurismo(q, p, d, m(l.turismo)); iva += x.iva; tur += x.turismo; total += x.total; return txt(x.precioUnitario).t; }
    const t = (q * p + 500_000n) / 1_000_000n - d; total += t; iva += (t * 12n + 56n) / 112n; return l.precioUnitario;
  });
  const I = txt(iva), U = txt(tur), T = txt(total), g = T.c - I.c - U.c;   // la base sale por diferencia: base + impuestos = total, exacto al centavo
  return { precios, iva: { gravable: `${g / 100n}.${String(g % 100n).padStart(2, "0")}`, iva: I.t, turismo: U.t, total: T.t } };
}
