// Copia de NEXA FEL fel/demo-facturacion/src/pdf_demo.ts (rama de FEL, 11-dic-2026: «Formato de factura» por empresa, estilos de carta A–L y ticket 1–6). Para Hotel, Pisos y Restaurantes se agrega al final pdfEstilo():
// el mismo diseño elegido por la empresa para un documento certificado en el ambiente de PRUEBAS (Digifact TEST), con marca de agua «DOCUMENTO DE PRUEBAS · SIN VALOR FISCAL» en cada hoja y recuadro arriba en el ticket.
// PDF de un documento en cuatro formatos: HOJA CARTA (612×792 pt), HOJA A4 (595×842 pt; ambas con varias páginas si hace falta, sin cortar líneas) y TICKET TÉRMICO de 80 mm (226 pt) o de 58 mm (164,4 pt), de ancho fijo y alto variable según el contenido. Escritor de PDF mínimo (Helvetica), sin dependencias.
// Modos (rotulado fiscal, nunca ambiguo):
//  · «simulado» (por defecto): SIEMPRE lleva «DOCUMENTO NO FISCAL · DEMOSTRACIÓN · SIN VALOR FISCAL». No es un DTE, no tiene firma ni autorización de SAT. Serie, número y autorización, si existen, son SIMULADOS (SIM-…).
//  · «prueba»: certificado en el ambiente de PRUEBAS de un certificador (Digifact TEST): «DOCUMENTO DE PRUEBAS · SIN VALOR FISCAL».
//  · «oficial»: solo para documentos certificados DE VERDAD cuando exista la certificación real. Exige serie, número, autorización e importes entregados por el certificador y NUNCA admite una autorización simulada (SIM-…):
//    este programa no inventa ningún dato fiscal. El servidor no lo usa mientras la emisión real esté deshabilitada.
export type FormatoPdf = "carta" | "mediacarta" | "a4" | "ticket" | "ticket58";
export const FORMATOS_PDF: readonly FormatoPdf[] = ["carta", "mediacarta", "a4", "ticket", "ticket58"];
export type ModoPdf = "simulado" | "prueba" | "oficial";
export interface DatosPdf { empresa: string; nit: string; receptor: string; receptorId: string; fecha: string; numeroBorrador: string; estado: string; serie?: string | null; numero?: string | null; autorizacion?: string | null;
  lineas: { descripcion: string; cantidad: string; precio: string; neto: string; /** B o S (del XML) */ bs?: string; descuento?: string }[]; subtotal: string; descuento: string; base: string;
  formato?: FormatoPdf; modo?: ModoPdf; impuestos?: string; total?: string;
  /** Solo vista de demostración o prueba: IVA 12 % INCLUIDO en el precio (estimado, misma política que el documento enviado a Digifact). Si falta, se indica que los impuestos están pendientes. */ iva?: { gravable: string; iva: string; total: string };
  /** Documento exento del IVA (p. ej. recibo de colegio): leyendas de las frases de la SAT; el IVA se muestra en 0. */ exento?: string[];
  /** Régimen que no traslada IVA (FPEQ, pequeño contribuyente): sin filas de IVA; `exento` lleva entonces la frase de la SAT («No genera derecho a crédito fiscal»). */ sinIva?: boolean;
  /** Contenido fiscal LEÍDO DEL XML CERTIFICADO (regla de Carlos, 7-dic-2026): impuestos por nombre y total tal como vienen, frases con el texto oficial de la SAT, abonos de la cambiaria. Si está, manda sobre `iva` y `exento`. */
  fiscal?: { impuestos: { nombre: string; monto: string }[]; total: string; frases: string[]; abonos?: { numero: string; vencimiento: string; monto: string }[] };
  /** Enlace del verificador público de la SAT para el QR (armado con datos del XML certificado: ver qr.ts · urlVerificadorSat). Sin él no se dibuja QR. */
  qr?: string;
  /** Certificador que firmó el DTE (del XML certificado): en la representación impresa OFICIAL se muestran su nombre, su NIT y la fecha de certificación. */
  certificador?: { nombre: string; nit: string; fecha: string };
  /** Datos del XML certificado que usa la representación OFICIAL (diseño «H · Corporativa», elegido por Carlos el 8-dic-2026). */
  xml?: { comercial: string; establecimiento: string; direccion: string; receptorDireccion: string; fechaEmision: string; moneda: string };
  /** Marca de anulación: «anulado» (hecho confirmado, definitivo) o «solicitada» (pendiente de conciliar). `fechaAnulacion` ya viene formateada dd/mm/aaaa. */
  anulacion?: "anulado" | "solicitada"; fechaAnulacion?: string;
  /** Formato de factura de la empresa (Ajustes › Formato de factura). Solo cambia el diseño, nunca el contenido fiscal. */ estilo?: Partial<FormatoFactura>;
  /** Logotipo de la empresa (JPEG; otro formato no se dibuja) para los estilos que lo muestran. */ logo?: Uint8Array;
  /** Tipo de documento (catálogo central). Sin él se rotula «Factura» como siempre. `enPruebas`: el tipo se puede elaborar y ver, pero NO se certifica todavía. */
  tipo?: { codigo: string; titulo: string; enPruebas?: boolean;
    /** Solo notas: referencia al documento certificado de origen (copiada por la base) y motivo del ajuste. */ origen?: { serie: string; numero: string; fecha: string; tipo: string; motivo?: string };
    /** Solo recibos. */ tipoRecibo?: string } }

import { codigoQr } from "./qr.ts";
import { LOGO_NEXA_COLOR, LOGO_NEXA_GRIS, type ImagenJpeg } from "./logo_nexa.ts";
export const ANCHO_TICKET = 226;   // 80 mm ≈ 226,8 pt
export const ANCHO_TICKET58 = 164.4;   // 58 mm ≈ 164,4 pt
export const CARTA = { w: 612, h: 792 };
export const MEDIA_CARTA = { w: 612, h: 396 };   // media carta horizontal (8.5 × 5.5 in): la mitad de una hoja carta
export const A4 = { w: 595, h: 842 };
const latin1 = (s: string) => { let o = ""; for (const ch of s) { const c = ch.codePointAt(0)!; const b = c < 256 ? c : 63; o += b === 40 || b === 41 || b === 92 ? "\\" + String.fromCharCode(b) : b < 32 || b > 126 ? `\\${b.toString(8).padStart(3, "0")}` : ch; } return o; };
/** Monto a 2 decimales para impuestos y totales (el XML certificado puede traer hasta 6: 9.857143 → 9.86). Aritmética exacta sobre el texto. */
export function a2(t: string): string { const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(String(t).trim()); if (!m) return String(t); const d = (m[3] ?? "").padEnd(3, "0"); let c = BigInt(m[2] + d.slice(0, 2)); if (Number(d[2]) >= 5) c += 1n; const z = c.toString().padStart(3, "0"); return `${m[1] && c > 0n ? "-" : ""}${z.slice(0, -2)}.${z.slice(-2)}`; }
const q = (t: string) => { const [e, d = ""] = String(t).split("."); return `Q ${e.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${d.replace(/0+$/, "").padEnd(2, "0")}`; };
/** Ancho aproximado (Helvetica) de un texto de cifras, para alinear a la derecha. */
const ancho = (t: string, tam: number) => { let w = 0; for (const c of t) w += c >= "0" && c <= "9" ? 556 : c === "." || c === "," || c === " " ? 278 : c === "Q" ? 778 : c === "-" ? 333 : 556; return (w * tam) / 1000; };
/** Ajuste de línea por número de caracteres (palabras largas se parten). */
export function envolver(t: string, n: number): string[] {
  const out: string[] = []; let cur = "";
  for (const palabra of String(t).replace(/\s+/g, " ").trim().split(" ")) {
    let p = palabra;
    while (p.length > n) { if (cur) { out.push(cur); cur = ""; } out.push(p.slice(0, n)); p = p.slice(n); }
    if (!p) continue;
    if (!cur) cur = p; else if ((cur + " " + p).length <= n) cur += " " + p; else { out.push(cur); cur = p; }
  }
  if (cur) out.push(cur);
  return out.length ? out : [""];
}

type Cmd = (H: number) => string;   // cada orden dibuja con la altura final de la página (el ticket la conoce al terminar el diseño)
const T = (x: number, top: number, t: string, tam = 10, neg = false, gris = 0): Cmd => (H) => `BT /${neg ? "F2" : "F1"} ${tam} Tf ${gris} g 1 0 0 1 ${x} ${(H - top).toFixed(2)} Tm (${latin1(t.slice(0, 110))}) Tj ET`;
const TD = (xd: number, top: number, t: string, tam = 10, neg = false, gris = 0): Cmd => T(Math.max(0, xd - ancho(t, tam)), top, t, tam, neg, gris);   // alineado a la derecha
const L = (x1: number, x2: number, top: number, g = 0.5, color = 0.8): Cmd => (H) => `${color} G ${g} w ${x1} ${(H - top).toFixed(2)} m ${x2} ${(H - top).toFixed(2)} l S`;
/** Texto en color (RGB 0–1) y rotado opcional: se usa solo para las marcas de anulación. */
const TC = (x: number, top: number, t: string, tam: number, rgb: string, rot = 0): Cmd => (H) => { const a = (rot * Math.PI) / 180, co = Math.cos(a).toFixed(4), si = Math.sin(a).toFixed(4); return `q BT /F2 ${tam} Tf ${rgb} rg ${co} ${si} ${(-Math.sin(a)).toFixed(4)} ${co} ${x} ${(H - top).toFixed(2)} Tm (${latin1(t)}) Tj ET Q`; };
const ROJO = "0.85 0.12 0.18", ROJO_CLARO = "0.97 0.72 0.74", AMBAR = "0.7 0.33 0.04", AMBAR_CLARO = "0.98 0.84 0.6";
const R = (x: number, top: number, w: number, h: number, rgb: string): Cmd => (H) => `q ${rgb} rg ${x} ${(H - top - h).toFixed(2)} ${w} ${h} re f Q`;

/** Imagen /Im{k} de `lado` pt (esquina superior izquierda en x, top), recortada con esquinas redondeadas como el ícono de la marca. */
const IMG = (k: number, x: number, top: number, lado: number): Cmd => (H) => { const y = H - top - lado, r = lado * 0.22, c = r * 0.4477, x1 = x + lado, y1 = y + lado, f = (n: number) => n.toFixed(2);
  return `q ${f(x + r)} ${f(y)} m ${f(x1 - r)} ${f(y)} l ${f(x1 - c)} ${f(y)} ${f(x1)} ${f(y + c)} ${f(x1)} ${f(y + r)} c ${f(x1)} ${f(y1 - r)} l ${f(x1)} ${f(y1 - c)} ${f(x1 - c)} ${f(y1)} ${f(x1 - r)} ${f(y1)} c ${f(x + r)} ${f(y1)} l ${f(x + c)} ${f(y1)} ${f(x)} ${f(y1 - c)} ${f(x)} ${f(y1 - r)} c ${f(x)} ${f(y + r)} l ${f(x)} ${f(y + c)} ${f(x + c)} ${f(y)} ${f(x + r)} ${f(y)} c W n ${f(lado)} 0 0 ${f(lado)} ${f(x)} ${f(y)} cm /Im${k} Do Q`; };

