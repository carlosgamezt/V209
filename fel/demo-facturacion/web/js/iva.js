// IVA 12 % INCLUIDO en el precio, para la vista previa y el PDF local. Es la MISMA política y el mismo redondeo que usa el servidor al armar el documento para Digifact
// (emisor de régimen general: por línea, 6 decimales, mitad hacia arriba; gravable + IVA = total). Es una estimación: el importe definitivo de un documento certificado lo fija el certificador.
const MICRO = 1_000_000n;
const aMicro = (t) => { const [e, d = ""] = String(t).split("."); return BigInt(e || "0") * MICRO + BigInt(d.padEnd(6, "0").slice(0, 6)); };
/** Redondea microquetzales a centavos (mitad hacia arriba) y devuelve «123.45». */
const aCentavos = (m) => { const c = (m + 5_000n) / 10_000n; return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`; };

/** A partir de los netos de cada línea (texto decimal), devuelve { total, iva, gravable } ya redondeados a 2 decimales para mostrar. */
export function ivaIncluido(netos) {
  let total = 0n, iva = 0n;
  for (const n of netos) { const m = aMicro(n); total += m; iva += (m * 12n + 56n) / 112n; }
  return { total: aCentavos(total), iva: aCentavos(iva), gravable: aCentavos(total - iva), ivaMicro: iva, totalMicro: total };
}
/** Tipos que van EXENTOS del IVA (mismo criterio que el servidor: catálogo, itemsExentos): el recibo de colegio (frase 4, escenario 8). */
export const LEYENDA_EXENTO = { RECI: "Exenta del ISR (art. 8 núm. 3 Ley de Actualización Tributaria) · Cuotas centros educativos. Exenta del IVA (art. 8 núm. 1 Ley del IVA)" };
/** Tipos SIN IVA (mismo criterio que el servidor: catálogo, sinImpuestos): la factura de pequeño contribuyente, con su frase de la SAT (tipo 3, escenario 1). */
export const LEYENDA_SIN_IVA = { FPEQ: "No genera derecho a crédito fiscal" };
/** Como ivaIncluido, pero un tipo exento lleva IVA 0 y todo el importe como monto exento; un tipo sin IVA (FPEQ) no muestra filas de IVA. */
export function ivaDeTipo(netos, tipo) {
  const x = ivaIncluido(netos);
  if (LEYENDA_SIN_IVA[tipo]) return { ...x, iva: "0.00", gravable: x.total, ivaMicro: 0n, sinIva: true, exento: LEYENDA_SIN_IVA[tipo] };
  return LEYENDA_EXENTO[tipo] ? { ...x, iva: "0.00", gravable: x.total, ivaMicro: 0n, exento: LEYENDA_EXENTO[tipo] } : x;
}