/** QR con módulos de `mod` pt (esquina superior izquierda en x, top); tramos oscuros de cada fila en un solo rectángulo. Devuelve el lado dibujado. */
const PUNTO_TERMICA = 72 / 203;   // un punto de una impresora térmica de 203 ppp, en pt
function qrCmd(url: string, x: number, top: number, lado: number, termica: boolean): { cmd: Cmd; lado: number } {
  const m = codigoQr(url), n = m.length; let mod = lado / n; if (termica) mod = Math.max(2, Math.round(mod / PUNTO_TERMICA)) * PUNTO_TERMICA;   // en ticket, cada módulo es un número entero de puntos de la impresora: bordes nítidos
  const rs: string[] = []; for (let y = 0; y < n; y++) for (let i = 0; i < n; ) { if (!m[y][i]) { i++; continue; } let j = i; while (j < n && m[y][j]) j++; rs.push(`${(x + i * mod).toFixed(3)} {Y${y}} ${((j - i) * mod).toFixed(3)} ${mod.toFixed(3)} re`); i = j; }
  return { lado: n * mod, cmd: (H) => `q 0 g ${rs.map((r) => r.replace(/\{Y(\d+)\}/, (_, y) => (H - top - (Number(y) + 1) * mod).toFixed(3))).join(" ")} f Q` };
}

function ensamblar(W: number, H: number, cmds: Cmd[], pie: Cmd[] = [], imgs: ImagenJpeg[] = []): Uint8Array { return ensamblarN(W, H, [[...cmds, ...pie]], imgs); }
/** PDF de una o varias páginas del mismo tamaño (objetos: 1 catálogo, 2 páginas, 3 y 4 fuentes; luego, por página, su objeto y su contenido). */
function ensamblarN(W: number, H: number, paginas: Cmd[][], imgs: ImagenJpeg[] = []): Uint8Array {
  const n = paginas.length, objs: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${paginas.map((_, k) => `${5 + 2 * k} 0 R`).join(" ")}] /Count ${n} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
  const im0 = 5 + 2 * n, xo = imgs.length ? ` /XObject << ${imgs.map((_, i) => `/Im${i} ${im0 + i} 0 R`).join(" ")} >>` : "";   // imágenes (logotipo de Nexa) al final, compartidas por todas las páginas
  paginas.forEach((cmds, k) => { const cont = cmds.map((c) => c(H)).join("\n");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xo} >> /Contents ${6 + 2 * k} 0 R >>`, `<< /Length ${cont.length} >>\nstream\n${cont}\nendstream`); });
  for (const im of imgs) { let b = ""; for (let i = 0; i < im.datos.length; i++) b += String.fromCharCode(im.datos[i]);
    objs.push(`<< /Type /XObject /Subtype /Image /Width ${im.ancho} /Height ${im.alto} /ColorSpace /${im.gris ? "DeviceGray" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.datos.length} >>\nstream\n${b}\nendstream`); }
  let out = "%PDF-1.4\n"; const pos: number[] = [];
  objs.forEach((o, i) => { pos.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0) & 255);
}

function rotulos(d: DatosPdf) {
  const modo = d.modo ?? "simulado", sim = String(d.autorizacion ?? "").toUpperCase().startsWith("SIM-");
  if (modo === "oficial") {
    if (!d.serie || !d.numero || !d.autorizacion || !(d.total || d.fiscal?.total)) throw new Error("Un documento oficial necesita serie, número, autorización e importes del certificador: no se genera ninguno.");
    if (sim) throw new Error("Una autorización simulada (SIM-) nunca puede presentarse como oficial.");
  }
  return { modo, sim };
}

export function pdfDemo(d: DatosPdf): Uint8Array {
  const { modo, sim } = rotulos(d);
  const f = d.formato ?? "carta";
  if (!FORMATOS_PDF.includes(f)) throw new Error(`Formato de PDF no válido: ${f}`);
  if (modo === "oficial" && d.fiscal) {   // producción: diseño «H · Corporativa» con el contenido del XML certificado y el logotipo oficial de Nexa (Carlos, 8 y 11-dic-2026)
    const est = normalizarFormato(d.estilo);   // formato elegido por la empresa (Ajustes › Formato de factura); sin él, «H · Corporativa» y ticket «1 · Centrado»
    if (f === "carta" || f === "a4" || f === "mediacarta") return cartaEstilo(d, f === "a4" ? A4 : f === "mediacarta" ? MEDIA_CARTA : CARTA, est);
    return ticketEstilo(d, f === "ticket58" ? ANCHO_TICKET58 : ANCHO_TICKET, est);
  }
  return f === "ticket" ? ticket(d, modo, sim, ANCHO_TICKET) : f === "ticket58" ? ticket(d, modo, sim, ANCHO_TICKET58) : carta(d, modo, sim, f === "a4" ? A4 : f === "mediacarta" ? MEDIA_CARTA : CARTA);
}

const BANDA: Record<ModoPdf, string> = { simulado: "DOCUMENTO NO FISCAL · DEMOSTRACIÓN · SIN VALOR FISCAL", prueba: "DOCUMENTO DE PRUEBAS (TEST) · SIN VALOR FISCAL", oficial: "" };
/** Representación impresa OFICIAL (documento certificado en producción): sin bandas ni marcas de prueba; certificador, NIT y fecha salen del XML certificado. */
const PIE_OFICIAL = "Representación impresa de un Documento Tributario Electrónico (FEL) certificado · NEXA FEL";
const certificadorTxt = (c: { nombre: string; nit: string; fecha: string }) => `Certificador: ${c.nombre}${c.nit ? ` · NIT ${c.nit}` : ""}${c.fecha ? ` · Certificado el ${c.fecha.slice(0, 10).split("-").reverse().join("/")} ${c.fecha.slice(11, 19)}` : ""}`;
const ROT_AUT = (modo: ModoPdf, sim: boolean) => (modo === "oficial" ? "Autorización" : sim ? "Autorización simulada" : "Autorización (pruebas)");

function carta(d: DatosPdf, modo: ModoPdf, sim: boolean, dim: { w: number; h: number }): Uint8Array {
  const W = dim.w, H = dim.h, paginas: Cmd[][] = [], oficial = modo === "oficial"; let c: Cmd[] = []; paginas.push(c);   // varias páginas si hace falta: nunca se corta ni se resume una línea
  // distancias desde el borde superior (la misma disposición que el diseño anterior; la página es 50 pt más baja que A4)
  if (!oficial) {
    c.push((h) => `q 0.92 g BT /F2 44 Tf 0.7071 0.7071 -0.7071 0.7071 110 ${(h * 0.31).toFixed(0)} Tm (${latin1(modo === "simulado" ? "DOCUMENTO NO FISCAL" : "SOLO PRUEBAS")}) Tj ET Q`, (h) => `q 0.92 g BT /F2 30 Tf 0.7071 0.7071 -0.7071 0.7071 150 ${(h * 0.31 - 45).toFixed(0)} Tm (${latin1(modo === "simulado" ? "DEMOSTRACIÓN" : "SIN VALOR FISCAL")}) Tj ET Q`);
    c.push(R(40, 22, 515, 30, "1 0.93 0.75"), T(48, 42, BANDA[modo], 12, true, 0.45));
  }
  if (d.anulacion) {   // marca de anulación: sello diagonal tenue (detrás del contenido) y una línea explícita junto al receptor
    c.push(TC(d.anulacion === "anulado" ? 70 : 60, d.anulacion === "anulado" ? 560 : 540, d.anulacion === "anulado" ? "ANULADO" : "ANULACION PENDIENTE", d.anulacion === "anulado" ? 96 : 44, d.anulacion === "anulado" ? ROJO_CLARO : AMBAR_CLARO, 28));
    c.push(TC(48, 168, d.anulacion === "anulado" ? `DOCUMENTO ANULADO${d.fechaAnulacion ? ` el ${d.fechaAnulacion}` : ""}${modo === "oficial" ? "" : modo === "prueba" ? " (prueba TEST)" : " (simulación)"}` : "ANULACIÓN SOLICITADA · pendiente de conciliar", 10, d.anulacion === "anulado" ? ROJO : AMBAR));
  }
  c.push(T(48, 77, d.empresa, 14, true), T(48, 92, `NIT ${d.nit}`, 10), T(380, 77, oficial ? "Documento tributario electrónico" : `Borrador ${d.numeroBorrador}`, 10, true), T(380, 92, `Fecha: ${d.fecha}`, 10));
  c.push(T(48, 120, "Receptor", 9, true, 0.4), T(48, 134, d.receptor, 11, true), T(48, 148, d.receptorId, 10), T(380, 120, "Estado", 9, true, 0.4), T(380, 134, d.estado, 11, true));
  if (d.tipo && d.tipo.codigo !== "FACT") {   // tipo distinto de Factura: se rotula con claridad (nota, recibo) y, en una nota, la referencia al documento de origen
    c.push(T(380, 106, d.tipo.titulo.toUpperCase(), 10, true));
    if (d.tipo.origen) { c.push(T(48, 162, `Hace referencia a ${d.tipo.origen.tipo} · Serie ${d.tipo.origen.serie} · Número ${d.tipo.origen.numero} · ${d.tipo.origen.fecha}`, 8.5, true, 0.3)); if (d.tipo.origen.motivo) c.push(T(48, 174, `Motivo: ${d.tipo.origen.motivo}`, 8.5, false, 0.3)); }
    if (d.tipo.tipoRecibo) c.push(T(48, 162, `Recibo ${d.tipo.tipoRecibo} · este documento NO es una factura`, 8.5, true, 0.3));
    if (d.tipo.enPruebas) c.push(T(380, 162, "EN PRUEBAS · no certificable", 8.5, true, 0.3));
  }
  if (d.serie || d.numero) c.push(T(380, 148, `Serie ${d.serie ?? "-"} · Número ${d.numero ?? "-"}`, 10));
  if (d.autorizacion) c.push(T(380, 160, `${ROT_AUT(modo, sim)}:`, 7, false, 0.3), T(380, 169, d.autorizacion.slice(0, 40), 7, false, 0.3));   // en dos renglones: el UUID completo no cabía en la columna
  const dy = d.tipo && d.tipo.codigo !== "FACT" && d.tipo.origen ? (d.tipo.origen.motivo ? 20 : 8) : 0;   // nota: referencia (162) y motivo (174) arriba de la tabla
  let t = 206 + dy; c.push(L(40, 555, 188 + dy), T(48, 180 + dy, "Descripción", 9, true, 0.4), T(330, 180 + dy, "Cant.", 9, true, 0.4), TD(440, 180 + dy, "Precio", 9, true, 0.4), TD(555, 180 + dy, "Neto", 9, true, 0.4));
  const limite = H - 100;   // las descripciones largas ocupan varias líneas; lo que no cabe pasa a la hoja siguiente
  const hojaNueva = (conTabla: boolean) => {
    c = []; paginas.push(c);
    if (!oficial) c.push(R(40, 22, 515, 30, "1 0.93 0.75"), T(48, 42, BANDA[modo], 12, true, 0.45));
    if (d.anulacion) c.push(TC(d.anulacion === "anulado" ? 70 : 60, d.anulacion === "anulado" ? 560 : 540, d.anulacion === "anulado" ? "ANULADO" : "ANULACION PENDIENTE", d.anulacion === "anulado" ? 96 : 44, d.anulacion === "anulado" ? ROJO_CLARO : AMBAR_CLARO, 28));
    c.push(T(48, 70, `${d.empresa} · ${d.serie ? `Serie ${d.serie} · Número ${d.numero ?? "-"}` : d.numeroBorrador} (continuación)`, 9, true, 0.4));
    if (conTabla) c.push(L(40, 555, 96), T(48, 88, "Descripción", 9, true, 0.4), T(330, 88, "Cant.", 9, true, 0.4), TD(440, 88, "Precio", 9, true, 0.4), TD(555, 88, "Neto", 9, true, 0.4));
    t = conTabla ? 114 : 96;
  };
  d.lineas.forEach((l) => {
    const partes = envolver(l.descripcion, 52), alto = partes.length * 13 + 5;
    if (t + alto > limite) hojaNueva(true);
    partes.forEach((x, k) => c.push(T(48, t + k * 13, x, 10)));
    c.push(T(330, t, l.cantidad.replace(/\.?0+$/, ""), 10), TD(440, t, q(l.precio), 10), TD(555, t, q(l.neto), 10)); t += alto;
  });
  if (t + 130 + (d.fiscal ? (d.fiscal.impuestos.length + d.fiscal.frases.length * 2 + (d.fiscal.abonos?.length ?? 0)) * 12 : 0) + (d.qr ? 110 : 0) > H - 70) hojaNueva(false);   // los totales (y su nota) nunca se parten: si no caben, van completos a una hoja nueva
  t += 8; c.push(L(40, 555, t - 12));
  c.push(T(380, t + 4, "Subtotal", 10), TD(555, t + 4, q(d.subtotal), 10), T(380, t + 20, "Descuentos", 10), TD(555, t + 20, q(d.descuento), 10));
  if (oficial && !d.fiscal) c.push(T(380, t + 38, "Impuestos", 10), TD(555, t + 38, q(d.impuestos ?? "0"), 10), T(380, t + 56, "Total", 11, true), TD(555, t + 56, q(d.total!), 11, true), ...(d.qr ? [qrCmd(d.qr, 48, t + 4, 96, false).cmd, T(160, t + 34, "Verifica este documento", 10, true), T(160, t + 48, "Escanea el código para abrirlo en el portal de la SAT.", 8.5, false, 0.35)] : []));
  else if (d.fiscal) {   // importes y frases del documento certificado, tal cual
    let y = t + 38; for (const x of d.fiscal.impuestos) { c.push(T(380, y, x.nombre.length > 18 ? x.nombre.slice(0, 18) : x.nombre, 9.5), TD(555, y, q(a2(x.monto)), 10)); y += 16; }
    c.push(T(380, y + 2, "TOTAL", 11, true), TD(555, y + 2, q(a2(d.fiscal.total)), 11, true));
    let yi = t + 4; for (const fr of d.fiscal.frases) for (const s of envolver(fr, 62)) { c.push(T(48, yi, s, 8, true, 0.3)); yi += 11; }
    for (const a of d.fiscal.abonos ?? []) { c.push(T(48, yi, `Abono ${a.numero}: ${q(a.monto)} · vence ${a.vencimiento.split("-").reverse().join("/")}`, 8, false, 0.3)); yi += 11; }
    const yn = Math.max(y + 22, yi + 6); c.push(T(48, yn, modo === "prueba" ? "Importes y frases del documento certificado en el ambiente de PRUEBAS." : "Importes y frases del documento certificado.", 8.5, false, 0.35), ...(modo === "prueba" ? [T(48, yn + 12, "Este documento NO tiene valor fiscal.", 8.5, false, 0.35)] : []));
    if (d.qr) { const yq = yn + (modo === "prueba" ? 26 : 14), g = qrCmd(d.qr, 48, yq, 96, false); c.push(g.cmd, T(160, yq + 30, "Verifica este documento", 10, true), T(160, yq + 44, "Escanea el código para abrirlo en el portal de la SAT.", 8.5, false, 0.35),
      ...(modo === "prueba" ? [T(160, yq + 56, "En PRUEBAS el portal de la SAT no lo encuentra.", 8.5, false, 0.35)] : [])); }
  }
  else if (d.iva) c.push(...(d.sinIva ? [] : [T(380, t + 38, d.exento ? "Monto exento" : "Base gravable", 10), TD(555, t + 38, q(d.iva.gravable), 10), T(380, t + 54, d.exento ? "IVA (exento)" : "IVA 12 % (incluido)", 10), TD(555, t + 54, q(d.iva.iva), 10)]), T(380, t + 72, "TOTAL", 11, true), TD(555, t + 72, q(d.iva.total), 11, true), ...(d.exento ?? []).flatMap((x, k) => envolver(x, 62).map((y, j) => T(48, t + 4 + (k * 2 + j) * 11, y, 8, true, 0.3))), T(48, t + 92, modo === "prueba" ? `Importes de ${d.exento ? "un documento certificado" : "una factura certificada"} en el ambiente de PRUEBAS.` : "IVA 12 % incluido en el precio (estimado). El importe definitivo lo fija el certificador.", 8.5, false, 0.35), T(48, t + 104, modo === "prueba" ? "Este documento NO tiene valor fiscal." : "Este documento NO es una factura ni un DTE.", 8.5, false, 0.35));
  else c.push(T(380, t + 38, "Base imponible", 11, true), TD(555, t + 38, q(d.base), 11, true), T(48, t + 64, "Impuestos y total: pendientes (régimen fiscal sin verificar). Este documento NO es una factura ni un DTE.", 8.5, false, 0.35));
  const textoPie = modo === "simulado" ? "Generado por NEXA FEL en modo demostración. Sin firma electrónica, sin autorización de SAT, sin certificador. No lo uses como comprobante." : "Representación generada por NEXA FEL de un documento certificado en el ambiente de PRUEBAS. Sin valor fiscal. El PDF original del certificador se descarga desde el panel de Digifact.";
  const pie: Cmd[] = (oficial ? [PIE_OFICIAL, ...(d.certificador ? [certificadorTxt(d.certificador)] : [])].flatMap((x) => envolver(x, 100)) : envolver(textoPie, 100)).map((x, k) => (h: number) => T(48, h - 52 + k * 11, x, 8, false, 0.45)(h));
  const n = paginas.length, num = (k: number): Cmd => (h) => T(W - 110, h - 24, `Hoja ${k + 1} de ${n}`, 8, false, 0.45)(h);
  return ensamblarN(W, H, paginas.map((cm, k) => [...cm, ...pie, ...(n > 1 ? [num(k)] : [])]));
}

function ticket(d: DatosPdf, modo: ModoPdf, sim: boolean, W: number): Uint8Array {
  const M = W < 200 ? 6 : 8, X2 = W - M, c: Cmd[] = [], oficial = modo === "oficial", K = (W - 2 * M) / 210, S = (n: number) => Math.max(12, Math.floor(n * K)), N = S(44), NL = S(38), chico = W < 200;   // K: proporción del ancho útil frente al de 80 mm (los caracteres por línea se reducen igual)   // N: caracteres por línea (tamaño 8); NL: para descripciones
  let t = 8;
  const lineas = (txt: string, n: number, tam = 8, neg = false, gris = 0, paso = tam + 3) => { for (const s of envolver(txt, n)) { c.push(T(M, t + tam, s, tam, neg, gris)); t += paso; } };
  if (!oficial) {
    c.push(R(M, t, W - 2 * M, 34, "1 0.93 0.75"), T(M + 6, t + 14, modo === "simulado" ? "DOCUMENTO NO FISCAL" : "DOCUMENTO DE PRUEBAS", 10, true, 0.3), T(M + 6, t + 27, modo === "simulado" ? "DEMOSTRACIÓN · SIN VALOR FISCAL" : "AMBIENTE TEST · SIN VALOR FISCAL", chico ? 6.5 : 7.5, true, 0.4)); t += 42;
  }
  if (d.anulacion) { c.push(R(M, t, W - 2 * M, 22, d.anulacion === "anulado" ? "1 0.88 0.9" : "0.99 0.93 0.8"), TC(M + 6, t + 15, d.anulacion === "anulado" ? "DOCUMENTO ANULADO" : "ANULACION PENDIENTE", 10, d.anulacion === "anulado" ? ROJO : AMBAR)); t += 30;
    if (d.fechaAnulacion && d.anulacion === "anulado") { c.push(T(M, t + 4, `Anulado el ${d.fechaAnulacion}${modo === "oficial" ? "" : modo === "prueba" ? " (prueba TEST)" : " (simulación)"}`, 8, true, 0.3)); t += 14; } }
  lineas(d.empresa, S(34), 10, true, 0, 13); lineas(`NIT ${d.nit}`, N); lineas(oficial ? "Documento tributario electrónico" : `Borrador ${d.numeroBorrador}`, N, 8, true); lineas(`Fecha: ${d.fecha}`, N);
  lineas(`Estado: ${d.estado}`, N);
  if (d.tipo && d.tipo.codigo !== "FACT") {
    lineas(d.tipo.titulo.toUpperCase(), N, 9, true);
    if (d.tipo.origen) { lineas(`Referencia: ${d.tipo.origen.tipo} serie ${d.tipo.origen.serie} no. ${d.tipo.origen.numero} (${d.tipo.origen.fecha})`, S(40), 7, false, 0.3, 9); if (d.tipo.origen.motivo) lineas(`Motivo: ${d.tipo.origen.motivo}`, S(40), 7, false, 0.3, 9); }
    if (d.tipo.tipoRecibo) lineas(`Recibo ${d.tipo.tipoRecibo}: NO es una factura`, S(40), 7, true, 0.3, 9);
    if (d.tipo.enPruebas) lineas("EN PRUEBAS · no certificable", S(40), 7, true, 0.3, 9);
  }
  if (d.serie || d.numero) lineas(`Serie ${d.serie ?? "-"} · Número ${d.numero ?? "-"}`, N);
  if (d.autorizacion) lineas(`${ROT_AUT(modo, sim)}: ${d.autorizacion}`, S(36), 7, false, 0.3, 9);
  t += 2; c.push(L(M, X2, t, 0.6)); t += 8;
  lineas("Receptor", N, 7, true, 0.4, 9); lineas(d.receptor, N, 8, true); lineas(d.receptorId, N);
  t += 2; c.push(L(M, X2, t, 0.6)); t += 10;
  for (const l of d.lineas.slice(0, 200)) {
    lineas(l.descripcion, NL, 8, true);
    const izq = `${l.cantidad.replace(/\.?0+$/, "") || "0"} x ${q(l.precio)}`;
    if (M + 6 + ancho(izq, 8) + ancho(q(l.neto), 8) + 10 > X2) { c.push(T(M + 6, t + 8, izq, 8), TD(X2, t + 20, q(l.neto), 8, true)); t += 26; }   // no cabe en una línea (58 mm o importes grandes): el neto baja a la derecha, sin encimarse
    else { c.push(T(M + 6, t + 8, izq, 8), TD(X2, t + 8, q(l.neto), 8, true)); t += 14; }
  }
  t += 0; c.push(L(M, X2, t, 0.6)); t += 10;
  const fila = (et: string, v: string, neg = false) => { c.push(T(M, t + 9, et, neg ? 9 : 8, neg), TD(X2, t + 9, v, neg ? 9 : 8, neg)); t += neg ? 15 : 12; };
  fila("Subtotal", q(d.subtotal)); fila("Descuentos", q(d.descuento));
  if (oficial && !d.fiscal) { fila("Impuestos", q(d.impuestos ?? "0")); fila("Total", q(d.total!), true); } else if (d.fiscal) { for (const x of d.fiscal.impuestos) fila(x.nombre, q(a2(x.monto))); fila("TOTAL", q(a2(d.fiscal.total)), true); } else if (d.iva) { if (!d.sinIva) { fila(d.exento ? "Monto exento" : "Base gravable", q(d.iva.gravable)); fila(d.exento ? "IVA (exento)" : "IVA 12 % (incluido)", q(d.iva.iva)); } fila("TOTAL", q(d.iva.total), true); } else fila("Base imponible", q(d.base), true);
  t += 4;
  const centro = (txt: string, tam: number, neg = false, gris = 0) => { c.push(T(Math.max(M, (W - txt.length * tam * 0.5) / 2), t + tam, txt, tam, neg, gris)); t += tam + 3; };
  const qrTicket = () => {   // grande y centrado al final, fácil de escanear (pedido de Carlos, 7-dic-2026): ~85 % del ancho útil, hasta 140 pt (≈ 49 mm)
    t += 10; const lado = Math.min(140, (W - 2 * M) * 0.85), g0 = qrCmd(d.qr!, 0, 0, lado, true), x = (W - g0.lado) / 2, g = qrCmd(d.qr!, x, t, lado, true);
    c.push(g.cmd); t += g.lado + 8; centro("Verifica en el portal de la SAT", chico ? 7.5 : 8.5, true); if (modo === "prueba") centro("(en PRUEBAS no lo encuentra)", chico ? 6.5 : 7, false, 0.4); t += 2; };
  if (oficial && !d.fiscal && d.qr) qrTicket();
  if (d.fiscal) { for (const x of d.fiscal.frases) lineas(x, S(50), 7, true, 0.3, 9); for (const a of d.fiscal.abonos ?? []) lineas(`Abono ${a.numero}: ${q(a.monto)} · vence ${a.vencimiento.split("-").reverse().join("/")}`, S(50), 7, false, 0.3, 9);
    lineas(modo === "prueba" ? "Importes y frases del documento certificado en el ambiente de PRUEBAS." : "Importes y frases del documento certificado.", S(50), 7, false, 0.35, 9); if (modo === "prueba") lineas("NO tiene valor fiscal.", S(50), 7, false, 0.35, 9); t += 2;
    if (oficial) { lineas(PIE_OFICIAL, S(54), 6.5, false, 0.45, 8); if (d.certificador) lineas(certificadorTxt(d.certificador), S(54), 6.5, false, 0.45, 8); }
    else lineas("Representación generada por NEXA de un documento certificado en PRUEBAS. Sin valor fiscal. El PDF original está en el panel de Digifact.", S(54), 6.5, false, 0.45, 8);
    if (d.qr) qrTicket();
    if (!oficial) { t += 4; c.push(R(M, t, W - 2 * M, 16, "1 0.93 0.75"), T(M + 6, t + 11, "SIN VALOR FISCAL", 8.5, true, 0.3)); t += 16; } }
  else if (!oficial) { for (const x of d.exento ?? []) lineas(x, S(50), 7, true, 0.3, 9); lineas(d.iva ? (modo === "prueba" ? `Importes de ${d.exento ? "un documento certificado" : "una factura certificada"} en el ambiente de PRUEBAS.` : "IVA 12 % incluido en el precio (estimado). El importe definitivo lo fija el certificador.") : "Impuestos y total: pendientes (régimen fiscal sin verificar).", S(50), 7, false, 0.35, 9); lineas("NO es una factura ni un DTE.", S(50), 7, false, 0.35, 9); t += 2;
    lineas(modo === "simulado" ? "Generado por NEXA FEL en modo demostración. Sin firma electrónica, sin autorización de SAT, sin certificador. No lo uses como comprobante." : "Representación generada por NEXA de un documento certificado en PRUEBAS. Sin valor fiscal. El PDF original está en el panel de Digifact.", S(54), 6.5, false, 0.45, 8);
    t += 4; c.push(R(M, t, W - 2 * M, 16, "1 0.93 0.75"), T(M + 6, t + 11, "SIN VALOR FISCAL", 8.5, true, 0.3)); t += 16; }
  t += 10;
  return ensamblar(W, Math.ceil(t), c);
}

/** IVA 12 % INCLUIDO en el precio a partir de los netos de cada línea (texto decimal): misma política y redondeo que el documento enviado a Digifact (por línea, 6 decimales, mitad hacia arriba). Los importes salen a 2 decimales. */
export function ivaIncluidoPdf(netos: string[]): { gravable: string; iva: string; total: string } {
  const micro = (t: string) => { const [e, dd = ""] = String(t).split("."); return BigInt(e || "0") * 1_000_000n + BigInt(dd.padEnd(6, "0").slice(0, 6)); };
  const cent = (m: bigint) => { const c = (m + 5_000n) / 10_000n; return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`; };
  let total = 0n, iva = 0n; for (const n of netos) { const m = micro(n); total += m; iva += (m * 12n + 56n) / 112n; }
  return { gravable: cent(total - iva), iva: cent(iva), total: cent(total) };
}

// ───────── Total en letras (quetzales) ─────────
const UNI = ["", "UN", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE", "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE", "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE", "VEINTE",
  "VEINTIÚN", "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO", "VEINTICINCO", "VEINTISÉIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
const DEC = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const CEN = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS"];
function menorMil(n: number): string {
  if (n === 0) return ""; if (n === 100) return "CIEN";
  const c = Math.floor(n / 100), r = n % 100, d = Math.floor(r / 10), u = r % 10;
  const resto = r < 30 ? UNI[r] : DEC[d] + (u ? " Y " + UNI[u] : "");
  return [CEN[c], resto].filter(Boolean).join(" ");
}
export function enLetras(n: number): string {
  if (n === 0) return "CERO";
  const mill = Math.floor(n / 1e6), miles = Math.floor((n % 1e6) / 1000), resto = n % 1000, p: string[] = [];
  if (mill) p.push(mill === 1 ? "UN MILLÓN" : `${enLetras(mill)} MILLONES`);
  if (miles) p.push(miles === 1 ? "MIL" : `${menorMil(miles)} MIL`);
  if (resto) p.push(menorMil(resto));
  return p.join(" ");
}
/** «UN QUETZAL CON 00/100», «MIL QUINIENTOS VEINTICINCO QUETZALES CON 00/100». */
export function totalEnLetras(total: string): string {
  const [e, dd = ""] = a2(total).split("."); const n = Number(e), cents = (dd + "00").slice(0, 2);
  return `${enLetras(n)}${n >= 1e6 && n % 1e6 === 0 ? " DE" : ""} ${n === 1 ? "QUETZAL" : "QUETZALES"} CON ${cents}/100`;
}

/** Anchos reales de Helvetica y Helvetica-Bold (WinAnsi, códigos 32–255, en milésimas de em; medidos con las métricas estándar de las fuentes base del PDF). */
const ANCHO_HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const ANCHO_HELV_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];
const anchoF = (t: string, tam: number, neg = false) => { const a = neg ? ANCHO_HELV_B : ANCHO_HELV; let w = 0; for (const ch of t) { const c = ch.codePointAt(0)!; w += c >= 32 && c < 256 ? a[c - 32] : 556; } return (w * tam) / 1000; };
const TDF = (xd: number, top: number, t: string, tam = 10, neg = false, gris = 0): Cmd => T(Math.max(0, xd - anchoF(t, tam, neg)), top, t, tam, neg, gris);   // alineado a la derecha con el ancho real
// ───────── Representación OFICIAL · diseño «H · Corporativa» ─────────
const OSCURO = "0.114 0.114 0.122", AZUL = "0 0.443 0.89", GRIS_F = "0.96 0.96 0.97";
const fechaHora = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(iso ?? ""); return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}:${m[5]}${m[6] ? ":" + m[6] : ""}` : ""}` : iso ?? ""; };

// ───────── Ticket OFICIAL · estilo «Centrado» del catálogo, a juego con «H · Corporativa» ─────────
// Solo negro (térmica): nombre comercial arriba, datos fiscales del XML certificado, QR grande, certificador y «Procesado por» con el logotipo OFICIAL de Nexa (Carlos, 11-dic-2026).
/** Franja «Procesado por [logo] Nexa · ¿Te gusta esta factura? Pide Nexa para tu negocio · Tel. 4226 5795», centrada en `cx(W)` a la altura media `ym`. */
const LEMA_NEXA = "¿Te gusta esta factura? Pide Nexa para tu negocio", TEL_NEXA = "Tel. 4226 5795";
function franjaNexa(cx: (W: number) => number, ym: number, lg: number, tam: number, W: number): Cmd[] {
  const p1 = "Procesado por", p2 = "Nexa", p3 = `·  ${LEMA_NEXA}  ·`, p4 = TEL_NEXA, sep = 5;
  const a1 = anchoF(p1, tam), a2 = anchoF(p2, tam + 3, true), a3 = anchoF(p3, tam), a4 = anchoF(p4, tam, true), tot = a1 + sep + lg + 4 + a2 + sep + a3 + sep + a4;
  let x = cx(W) - tot / 2; const yb = ym + tam * 0.36, out: Cmd[] = [];
  out.push(T(x, yb, p1, tam, false, 0.35)); x += a1 + sep; out.push(IMG(0, x, ym - lg / 2, lg)); x += lg + 4; out.push(TC(x, ym + (tam + 3) * 0.36, p2, tam + 3, AZUL)); x += a2 + sep;
  out.push(T(x, yb, p3, tam, false, 0.2)); x += a3 + sep; out.push(TC(x, yb, p4, tam, AZUL)); return out;
}

// ───────── Formato de factura POR EMPRESA (Carlos, 11-dic-2026: «Ajustes › Formato de factura», «autorizo todo») ─────────
// Cada empresa elige estilo de carta (A–L, también en media carta), estilo de ticket (1–6), color, logotipo sí/no, papel por defecto y el formato que se envía.
// Lo fiscal NO cambia con el estilo: serie, autorización, impuestos, frases, QR y certificador salen siempre del XML certificado.
export type EstiloCarta = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J" | "K" | "L";
export type EstiloTicket = "1" | "2" | "3" | "4" | "5" | "6";
export const ESTILOS_CARTA: readonly EstiloCarta[] = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
export const ESTILOS_TICKET: readonly EstiloTicket[] = ["1", "2", "3", "4", "5", "6"];
export type PapelFactura = "carta" | "mediacarta" | "ticket" | "ticket58";
export interface FormatoFactura { carta: EstiloCarta; ticket: EstiloTicket; color: string; bn: boolean; sinLogo: boolean; papel: PapelFactura; envio: "carta" | "ticket" }
/** Lo de siempre: «H · Corporativa» (elegido por Carlos el 8-dic), ticket «1 · Centrado», azul Nexa, carta. */
export const FORMATO_POR_DEFECTO: FormatoFactura = { carta: "H", ticket: "1", color: "#0071E3", bn: false, sinLogo: false, papel: "carta", envio: "carta" };
/** Valida lo guardado (o lo que manda la pantalla): lo que no es válido toma el valor por defecto. Nunca lanza. */
export function normalizarFormato(x: unknown): FormatoFactura {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>, D = FORMATO_POR_DEFECTO;
  return {
    carta: ESTILOS_CARTA.includes(o.carta as EstiloCarta) ? o.carta as EstiloCarta : D.carta,
    ticket: ESTILOS_TICKET.includes(String(o.ticket) as EstiloTicket) ? String(o.ticket) as EstiloTicket : D.ticket,
    color: typeof o.color === "string" && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color.toUpperCase() : D.color,
    bn: o.bn === true, sinLogo: o.sinLogo === true || o.sin_logo === true,
    papel: (["carta", "mediacarta", "ticket", "ticket58"] as const).includes(o.papel as PapelFactura) ? o.papel as PapelFactura : D.papel,
    envio: o.envio === "ticket" ? "ticket" : "carta",
  };
}
/** Ancho, alto y componentes de un JPEG (marcador SOF). Solo JPEG de 1 (gris) o 3 (RGB) componentes; lo demás (CMYK, PNG…) no se dibuja. */
export function infoJpeg(b: Uint8Array): { w: number; h: number; gris: boolean } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1], largo = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { const h = (b[i + 5] << 8) | b[i + 6], w = (b[i + 7] << 8) | b[i + 8], n = b[i + 9]; return w > 0 && h > 0 && (n === 1 || n === 3) ? { w, h, gris: n === 1 } : null; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    i += 2 + largo;
  }
  return null;
}
const rgbDe = (hex: string): number[] => { const n = parseInt(hex.replace("#", ""), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const rgbT = (a: number[]) => a.map((v) => v.toFixed(3)).join(" ");
const BLANCO = "1 1 1";
/** Texto en color, normal o negrita. */
const TX = (x: number, top: number, t: string, tam: number, neg: boolean, rgb: string): Cmd => (H) => `q BT /${neg ? "F2" : "F1"} ${tam} Tf ${rgb} rg 1 0 0 1 ${x.toFixed(2)} ${(H - top).toFixed(2)} Tm (${latin1(t.slice(0, 110))}) Tj ET Q`;
const TXD = (xd: number, top: number, t: string, tam: number, neg: boolean, rgb: string): Cmd => TX(Math.max(0, xd - anchoF(t, tam, neg)), top, t, tam, neg, rgb);
const TXC = (cx: number, top: number, t: string, tam: number, neg: boolean, rgb: string): Cmd => TX(Math.max(0, cx - anchoF(t, tam, neg) / 2), top, t, tam, neg, rgb);
/** Rectángulo solo con borde. */
const RS = (x: number, top: number, w: number, h: number, rgb: string, g = 0.8): Cmd => (H) => `q ${rgb} RG ${g} w ${x.toFixed(2)} ${(H - top - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S Q`;
const rutaRedonda = (x: number, y: number, w: number, h: number, r: number) => { const c = r * 0.4477, x1 = x + w, y1 = y + h, f = (n: number) => n.toFixed(2);
  return `${f(x + r)} ${f(y)} m ${f(x1 - r)} ${f(y)} l ${f(x1 - c)} ${f(y)} ${f(x1)} ${f(y + c)} ${f(x1)} ${f(y + r)} c ${f(x1)} ${f(y1 - r)} l ${f(x1)} ${f(y1 - c)} ${f(x1 - c)} ${f(y1)} ${f(x1 - r)} ${f(y1)} c ${f(x + r)} ${f(y1)} l ${f(x + c)} ${f(y1)} ${f(x)} ${f(y1 - c)} ${f(x)} ${f(y1 - r)} c ${f(x)} ${f(y + r)} l ${f(x)} ${f(y + c)} ${f(x + c)} ${f(y)} ${f(x + r)} ${f(y)} c`; };
/** Rectángulo redondeado relleno. */
const RR = (x: number, top: number, w: number, h: number, r: number, rgb: string): Cmd => (H) => `q ${rgb} rg ${rutaRedonda(x, H - top - h, w, h, Math.min(r, h / 2, w / 2))} f Q`;
/** Polígono relleno (puntos [x, top]). */
const POL = (pts: [number, number][], rgb: string): Cmd => (H) => `q ${rgb} rg ${pts.map(([x, t], i) => `${x.toFixed(2)} ${(H - t).toFixed(2)} ${i ? "l" : "m"}`).join(" ")} h f Q`;
/** Línea en color o punteada. */
const LC = (x1: number, x2: number, top: number, g: number, rgb: string, punteada = false): Cmd => (H) => `q ${punteada ? "[3 3] 0 d " : ""}${rgb} RG ${g} w ${x1.toFixed(2)} ${(H - top).toFixed(2)} m ${x2.toFixed(2)} ${(H - top).toFixed(2)} l S Q`;
/** Imagen /Im{k} de w×h (esquina superior izquierda), sin recorte: el logotipo del cliente. */
const IMGR = (k: number, x: number, top: number, w: number, h: number): Cmd => (H) => `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(H - top - h).toFixed(2)} cm /Im${k} Do Q`;
const tituloTotal = (d: DatosPdf) => d.tipo?.origen ? "Total del crédito" : d.tipo?.tipoRecibo ? "Total recibido" : "Total a pagar";
const sinCeros = (c: string) => c.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") || "0";
const miles = (t: string) => a2(t).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Logotipo del cliente para el PDF (JPEG válido y la empresa no pidió «sin logotipo»), como imagen /Im1. */
function logoCliente(d: DatosPdf, est: FormatoFactura): ImagenJpeg | null {
  if (est.sinLogo || !d.logo) return null; const i = infoJpeg(d.logo); return i ? { ancho: i.w, alto: i.h, gris: i.gris, datos: d.logo } : null;
}

function cartaEstilo(d: DatosPdf, dim: { w: number; h: number }, est: FormatoFactura): Uint8Array {
  if (est.carta === "K" && dim.h > 500 && dim.w === CARTA.w) { const k = originalYCopia(d, est); if (k) return k; }
  const r = cartaPaginas(d, dim, est); return ensamblarN(r.W, r.H, r.paginas, r.imgs);
}
function cartaPaginas(d: DatosPdf, dim: { w: number; h: number }, est: FormatoFactura): { W: number; H: number; paginas: Cmd[][]; imgs: ImagenJpeg[] } {
  const W = dim.w, H = dim.h, mc = H < 500, s = mc ? 0.54 : 1, f = (n: number) => Math.round(n * s * 10) / 10, st = est.carta === "K" ? "H" : est.carta;
  const ACC = est.bn ? [0.114, 0.114, 0.122] : rgbDe(est.color), A = rgbT(ACC), AL = rgbT(ACC.map((v) => v * 0.1 + 0.9)), NEGRO = "0.114 0.114 0.122";
  const LAT = st === "D" ? (mc ? 128 : 160) : 0, X0 = st === "D" ? LAT + 22 : 40, X1 = W - (st === "D" ? 32 : 40), AN = X1 - X0;
  const lg = logoCliente(d, est), imgs: ImagenJpeg[] = [LOGO_NEXA_COLOR, ...(lg ? [lg] : [])];
  const x = d.xml, fiscal = d.fiscal!, titulo = (d.tipo?.titulo ?? "Factura").toUpperCase(), comercial = (x?.comercial || d.empresa).slice(0, 60);
  const paginas: Cmd[][] = []; let c: Cmd[] = []; paginas.push(c);
  const ajJ = st === "J" ? 12 : 0;   // el marco deja menos alto útil abajo
  const V = mc ? { paso: 9, lim: 112 + ajJ, tot: 96 + ajJ, pie: 96 + ajJ, qr: 46, cont: 56 } : { paso: 10, lim: 184 + ajJ, tot: 164 + ajJ, pie: 154 + ajJ, qr: 78, cont: 86 };
  /** Logotipo del cliente dentro de maxW × maxH; sin logotipo, el nombre comercial en negrita. Devuelve el ancho usado. */
  const logoONombre = (x0: number, top: number, maxW: number, maxH: number, rgb = NEGRO, centrado = false): number => {
    if (lg) { const k = Math.min(maxW / lg.ancho, maxH / lg.alto), w = lg.ancho * k, h = lg.alto * k; c.push(IMGR(1, centrado ? x0 - w / 2 : x0, top + (maxH - h) / 2, w, h)); return w; }
    const tam = Math.max(9, Math.min(maxH * 0.42, 17 * (mc ? 0.8 : 1), maxW / Math.max(1, anchoF(comercial, 1, true))));
    c.push(centrado ? TXC(x0, top + maxH / 2 + tam * 0.36, comercial, tam, true, rgb) : TX(x0, top + maxH / 2 + tam * 0.36, comercial, tam, true, rgb)); return Math.min(maxW, anchoF(comercial, tam, true));
  };
  const tamTitulo = (max: number, ancho: number) => Math.min(max, ancho / Math.max(1, anchoF(titulo, 1, true)));
  const serieNo = `Serie ${d.serie} · No. ${d.numero}`;
  /** Columna lateral de color (estilo D), en todas las hojas: emisor y datos del documento. */
  const lateral = () => {
    c.push(R(0, 0, LAT, H, A)); const xl = 16, wl = LAT - 30, ch = Math.floor(wl / (mc ? 3.4 : 3.9)); let y = mc ? 18 : 30;
    if (lg) { const k = Math.min(wl / lg.ancho, (mc ? 34 : 52) / lg.alto), w = lg.ancho * k, h = lg.alto * k; c.push(RR(xl - 4, y - 4, w + 8, h + 8, 6, BLANCO), IMGR(1, xl, y, w, h)); y += h + (mc ? 14 : 22); }
    const lin = (t: string, tam: number, neg = false, paso = tam + 2.5) => { for (const sl of envolver(t, Math.floor(ch * 8 / tam))) { c.push(TX(xl, y + tam, sl, tam, neg, BLANCO)); y += paso; } };
    lin(comercial, mc ? 8 : 10, true); if (!mc) { lin(d.empresa, 7); lin(`NIT ${d.nit}`, 7); lin(`Establecimiento ${x?.establecimiento || "1"}${x?.direccion ? ` · ${x.direccion}` : ""}`, 6.5); } else lin(`NIT ${d.nit}`, 6.5);
    y += mc ? 4 : 10; c.push(LC(xl, LAT - 14, y, 0.5, BLANCO)); y += mc ? 6 : 12;
    lin(titulo, mc ? 9 : 12, true); lin("Documento Tributario Electrónico", mc ? 5.5 : 6.5); y += mc ? 2 : 6;
    const par = (k: string, v: string) => { lin(k, mc ? 5.5 : 6.5); lin(v, mc ? 7 : 8.5, true); y += mc ? 1 : 3; };
    par("Serie", String(d.serie)); par("Número DTE", String(d.numero)); par("Autorización", String(d.autorizacion));
    if (!mc) { par("Emisión", fechaHora(x?.fechaEmision || d.fecha)); if (d.certificador?.fecha) par("Certificación", fechaHora(d.certificador.fecha)); par("Moneda", x?.moneda || "GTQ"); }
  };
  /** Encabezado del estilo; devuelve dónde empiezan las columnas. En las hojas de continuación, uno breve igual para todos. */
  const encabezado = (cont: boolean): number => {
    if (d.anulacion) c.push(TC(d.anulacion === "anulado" ? 70 : 60, d.anulacion === "anulado" ? (mc ? 280 : 560) : (mc ? 270 : 540), d.anulacion === "anulado" ? "ANULADO" : "ANULACION PENDIENTE", d.anulacion === "anulado" ? (mc ? 60 : 96) : (mc ? 30 : 44), d.anulacion === "anulado" ? ROJO_CLARO : AMBAR_CLARO, 28));
    if (st === "J") c.push(RS(18, 18, W - 36, H - 36, A, 1.4));
    if (st === "D") lateral();
    if (cont) { c.push(TX(X0, f(40), `${comercial} · ${titulo} · ${serieNo} (continuación)`.slice(0, 100), 8.5, true, NEGRO), LC(X0, X1, f(50), 1.2, A)); return V.cont; }
    switch (st) {
      case "A": { logoONombre(X0, f(34), 220, f(48)); const bw = 230, bx = X1 - bw, bt = f(32), bh = f(74);
        c.push(R(bx, bt, bw, f(22), A), TX(bx + 10, bt + f(15), titulo.slice(0, 30), mc ? 8 : 11, true, BLANCO), RS(bx, bt, bw, bh, A, 1));
        c.push(T(bx + 10, bt + f(36), "Serie", 7, false, 0.45), TDF(bx + bw - 10, bt + f(36), String(d.serie), mc ? 7.5 : 9, true), T(bx + 10, bt + f(50), "Número DTE", 7, false, 0.45), TDF(bx + bw - 10, bt + f(50), String(d.numero), mc ? 7.5 : 9, true), T(bx + 10, bt + f(65), "Documento Tributario Electrónico · FEL", mc ? 5.5 : 6.5, false, 0.45));
        return f(122); }
      case "B": { logoONombre(X0, f(36), 220, f(42)); c.push(TXD(X1, f(64), titulo.charAt(0) + titulo.slice(1).toLowerCase(), tamTitulo(mc ? 18 : 28, 260), false, A));
        c.push(TDF(X1, f(80), serieNo, 8, true), TDF(X1, f(91), `Documento Tributario Electrónico · ${x?.moneda || "GTQ"}`, 7, false, 0.45), L(X0, X1, f(100), 0.5, 0.82)); return f(114); }
      case "C": { c.push(R(0, 0, W, f(100), A));
        if (lg) { const k = Math.min(160 / lg.ancho, f(52) / lg.alto), w = lg.ancho * k, h = lg.alto * k; c.push(RR(X0, f(24), w + 16, h + 16, 8, BLANCO), IMGR(1, X0 + 8, f(24) + 8, w, h)); }
        else c.push(TX(X0, f(58), comercial.slice(0, 40), Math.min(mc ? 12 : 18, 250 / Math.max(1, anchoF(comercial.slice(0, 40), 1, true))), true, BLANCO));
        c.push(TXD(X1, f(46), titulo, tamTitulo(mc ? 14 : 22, 270), true, BLANCO), TXD(X1, f(62), "Documento Tributario Electrónico · FEL", mc ? 6 : 8, false, BLANCO), TXD(X1, f(80), serieNo, mc ? 7 : 9.5, true, BLANCO));
        return f(120); }
      case "D": return f(38);
      case "E": { const t0 = f(34), h0 = f(74), w1 = 150, w3 = 180, w2 = AN - w1 - w3;
        c.push(RS(X0, t0, w1, h0, NEGRO, 0.8), RS(X0 + w1, t0, w2, h0, NEGRO, 0.8), RS(X0 + w1 + w2, t0, w3, h0, NEGRO, 0.8));
        logoONombre(X0 + w1 / 2, t0 + 6, w1 - 16, h0 - 12, NEGRO, true);
        let y = t0 + f(18); for (const [t, neg, tam] of [[comercial, true, 10], [d.empresa, false, 7.5], [`NIT ${d.nit}`, false, 7.5], [`Establecimiento ${x?.establecimiento || "1"}${x?.direccion ? ` · ${x.direccion}` : ""}`, false, 6.5]] as [string, boolean, number][]) { for (const sl of envolver(t, Math.floor((w2 - 16) / (tam * 0.5))).slice(0, mc ? 1 : 2)) { c.push(T(X0 + w1 + 8, y, sl, mc ? tam * 0.8 : tam, neg)); y += mc ? 8 : tam + 3; } }
        const xc = X0 + w1 + w2 + w3 / 2; c.push(TXC(xc, t0 + f(26), titulo, tamTitulo(mc ? 10 : 14, w3 - 16), true, A), TXC(xc, t0 + f(42), "Documento Tributario Electrónico", mc ? 5.5 : 6.5, false, NEGRO), TXC(xc, t0 + f(58), serieNo, mc ? 6.5 : 8, true, NEGRO));
        return f(124); }
      case "F": { logoONombre(X0, f(34), 220, f(48)); const bw = 220, bx = X1 - bw, bt = f(28), bh = f(88);
        c.push(RR(bx, bt, bw, bh, 10, A), TX(bx + 14, bt + f(20), tituloTotal(d), mc ? 6.5 : 8, false, BLANCO), TX(bx + 14, bt + f(48), q(a2(fiscal.total)), mc ? 15 : 24, true, BLANCO));
        c.push(TX(bx + 14, bt + f(66), `${titulo} · ${serieNo}`.slice(0, 52), mc ? 6 : 7.5, true, BLANCO), TX(bx + 14, bt + f(78), "Documento Tributario Electrónico", mc ? 5.5 : 6.5, false, BLANCO));
        return f(134); }
      case "G": { const cx = W / 2; let y = f(26);
        if (lg && mc) { logoONombre(cx, y - 6, 200, f(46), NEGRO, true); y += f(40); }   // media carta: solo el logotipo (el nombre va en «Emisor»)
        else if (lg) { logoONombre(cx, y, 200, f(42), NEGRO, true); y += f(56); c.push(TXC(cx, y, comercial, 12, true, NEGRO)); }
        else { y += f(16); c.push(TXC(cx, y, comercial, Math.min(mc ? 12 : 18, 400 / Math.max(1, anchoF(comercial, 1, true))), true, NEGRO)); }
        y += f(10); c.push(LC(cx - 30, cx + 30, y, 1.2, A)); y += f(20);
        c.push(TXC(cx, y, titulo, tamTitulo(mc ? 11 : 16, 300), true, A)); y += f(14);
        c.push(TXC(cx, y, `${serieNo} · Documento Tributario Electrónico · ${x?.moneda || "GTQ"}`, mc ? 6.5 : 7.5, false, NEGRO));
        return y + f(16); }
      case "I": { c.push(POL([[W - 300, 0], [W, 0], [W, f(124)], [W - 220, f(124)]], A)); logoONombre(X0, f(34), 220, f(48));
        c.push(TXD(W - 28, f(40), titulo, tamTitulo(mc ? 12 : 17, 190), true, BLANCO), TXD(W - 28, f(54), "Documento Tributario Electrónico", mc ? 5.5 : 7, false, BLANCO), TXD(W - 28, f(72), `Serie ${d.serie}`, mc ? 7 : 9, true, BLANCO), TXD(W - 28, f(86), `No. ${d.numero}`, mc ? 7 : 9, true, BLANCO));
        return f(136); }
      case "J": { logoONombre(X0 + 4, f(36), 220, f(46)); const pw = Math.min(200, anchoF(titulo, mc ? 8 : 10, true) + 36), px = X1 - pw;
        c.push(RR(px, f(36), pw, f(24), f(12), A), TXC(px + pw / 2, f(36) + f(16), titulo, mc ? 8 : 10, true, BLANCO));
        c.push(TDF(X1, f(76), `Serie ${d.serie}`, mc ? 7 : 9, true), TDF(X1, f(88), `No. ${d.numero}`, mc ? 7 : 9, true), TDF(X1, f(99), "Documento Tributario Electrónico", mc ? 5.5 : 6.5, false, 0.45));
        return f(118); }
      case "L": { logoONombre(X0, f(32), 220, f(44)); const tag = `${titulo} · DTE`, tw = anchoF(tag, mc ? 7 : 8.5, true) + 20;
        c.push(RR(X1 - tw, f(36), tw, f(20), f(10), AL), TXC(X1 - tw / 2, f(36) + f(13.5), tag, mc ? 7 : 8.5, true, A));
        const yn = mc ? 88 : 96;   // media carta: la fila del número más pegada al encabezado
        c.push(T(X0, f(yn), `Serie ${d.serie} · Número`, 7, false, 0.45), TX(X0, f(yn + 34), String(d.numero), mc ? 18 : 34, true, A));
        const xr = X1 - 170; c.push(T(xr, f(yn), "Emisión", 6.5, false, 0.45), T(xr, f(yn + 12), fechaHora(x?.fechaEmision || d.fecha), mc ? 7 : 8.5, true));
        if (d.certificador?.fecha) c.push(T(xr, f(yn + 26), "Certificación", 6.5, false, 0.45), T(xr, f(yn + 38), fechaHora(d.certificador.fecha), mc ? 7 : 8.5, true));
        return f(yn + (mc ? 48 : 54)); }
      default: {   // H · Corporativa
        const ancho = lg ? logoONombre(X0, f(30), 200, f(46)) : 0;
        if (!lg) { const tc = Math.min(15, (AN - 300) / anchoF(comercial.slice(0, 48), 1, true)); c.push(T(X0, mc ? 38 : 66, comercial.slice(0, 48), tc, true)); } void ancho;
        c.push(TDF(X1, f(62), titulo, mc ? Math.min(tamTitulo(20, 280), 16) : tamTitulo(20, 280), true), TDF(X1, f(76), serieNo, 8.5, true), TDF(X1, f(87), "Documento Tributario Electrónico", 7.5, false, 0.4));
        c.push(R(X0, f(94), AN * 0.72, 4, NEGRO), R(X0 + AN * 0.72, f(94), AN * 0.28, 4, A));
        return f(112);
      }
    }
  };
  let t = encabezado(false);
  // columnas: emisor, receptor, fechas (cada estilo quita lo que ya mostró arriba)
  const filasEmisor: [string, boolean][] = [[comercial, true], [d.empresa, false], [`NIT ${d.nit}`, false], [`Establecimiento ${x?.establecimiento || "1"}${x?.direccion ? ` · ${x.direccion}` : ""}`, false]];
  const filasReceptor: [string, boolean][] = [[d.receptor, true], [d.receptorId, false], ...(x?.receptorDireccion ? [[x.receptorDireccion, false] as [string, boolean]] : [])];
  const filasFechas: [string, boolean][] = [[`Emisión ${fechaHora(x?.fechaEmision || d.fecha)}`, false], ...(d.certificador?.fecha ? [[`Certificación ${fechaHora(d.certificador.fecha)}`, false] as [string, boolean]] : []), [`Moneda ${x?.moneda || "GTQ"}`, false]];
  const cols: [string, [string, boolean][]][] = st === "D" ? [["Receptor", filasReceptor]] : st === "E" ? [["Receptor", filasReceptor], ["Fechas y moneda", filasFechas]] : st === "L" ? [["Emisor", filasEmisor], ["Receptor", filasReceptor], ["Moneda", [[x?.moneda || "GTQ", false]]]] : [["Emisor", filasEmisor], ["Receptor", filasReceptor], ["Fechas y moneda", filasFechas]];
  const nC = 3, colW = (AN - 18 * (nC - 1)) / nC, chars = Math.floor(colW / 4.1);
  const yCol = t; let yMax = t;
  cols.forEach(([rot, filas], k) => { const cx = X0 + k * (colW + 18);
    if (st === "B" || st === "G") c.push(T(cx, t + 4, rot, 6.5, false, 0.45)); else c.push(LC(cx, cx + colW, t, st === "E" ? 0.8 : 0.8, st === "H" ? NEGRO : A), T(cx, t + 10, rot, 6.5, false, 0.45));
    let y = t + 21; for (const [tx, neg] of filas) for (const sl of envolver(tx, chars)) { c.push(T(cx, y, sl, 7.5, neg)); y += V.paso; } yMax = Math.max(yMax, y); });
  if (st === "E") c.push(RS(X0, yCol - 6, AN, yMax - yCol + 6, NEGRO, 0.6));
  t = yMax + 8;
  if (st !== "D") { c.push(T(X0, t, "Autorización", 6.5, false, 0.45), T(X0, t + 11, String(d.autorizacion), 8.5, true)); }
  if (d.tipo?.origen) { const xo = st === "D" ? X0 : X0 + colW + 18 + colW / 2; c.push(T(xo, t, "Documento que se ajusta", 6.5, false, 0.45), T(xo, t + 11, `${d.tipo.origen.tipo} · Serie ${d.tipo.origen.serie} · No. ${d.tipo.origen.numero} · ${d.tipo.origen.fecha}`.slice(0, 80), 7.5, true)); if (d.tipo.origen.motivo) c.push(T(xo, t + 21, `Motivo: ${d.tipo.origen.motivo}`.slice(0, 70), 7.5)); }
  t += st === "D" && !d.tipo?.origen ? 4 : (mc ? 26 : 32);
  // tabla de ítems (columnas proporcionales al ancho útil)
  const CC = { cant: X0 + 20, desc: X0 + 34, bs: X0 + AN * 0.6, pu: X0 + AN * 0.752, des: X0 + AN * 0.868, tot: X1 - 6 }, chDesc = Math.floor(58 * AN / 532);
  const tabla = st === "H" ? "oscuro" : st === "B" || st === "G" || st === "L" ? "linea" : st === "E" ? "bordes" : st === "D" || st === "J" ? "suave" : "acento";
  const cabTabla = () => {
    const rot: [number, string, boolean][] = [[CC.cant, "Cant.", true], [CC.desc, "Descripción", false], [CC.bs - 6, "B/S", false], [CC.pu, "P. unitario", true], [CC.des, "Descuento", true], [CC.tot, "Total", true]];
    const rgb = tabla === "oscuro" || tabla === "acento" ? BLANCO : tabla === "suave" || tabla === "linea" ? A : NEGRO;
    if (tabla === "oscuro") c.push(R(X0, t, AN, 16, NEGRO)); else if (tabla === "acento") c.push(R(X0, t, AN, 16, A)); else if (tabla === "suave") c.push(R(X0, t, AN, 16, AL)); else if (tabla === "bordes") c.push(R(X0, t, AN, 16, GRIS_F), RS(X0, t, AN, 16, NEGRO, 0.6)); else c.push(LC(X0, X1, t + 16, 1, A));
    for (const [xx, tx, der] of rot) c.push(der ? TXD(xx, t + 11, tx, 7, true, rgb) : TX(xx, t + 11, tx, 7, true, rgb));
    t += 16;
  };
  cabTabla();
  const limite = H - V.lim;
  d.lineas.forEach((l, k) => {
    const partes = envolver(l.descripcion, chDesc), alto = Math.max(1, partes.length) * 10 + (mc ? 5 : 9);
    if (t + alto > limite) { c = []; paginas.push(c); t = encabezado(true); cabTabla(); }
    if (k % 2 === 1 && (tabla === "oscuro" || tabla === "acento")) c.push(R(X0, t, AN, alto, GRIS_F));
    if (k % 2 === 1 && tabla === "suave") c.push(R(X0, t, AN, alto, AL));
    const yb = t + (mc ? 10 : 12); c.push(TDF(CC.cant, yb, sinCeros(l.cantidad), 8));
    partes.forEach((sl, j) => c.push(T(CC.desc, yb + j * 10, sl, 8)));
    c.push(T(CC.bs, yb, (l.bs ?? "").slice(0, 1), 8), TDF(CC.pu, yb, miles(l.precio), 8), TDF(CC.des, yb, a2(l.descuento ?? "0"), 8), TDF(CC.tot, yb, miles(l.neto), 8));
    t += alto;
    if (tabla === "linea" || tabla === "bordes") c.push(L(X0, X1, t, 0.4, tabla === "bordes" ? 0.55 : 0.85));
  });
  c.push(L(X0, X1, t, 0.5, 0.75));
  const altoTotales = mc ? 16 + (2 + fiscal.impuestos.length) * 12 + 22 : 40 + fiscal.impuestos.length * 14 + 30, altoFrases = mc ? 24 + fiscal.frases.length * 18 : 30 + fiscal.frases.length * 22;
  if (t + Math.max(altoTotales, altoFrases) + (mc ? 4 : 20) > H - V.tot) { c = []; paginas.push(c); t = encabezado(true); }
  // izquierda: total en letras y frases (texto oficial del catálogo SAT); derecha: importes del XML
  const yIni = t + (mc ? 14 : 18); let yi = yIni; const chL = Math.floor(60 * AN / 532);
  c.push(T(X0, yi, "Total en letras", 6.5, false, 0.45)); yi += 10;
  for (const sl of envolver(totalEnLetras(fiscal.total), chL)) { c.push(T(X0, yi, sl, 7.5, true)); yi += 10; }
  if (fiscal.frases.length) { yi += 8; c.push(T(X0, yi, "Frases", 6.5, false, 0.45)); yi += 10; for (const fr of fiscal.frases) for (const sl of envolver(fr, chL + 4)) { c.push(T(X0, yi, sl, 7.5)); yi += 10; } }
  for (const ab of fiscal.abonos ?? []) { c.push(T(X0, yi, `Abono ${ab.numero}: ${q(ab.monto)} · vence ${ab.vencimiento.split("-").reverse().join("/")}`, 7.5)); yi += 10; }
  const XR = X0 + AN * 0.62; let yr = yIni;
  const fila = (et: string, v: string) => { c.push(T(XR, yr, et, 8), TDF(X1, yr, v, 8)); yr += mc ? 12 : 14; };
  fila("Subtotal", q(a2(d.subtotal))); fila("Descuentos", q(a2(d.descuento)));
  for (const im of fiscal.impuestos) fila(im.nombre === "IVA" ? "IVA 12 % (incluido)" : im.nombre.slice(0, 22), q(a2(im.monto)));
  const total = st === "B" || st === "G" || st === "L" ? "linea" : st === "E" ? "bordes" : "caja";
  if (total === "caja") c.push(R(XR - 6, yr - 4, X1 - XR + 6, 20, A), T(XR, yr + 10, "TOTAL", 9, true, 1), TDF(X1 - 6, yr + 10, q(a2(fiscal.total)), 9, true, 1));
  else if (total === "bordes") c.push(RS(XR - 6, yr - 4, X1 - XR + 6, 20, NEGRO, 1), T(XR, yr + 10, "TOTAL", 9, true), TDF(X1 - 6, yr + 10, q(a2(fiscal.total)), 9, true));
  else c.push(LC(XR - 6, X1, yr - 2, 1.2, A), TX(XR, yr + 12, "TOTAL", 9.5, true, A), TXD(X1, yr + 12, q(a2(fiscal.total)), mc ? 11 : 13, true, A));
  // pie: QR del verificador de la SAT y SOLO los datos del certificador (serie, número, autorización y fechas ya están arriba)
  const pieTop = H - V.pie, lado = V.qr, ap = mc ? 7 : 8;
  const pie: Cmd[] = [st === "E" ? RS(X0, pieTop, AN, lado + 2 * ap, NEGRO, 0.8) : st === "B" || st === "G" ? LC(X0, X1, pieTop, st === "G" ? 1.2 : 0.5, st === "G" ? A : "0.8 0.8 0.8") : R(X0, pieTop, AN, lado + 2 * ap, GRIS_F)];
  if (d.qr) pie.push(qrCmd(d.qr, X0 + 10, pieTop + ap, lado, false).cmd);
  const tx = X0 + (d.qr ? lado + 24 : 12); let yp = pieTop + (mc ? 20 : 34);
  if (d.certificador) { pie.push(T(tx, yp, `Certificador: ${d.certificador.nombre}${d.certificador.nit ? ` · NIT ${d.certificador.nit}` : ""}`.slice(0, 80), mc ? 7.5 : 8.5, true)); yp += mc ? 12 : 14; }
  if (d.qr) { pie.push(T(tx, yp, "Verifica este documento escaneando el código QR en el portal de la SAT.", 6, false, 0.45)); yp += 9; }
  pie.push(T(tx, yp, MARCA ? "Representación de un documento certificado en el ambiente de PRUEBAS (Digifact TEST). Sin valor fiscal." : "Representación impresa de un Documento Tributario Electrónico (FEL) certificado.", 6, false, 0.45));
  // franja final de Nexa (opción 3 + teléfono, destacada)
  const fTop = pieTop + lado + 2 * ap + (mc ? 4 : 8), lgN = mc ? 16 : 24, ym = fTop + (mc ? 3 : 6) + lgN / 2;
  pie.push(L(X0, X1, fTop, 0.5, 0.8), ...franjaNexa(() => (X0 + X1) / 2, ym, lgN, st === "D" ? (mc ? 6.5 : 8) : (mc ? 7.5 : 9), W));
  const n = paginas.length, num = (k: number): Cmd => (h) => (st === "C" || st === "I" ? TXD(X1, mc ? 10 : 14, `Hoja ${k + 1} de ${n}`, mc ? 6 : 7, false, BLANCO) : TDF(X1, mc ? 12 : 16, `Hoja ${k + 1} de ${n}`, mc ? 6 : 7, false, 0.45))(h);
  return { W, H, paginas: paginas.map((cm, k) => [...(MARCA ? marcaCarta(W, H, mc) : []), ...cm, ...(k === n - 1 ? pie : []), ...(n > 1 ? [num(k)] : [])]), imgs };
}

/** «K · Original y copia»: en una hoja carta, dos medias cartas iguales (ORIGINAL arriba, COPIA abajo) con línea de corte. Si el documento no cabe en media hoja, null (se usa el diseño normal). */
function originalYCopia(d: DatosPdf, est: FormatoFactura): Uint8Array | null {
  const m = cartaPaginas(d, MEDIA_CARTA, est); if (m.paginas.length !== 1) return null;
  const W = CARTA.w, Hm = MEDIA_CARTA.h, mitad = m.paginas[0];
  const arriba: Cmd[] = mitad.map((cm) => () => cm(CARTA.h));   // misma coordenada «desde arriba» con la altura de la hoja: mitad superior
  const abajo: Cmd[] = mitad.map((cm) => () => cm(Hm));          // con la altura de media hoja: mitad inferior
  const rot = (top: number, t: string): Cmd => (H) => TXD(W - 40, top, t, 6.5, true, "0.55 0.55 0.55")(H);
  return ensamblarN(W, CARTA.h, [[...arriba, ...abajo, LC(20, W - 20, Hm, 0.6, "0.6 0.6 0.6", true), rot(10, "ORIGINAL"), rot(Hm + 10, "COPIA")]], m.imgs);
}

// ───────── Ticket OFICIAL por estilo (1 Centrado · 2 Compacto · 3 Contraste · 4 Recuadros · 5 Letra grande · 6 Izquierda). Solo negro (térmica). ─────────
function ticketEstilo(d: DatosPdf, W: number, est: FormatoFactura): Uint8Array {
  const st = est.ticket, M = W < 200 ? 6 : 8, X2 = W - M, U = X2 - M, chico = W < 200, c: Cmd[] = [], x = d.xml, fiscal = d.fiscal!;
  const titulo = (d.tipo?.titulo ?? "Factura").toUpperCase(), comercial = x?.comercial || d.empresa;
  const K = st === "5" ? 1.18 : st === "2" ? 0.94 : 1, izqTodo = st === "2" || st === "6", inv = st === "3", caja = st === "4", fina = st === "6" ? 0.3 : 0.6;
  const lgC = logoCliente(d, est), imgs: ImagenJpeg[] = [LOGO_NEXA_GRIS, ...(lgC ? [lgC] : [])];
  let t = 10, ini = 0;
  const n = (tam: number, neg = false) => Math.max(10, Math.floor((U - (caja ? 8 : 0)) / (tam * K * (neg ? 0.56 : 0.52))));
  const MI = () => M + (caja ? 4 : 0);
  const centro = (txt: string, tam: number, neg = false, gris = 0, paso = tam + 2.5) => { tam *= K; paso *= K; for (const sl of envolver(txt, n(tam / K, neg))) { c.push(izqTodo ? T(MI(), t + tam, sl, tam, neg, gris) : T(Math.max(M, (W - anchoF(sl, tam, neg)) / 2), t + tam, sl, tam, neg, gris)); t += paso; } };
  const izq = (txt: string, tam: number, neg = false, gris = 0, paso = tam + 2.5) => { tam *= K; paso *= K; for (const sl of envolver(txt, n(tam / K, neg))) { c.push(T(MI(), t + tam, sl, tam, neg, gris)); t += paso; } };
  const kv = (k: string, v: string, tam = 7.5) => { tam *= K; c.push(T(MI(), t + tam, k, tam), TDF(X2 - (caja ? 4 : 0), t + tam, v, tam, true)); t += tam + 3; };
  const abrir = () => { if (caja) { ini = t; t += 5; } };
  const cerrar = () => { if (caja) { t += 3; c.push(((a, b) => (H: number) => `q 0 G 0.6 w ${M} ${(H - b).toFixed(2)} ${U} ${(b - a).toFixed(2)} re S Q`)(ini, t)); t += 6; } };
  const raya = () => { if (caja) return; t += 3; const y = t; c.push(st === "6" ? L(M, X2, y, fina, 0) : (H: number) => `q [2 2] 0 d 0 G ${fina} w ${M} ${(H - y).toFixed(2)} m ${X2} ${(H - y).toFixed(2)} l S Q`); t += 6; };
  /** Rótulo de sección en negro invertido (estilo 3). */
  const rotulo = (txt: string) => { if (!inv) return; const tam = 6.5 * K; c.push(R(MI(), t, anchoF(txt, tam, true) + 8, tam + 4, "0 0 0"), T(MI() + 4, t + tam + 1, txt, tam, true, 1)); t += tam + 7; };
  if (MARCA) { c.push(RS(M, t, U, 30, "0 0 0", 1.2), T(M + 6, t + 13, "DOCUMENTO DE PRUEBAS", chico ? 9 : 10, true), T(M + 6, t + 25, "AMBIENTE TEST · SIN VALOR FISCAL", chico ? 6.5 : 7.5, true, 0.3)); t += 38; }
  if (d.anulacion) { c.push(R(M, t, U, 20, "0 0 0"), T(M + 6, t + 14, d.anulacion === "anulado" ? "DOCUMENTO ANULADO" : "ANULACION PENDIENTE", 9.5, true, 1)); t += 24;
    if (d.fechaAnulacion && d.anulacion === "anulado") { centro(`Anulado el ${d.fechaAnulacion}`, 7.5, true); t += 2; } }
  // encabezado: logotipo del cliente (si hay) y emisor
  if (st === "2" && lgC) { const lh = 34 * K, lw = Math.min(U * 0.4, (lh * lgC.ancho) / lgC.alto), h2 = (lw * lgC.alto) / lgC.ancho; c.push(IMGR(1, M, t, lw, h2)); const t0 = t, xm = M + lw + 6; const nn = Math.floor((X2 - xm) / (8 * K * 0.56));
    let y = t0; for (const sl of envolver(comercial, nn).slice(0, 2)) { c.push(T(xm, y + 9 * K, sl, 9 * K, true)); y += 11 * K; } c.push(T(xm, y + 7 * K, `NIT ${d.nit}`, 7 * K)); y += 10 * K; t = Math.max(t0 + h2, y) + 4; if (d.empresa && d.empresa !== comercial) izq(d.empresa, 7); }
  else { if (lgC) { const lw = Math.min(U * (chico ? 0.6 : 0.55), 150), lh = (lw * lgC.alto) / lgC.ancho, lh2 = Math.min(lh, 60), lw2 = (lh2 * lgC.ancho) / lgC.alto; c.push(IMGR(1, izqTodo ? M : (W - lw2) / 2, t, lw2, lh2)); t += lh2 + 6; }
    centro(comercial, chico ? 10 : 11.5, true, 0, chico ? 12 : 13.5); if (d.empresa && d.empresa !== comercial) centro(d.empresa, 7.5); centro(`NIT ${d.nit}`, 7.5); }
  centro(`Establecimiento ${x?.establecimiento || "1"}${x?.direccion ? ` · ${x.direccion}` : ""}`, 6.5, false, 0.2);
  raya(); abrir();
  if (inv) { const tam = (chico ? 10.5 : 12) * K; c.push(R(M, t, U, tam + 8, "0 0 0"), T(Math.max(M + 4, (W - anchoF(titulo, tam, true)) / 2), t + tam + 2, titulo, tam, true, 1)); t += tam + 11; }
  else centro(titulo, chico ? 10.5 : 12, true, 0, chico ? 13 : 14.5);
  centro("Documento Tributario Electrónico", 6.5, false, 0.2); t += 3;
  kv("Serie", String(d.serie)); kv("Número", String(d.numero));
  izq("Autorización", 7.5); izq(String(d.autorizacion), chico ? 6.5 : 7, true, 0, chico ? 8.5 : 9);
  kv("Emisión", fechaHora(x?.fechaEmision || d.fecha)); if (d.certificador?.fecha) kv("Certificación", fechaHora(d.certificador.fecha)); kv("Moneda", x?.moneda || "GTQ");
  cerrar(); raya(); abrir(); rotulo("RECEPTOR");
  izq(d.receptor, 8, true); izq(d.receptorId, 7.5); if (x?.receptorDireccion) izq(x.receptorDireccion, 7);
  if (d.tipo?.origen) { t += 2; izq(`Ajusta a: ${d.tipo.origen.tipo} · Serie ${d.tipo.origen.serie} · No. ${d.tipo.origen.numero} (${d.tipo.origen.fecha})`, 7, true); if (d.tipo.origen.motivo) izq(`Motivo: ${d.tipo.origen.motivo}`, 7); }
  cerrar(); raya(); abrir(); rotulo("DETALLE");
  for (const l of d.lineas.slice(0, 200)) {
    const tam = 7.5 * K, iz = `${sinCeros(l.cantidad)} x ${q(a2(l.precio))}${l.bs ? ` · ${l.bs.slice(0, 1)}` : ""}`, nt = q(a2(l.neto));
    if (st === "2") { const dsc = envolver(l.descripcion, n(7.5, true) - 12); c.push(T(MI(), t + tam, dsc[0], tam, true), TDF(X2 - (caja ? 4 : 0), t + tam, nt, tam, true)); t += tam + 2.5; for (const sl of dsc.slice(1)) { c.push(T(MI(), t + tam, sl, tam, true)); t += tam + 2.5; } c.push(T(MI(), t + 6.5 * K, iz, 6.5 * K, false, 0.25)); t += 6.5 * K + 4; continue; }
    izq(l.descripcion, 7.5, true);
    if (MI() + ancho(iz, tam) + ancho(nt, tam) + 12 > X2) { c.push(T(MI(), t + tam, iz, tam), TDF(X2 - (caja ? 4 : 0), t + tam * 2.4, nt, tam, true)); t += tam * 3; }
    else { c.push(T(MI(), t + tam, iz, tam), TDF(X2 - (caja ? 4 : 0), t + tam, nt, tam, true)); t += tam + 4.5; }
  }
  cerrar(); raya(); abrir();
  kv("Subtotal", q(a2(d.subtotal))); kv("Descuentos", q(a2(d.descuento)));
  for (const im of fiscal.impuestos) kv(im.nombre === "IVA" ? "IVA 12 % (incluido)" : im.nombre.slice(0, 24), q(a2(im.monto)));
  const tt = (chico ? 11 : 13) * K;
  if (inv) { t += 2; c.push(R(M, t, U, tt + 8, "0 0 0"), T(M + 5, t + tt + 2, "TOTAL", tt, true, 1), TDF(X2 - 5, t + tt + 2, q(a2(fiscal.total)), tt, true, 1)); t += tt + 13; }
  else { t += 2; c.push(L(MI(), X2 - (caja ? 4 : 0), t, st === "6" ? 0.8 : 1.6, 0)); t += 3; c.push(T(MI(), t + tt, "TOTAL", tt, true), TDF(X2 - (caja ? 4 : 0), t + tt, q(a2(fiscal.total)), tt, true)); t += tt + 5; c.push(L(MI(), X2 - (caja ? 4 : 0), t, st === "6" ? 0.8 : 1.6, 0)); t += 5; }
  izq(totalEnLetras(fiscal.total), 6.5, false, 0.2);
  for (const ab of fiscal.abonos ?? []) izq(`Abono ${ab.numero}: ${q(ab.monto)} · vence ${ab.vencimiento.split("-").reverse().join("/")}`, 7);
  cerrar();
  if (fiscal.frases.length) { raya(); abrir(); for (const fr of fiscal.frases) centro(fr, 7, true); cerrar(); }
  if (d.qr) { t += 8; const lado = Math.min(140, U * (st === "2" ? 0.7 : 0.85)), g0 = qrCmd(d.qr, 0, 0, lado, true), g = qrCmd(d.qr, izqTodo ? M : (W - g0.lado) / 2, t, lado, true); c.push(g.cmd); t += g.lado + 6; centro("Verifica este documento en el portal de la SAT", chico ? 6.5 : 7.5, true); }
  raya();
  centro(MARCA ? "Representación de un documento certificado en el ambiente de PRUEBAS. Sin valor fiscal." : "Representación impresa de un Documento Tributario Electrónico (FEL) certificado.", 6.2, false, 0.25);
  if (d.certificador) { t += 1; centro(`Certificador: ${d.certificador.nombre}`, 7, true); if (d.certificador.nit) centro(`NIT ${d.certificador.nit}`, 7); }
  // «Procesado por» + logotipo oficial de Nexa, invitación y teléfono
  t += 6; const lg = (chico ? 14 : 16) * K, a1 = anchoF("Procesado por", 7 * K), a2n = anchoF("Nexa", 9.5 * K, true), tot = a1 + 5 + lg + 4 + a2n, x0 = izqTodo ? M : (W - tot) / 2;
  c.push(T(x0, t + lg / 2 + 2.5 * K, "Procesado por", 7 * K, false, 0.25), IMG(0, x0 + a1 + 5, t, lg), T(x0 + a1 + 5 + lg + 4, t + lg / 2 + 3.4 * K, "Nexa", 9.5 * K, true)); t += lg + 6;
  centro("¿Te gusta esta factura?", chico ? 7 : 7.5); centro("Pide Nexa para tu negocio", chico ? 7 : 7.5); centro(TEL_NEXA, chico ? 8.5 : 9.5, true); t += 8;
  return ensamblar(W, Math.ceil(t), c, [], imgs);
}

// ───────── Hotel, Pisos y Restaurantes: el estilo de la empresa para un documento certificado en PRUEBAS (Digifact TEST) ─────────
let MARCA = false;   // true solo mientras pdfEstilo arma un documento de pruebas
/** Marca de agua de pruebas en cada hoja de carta (detrás del contenido): nunca se confunde con un documento con valor fiscal. */
function marcaCarta(W: number, H: number, mc: boolean): Cmd[] {
  const tam = mc ? 30 : 46, k = 0.7071, gris = "0.9 0.9 0.9";
  const t1 = "DOCUMENTO DE PRUEBAS", t2 = "SIN VALOR FISCAL", a1 = anchoF(t1, tam, true), a2 = anchoF(t2, tam * 0.7, true);
  const cy = H / 2, cx = W / 2;
  return [TC(cx - (a1 / 2) * k, cy + (a1 / 2) * k, t1, tam, gris, 45), TC(cx - (a2 / 2) * k + tam * 0.9 * k, cy + (a2 / 2) * k + tam * 0.9 * k, t2, tam * 0.7, gris, 45)];
}
/** PDF con el formato de la empresa (Ajustes › Formato de factura) de un documento certificado en el ambiente de PRUEBAS. Necesita serie, número, autorización e importes; si falta algo, lanza. */
export function pdfEstilo(d: DatosPdf): Uint8Array {
  if (!d.serie || !d.numero || !d.autorizacion || !d.fiscal) throw new Error("El formato de la empresa solo se usa con un documento certificado (serie, número, autorización e importes).");
  const f = d.formato ?? "carta", est = normalizarFormato(d.estilo);
  MARCA = true;
  try {
    if (f === "carta" || f === "a4" || f === "mediacarta") return cartaEstilo(d, f === "a4" ? A4 : f === "mediacarta" ? MEDIA_CARTA : CARTA, est);
    return ticketEstilo(d, f === "ticket58" ? ANCHO_TICKET58 : ANCHO_TICKET, est);
  } finally { MARCA = false; }
}
