// Adaptado de NEXA FEL fel/demo-facturacion/src/pdf_demo.ts (commit 3c37db4, mismo diseño de carta y ticket 80/58 mm). Cambios para Hotel: «Reserva» en lugar de «Borrador», «NEXA Hotel» en lugar de «NEXA FEL» y logo del hotel (JPEG) en el encabezado.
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
  lineas: { descripcion: string; cantidad: string; precio: string; neto: string }[]; subtotal: string; descuento: string; base: string;
  formato?: FormatoPdf; modo?: ModoPdf; impuestos?: string; total?: string;
  /** Hotel: logo en el encabezado (JPEG, tamaño en píxeles para la proporción). */ logo?: { jpeg: Uint8Array; w: number; h: number };
  /** Formato de factura de la empresa (Ajustes › Formato de factura, guardado en config.datos.formato_factura). Con él, un documento certificado sale con el estilo elegido (pdf_estilos.ts); sin él, el diseño de siempre. */ estilo?: Partial<FormatoFactura>;
  /** Solo vista de demostración o prueba: IVA 12 % INCLUIDO en el precio (estimado, misma política que el documento enviado a Digifact). Si falta, se indica que los impuestos están pendientes. */ iva?: { gravable: string; iva: string; total: string; /** v731 · TURISMO HOSPEDAJE certificado (solo Hotel) */ turismo?: string };
  /** Marca de anulación: «anulado» (hecho confirmado, definitivo) o «solicitada» (pendiente de conciliar). `fechaAnulacion` ya viene formateada dd/mm/aaaa. */
  anulacion?: "anulado" | "solicitada"; fechaAnulacion?: string;
  /** Tipo de documento (catálogo central). Sin él se rotula «Factura» como siempre. `enPruebas`: el tipo se puede elaborar y ver, pero NO se certifica todavía. */
  tipo?: { codigo: string; titulo: string; enPruebas?: boolean;
    /** Solo notas: referencia al documento certificado de origen (copiada por la base) y motivo del ajuste. */ origen?: { serie: string; numero: string; fecha: string; tipo: string; motivo?: string };
    /** Solo recibos. */ tipoRecibo?: string } }

export const ANCHO_TICKET = 226;   // 80 mm ≈ 226,8 pt
export const ANCHO_TICKET58 = 164.4;   // 58 mm ≈ 164,4 pt
export const CARTA = { w: 612, h: 792 };
export const A4 = { w: 595, h: 842 };
const latin1 = (s: string) => { let o = ""; for (const ch of s) { const c = ch.codePointAt(0)!; const b = c < 256 ? c : 63; o += b === 40 || b === 41 || b === 92 ? "\\" + String.fromCharCode(b) : b < 32 || b > 126 ? `\\${b.toString(8).padStart(3, "0")}` : ch; } return o; };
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

import { LOGO_NEXA_COLOR, LOGO_NEXA_GRIS, type ImagenJpeg } from "./logo_nexa.ts";
import { pdfEstilo, type FormatoFactura } from "./pdf_estilos.ts";
export { normalizarFormato, FORMATO_POR_DEFECTO, type FormatoFactura } from "./pdf_estilos.ts";
let LOGO: DatosPdf["logo"];   // logo del documento en curso (lo fija pdfDemo)
/** Dibuja el logo: x y top en puntos, ancho w; la altura sale de la proporción. */
const IMG = (x: number, top: number, w: number, h: number): Cmd => (H) => `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(H - top - h).toFixed(2)} cm /Im1 Do Q`;
/** Logotipo OFICIAL de Nexa (/Im2), recortado con esquinas redondeadas como el ícono de la marca (Carlos, 11-dic-2026). */
const IMG_NEXA = (x: number, top: number, lado: number): Cmd => (H) => { const y = H - top - lado, r = lado * 0.22, c = r * 0.4477, x1 = x + lado, y1 = y + lado, f = (n: number) => n.toFixed(2);
  return `q ${f(x + r)} ${f(y)} m ${f(x1 - r)} ${f(y)} l ${f(x1 - c)} ${f(y)} ${f(x1)} ${f(y + c)} ${f(x1)} ${f(y + r)} c ${f(x1)} ${f(y1 - r)} l ${f(x1)} ${f(y1 - c)} ${f(x1 - c)} ${f(y1)} ${f(x1 - r)} ${f(y1)} c ${f(x + r)} ${f(y1)} l ${f(x + c)} ${f(y1)} ${f(x)} ${f(y1 - c)} ${f(x)} ${f(y1 - r)} c ${f(x)} ${f(y + r)} l ${f(x)} ${f(y + c)} ${f(x + c)} ${f(y)} ${f(x + r)} ${f(y)} c W n ${f(lado)} 0 0 ${f(lado)} ${f(x)} ${f(y)} cm /Im2 Do Q`; };
/** Franja de Nexa al pie (opción 3 elegida por Carlos el 11-dic-2026): «Procesado por [logo] Nexa · ¿Te gusta esta factura? Pide Nexa para tu negocio · Tel. 4226 5795». */
export const LEMA_NEXA = "¿Te gusta esta factura? Pide Nexa para tu negocio", TEL_NEXA = "Tel. 4226 5795";
const ANCHO_HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const ANCHO_HELV_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,556,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];
const anchoTxt = (t: string, tam: number, neg = false) => { const a = neg ? ANCHO_HELV_B : ANCHO_HELV; let w = 0; for (const ch of t) { const c = ch.codePointAt(0)!; w += c >= 32 && c < 256 ? a[c - 32] : 556; } return (w * tam) / 1000; };   // ancho real (Helvetica, WinAnsi)
const AZUL_NEXA = "0 0.443 0.89";   // «Nexa» y el teléfono en azul para que la franja destaque (Carlos, 11-dic-2026)
function franjaNexa(cx: number, top: number, lg: number, tam: number): Cmd[] {
  const p1 = "Procesado por", p2 = "Nexa", p3 = `·  ${LEMA_NEXA}  ·`, sep = 5, a1 = anchoTxt(p1, tam), a2 = anchoTxt(p2, tam + 3, true), a3 = anchoTxt(p3, tam), a4 = anchoTxt(TEL_NEXA, tam, true);
  let x = cx - (a1 + sep + lg + 4 + a2 + sep + a3 + sep + a4) / 2; const ym = top + lg / 2, yb = ym + tam * 0.36, out: Cmd[] = [];
  out.push(T(x, yb, p1, tam, false, 0.35)); x += a1 + sep; out.push(IMG_NEXA(x, top, lg)); x += lg + 4; out.push(TC(x, ym + (tam + 3) * 0.36, p2, tam + 3, AZUL_NEXA)); x += a2 + sep;
  out.push(T(x, yb, p3, tam, false, 0.2)); x += a3 + sep; out.push(TC(x, yb, TEL_NEXA, tam, AZUL_NEXA)); return out;
}
function ensamblar(W: number, H: number, cmds: Cmd[], pie: Cmd[] = [], nexa?: ImagenJpeg): Uint8Array { return ensamblarN(W, H, [[...cmds, ...pie]], nexa); }
/** PDF de una o varias páginas del mismo tamaño (objetos: 1 catálogo, 2 páginas, 3 y 4 fuentes; luego, por página, su objeto y su contenido). */
function ensamblarN(W: number, H: number, paginas: Cmd[][], nexa?: ImagenJpeg): Uint8Array {
  const n = paginas.length, objs: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${paginas.map((_, k) => `${5 + 2 * k} 0 R`).join(" ")}] /Count ${n} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
  paginas.forEach((cmds, k) => { const cont = cmds.map((c) => c(H)).join("\n");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${LOGO || nexa ? ` /XObject <<${LOGO ? ` /Im1 ${5 + 2 * n} 0 R` : ""}${nexa ? ` /Im2 ${5 + 2 * n + (LOGO ? 1 : 0)} 0 R` : ""} >>` : ""} >> /Contents ${6 + 2 * k} 0 R >>`, `<< /Length ${cont.length} >>\nstream\n${cont}\nendstream`); });
  if (LOGO) { let bin = ""; for (let i = 0; i < LOGO.jpeg.length; i += 0x8000) bin += String.fromCharCode(...LOGO.jpeg.subarray(i, i + 0x8000));
    objs.push(`<< /Type /XObject /Subtype /Image /Width ${LOGO.w} /Height ${LOGO.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${LOGO.jpeg.length} >>\nstream\n${bin}\nendstream`); }
  if (nexa) { let bin = ""; for (let i = 0; i < nexa.datos.length; i++) bin += String.fromCharCode(nexa.datos[i]);
    objs.push(`<< /Type /XObject /Subtype /Image /Width ${nexa.ancho} /Height ${nexa.alto} /ColorSpace /${nexa.gris ? "DeviceGray" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${nexa.datos.length} >>\nstream\n${bin}\nendstream`); }
  let out = "%PDF-1.4\n"; const pos: number[] = [];
  objs.forEach((o, i) => { pos.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0) & 255);
}

function rotulos(d: DatosPdf) {
  const modo = d.modo ?? "simulado", sim = String(d.autorizacion ?? "").toUpperCase().startsWith("SIM-");
  if (modo === "oficial") {
    if (!d.serie || !d.numero || !d.autorizacion || !d.total) throw new Error("Un documento oficial necesita serie, número, autorización e importes del certificador: no se genera ninguno.");
    if (sim) throw new Error("Una autorización simulada (SIM-) nunca puede presentarse como oficial.");
  }
  return { modo, sim };
}

export function pdfDemo(d: DatosPdf): Uint8Array {
  const { modo, sim } = rotulos(d);
  const f = d.formato ?? "carta";
  if (!FORMATOS_PDF.includes(f)) throw new Error(`Formato de PDF no válido: ${f}`);
  if ((d.estilo || f === "mediacarta") && modo === "prueba" && d.serie && d.numero && d.autorizacion) return conEstilo(d, f);   // media carta solo existe en los estilos (sin formato guardado: «H · Corporativa»)
  if (f === "mediacarta") throw new Error("La media carta solo se genera para un documento certificado.");
  LOGO = d.logo;
  try { return f === "ticket" ? ticket(d, modo, sim, ANCHO_TICKET) : f === "ticket58" ? ticket(d, modo, sim, ANCHO_TICKET58) : carta(d, modo, sim, f === "a4" ? A4 : CARTA); } finally { LOGO = undefined; }
}

const BANDA: Record<ModoPdf, string> = { simulado: "DOCUMENTO NO FISCAL · DEMOSTRACIÓN · SIN VALOR FISCAL", prueba: "DOCUMENTO DE PRUEBAS (TEST) · SIN VALOR FISCAL", oficial: "" };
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
    c.push(TC(48, 168, d.anulacion === "anulado" ? `DOCUMENTO ANULADO${d.fechaAnulacion ? ` el ${d.fechaAnulacion}` : ""} (${modo === "prueba" ? "prueba TEST" : "simulación"})` : "ANULACIÓN SOLICITADA · pendiente de conciliar", 10, d.anulacion === "anulado" ? ROJO : AMBAR));
  }
  const xe = LOGO ? 48 + Math.min(150, (44 * LOGO.w) / LOGO.h) + 12 : 48;   // con logo: logo a la izquierda (44 pt de alto) y el emisor a su lado
  if (LOGO) c.push(IMG(48, 58, Math.min(150, (44 * LOGO.w) / LOGO.h), Math.min(150, (44 * LOGO.w) / LOGO.h) * LOGO.h / LOGO.w));
  c.push(T(xe, 77, d.empresa, 14, true), T(xe, 92, `NIT ${d.nit}`, 10), T(380, 77, oficial ? "Documento tributario electrónico" : `Reserva ${d.numeroBorrador}`, 10, true), T(380, 92, `Fecha: ${d.fecha}`, 10));
  c.push(T(48, 120, "Receptor", 9, true, 0.4), T(48, 134, d.receptor, 11, true), T(48, 148, d.receptorId, 10), T(380, 120, "Estado", 9, true, 0.4), T(380, 134, d.estado, 11, true));
  if (d.tipo && d.tipo.codigo !== "FACT") {   // tipo distinto de Factura: se rotula con claridad (nota, recibo) y, en una nota, la referencia al documento de origen
    c.push(T(380, 106, d.tipo.titulo.toUpperCase(), 10, true));
    if (d.tipo.origen) { c.push(T(48, 162, `Hace referencia a ${d.tipo.origen.tipo} · Serie ${d.tipo.origen.serie} · Número ${d.tipo.origen.numero} · ${d.tipo.origen.fecha}`, 8.5, true, 0.3)); if (d.tipo.origen.motivo) c.push(T(48, 174, `Motivo: ${d.tipo.origen.motivo}`, 8.5, false, 0.3)); }
    if (d.tipo.tipoRecibo) c.push(T(48, 162, `Recibo ${d.tipo.tipoRecibo} · este documento NO es una factura`, 8.5, true, 0.3));
    if (d.tipo.enPruebas) c.push(T(380, 162, "EN PRUEBAS · no certificable", 8.5, true, 0.3));
  }
  if (d.serie || d.numero) c.push(T(380, 148, `Serie ${d.serie ?? "-"} · Número ${d.numero ?? "-"}`, 10));
  if (d.autorizacion) c.push(T(380, 162, `${ROT_AUT(modo, sim)}: ${d.autorizacion.slice(0, 40)}`, 8, false, 0.3));
  let t = 206; c.push(L(40, 555, 188), T(48, 180, "Descripción", 9, true, 0.4), T(330, 180, "Cant.", 9, true, 0.4), TD(440, 180, "Precio", 9, true, 0.4), TD(555, 180, "Neto", 9, true, 0.4));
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
  if (t + 130 > H - 70) hojaNueva(false);   // los totales (y su nota) nunca se parten: si no caben, van completos a una hoja nueva
  t += 8; c.push(L(40, 555, t - 12));
  c.push(T(380, t + 4, "Subtotal", 10), TD(555, t + 4, q(d.subtotal), 10), T(380, t + 20, "Descuentos", 10), TD(555, t + 20, q(d.descuento), 10));
  if (oficial) c.push(T(380, t + 38, "Impuestos", 10), TD(555, t + 38, q(d.impuestos ?? "0"), 10), T(380, t + 56, "Total", 11, true), TD(555, t + 56, q(d.total!), 11, true));
  else if (d.iva) c.push(T(380, t + 38, "Base gravable", 10), TD(555, t + 38, q(d.iva.gravable), 10), T(380, t + 54, "IVA 12 % (incluido)", 10), TD(555, t + 54, q(d.iva.iva), 10), ...(d.iva.turismo ? [T(380, t + 70, "Turismo hospedaje", 10), TD(555, t + 70, q(d.iva.turismo), 10)] : []), T(380, t + (d.iva.turismo ? 88 : 72), "TOTAL", 11, true), TD(555, t + (d.iva.turismo ? 88 : 72), q(d.iva.total), 11, true), T(48, t + 92, modo === "prueba" ? "Importes de una factura certificada en el ambiente de PRUEBAS." : "IVA 12 % incluido en el precio (estimado). El importe definitivo lo fija el certificador.", 8.5, false, 0.35), T(48, t + 104, modo === "prueba" ? "Este documento NO tiene valor fiscal." : "Este documento NO es una factura ni un DTE.", 8.5, false, 0.35));
  else c.push(T(380, t + 38, "Base imponible", 11, true), TD(555, t + 38, q(d.base), 11, true), T(48, t + 64, "Impuestos y total: pendientes (régimen fiscal sin verificar). Este documento NO es una factura ni un DTE.", 8.5, false, 0.35));
  const textoPie = modo === "simulado" ? "Generado por NEXA Hotel en modo demostración. Sin firma electrónica, sin autorización de SAT, sin certificador. No lo uses como comprobante." : "Representación generada por NEXA Hotel de un documento certificado en el ambiente de PRUEBAS. Sin valor fiscal. El PDF original del certificador se descarga desde el panel de Digifact.";
  const pie: Cmd[] = oficial ? [] : envolver(textoPie, 100).map((x, k) => (h: number) => T(48, h - 64 + k * 11, x, 8, false, 0.45)(h));
  const n = paginas.length, num = (k: number): Cmd => (h) => T(W - 110, 16, `Hoja ${k + 1} de ${n}`, 8, false, 0.45)(h);   // arriba: el pie lleva la franja de Nexa
  const franja: Cmd[] = [L(40, W - 40, H - 42, 0.5, 0.8), ...franjaNexa(W / 2, H - 36, 22, 9)];
  return ensamblarN(W, H, paginas.map((cm, k) => [...cm, ...pie, ...(k === n - 1 ? franja : []), ...(n > 1 ? [num(k)] : [])]), LOGO_NEXA_COLOR);
}

function ticket(d: DatosPdf, modo: ModoPdf, sim: boolean, W: number): Uint8Array {
  const M = W < 200 ? 6 : 8, X2 = W - M, c: Cmd[] = [], oficial = modo === "oficial", K = (W - 2 * M) / 210, S = (n: number) => Math.max(12, Math.floor(n * K)), N = S(44), NL = S(38), chico = W < 200;   // K: proporción del ancho útil frente al de 80 mm (los caracteres por línea se reducen igual)   // N: caracteres por línea (tamaño 8); NL: para descripciones
  let t = 8;
  const lineas = (txt: string, n: number, tam = 8, neg = false, gris = 0, paso = tam + 3) => { for (const s of envolver(txt, n)) { c.push(T(M, t + tam, s, tam, neg, gris)); t += paso; } };
  if (!oficial) {
    c.push(R(M, t, W - 2 * M, 34, "1 0.93 0.75"), T(M + 6, t + 14, modo === "simulado" ? "DOCUMENTO NO FISCAL" : "DOCUMENTO DE PRUEBAS", 10, true, 0.3), T(M + 6, t + 27, modo === "simulado" ? "DEMOSTRACIÓN · SIN VALOR FISCAL" : "AMBIENTE TEST · SIN VALOR FISCAL", chico ? 6.5 : 7.5, true, 0.4)); t += 42;
  }
  if (d.anulacion) { c.push(R(M, t, W - 2 * M, 22, d.anulacion === "anulado" ? "1 0.88 0.9" : "0.99 0.93 0.8"), TC(M + 6, t + 15, d.anulacion === "anulado" ? "DOCUMENTO ANULADO" : "ANULACION PENDIENTE", 10, d.anulacion === "anulado" ? ROJO : AMBAR)); t += 30;
    if (d.fechaAnulacion && d.anulacion === "anulado") { c.push(T(M, t + 4, `Anulado el ${d.fechaAnulacion} (${modo === "prueba" ? "prueba TEST" : "simulación"})`, 8, true, 0.3)); t += 14; } }
  if (LOGO) { const lw = Math.min(W - 2 * M, chico ? 130 : 170), lh = (lw * LOGO.h) / LOGO.w; c.push(IMG((W - lw) / 2, t, lw, lh)); t += lh + 8; }
  lineas(d.empresa, S(34), 10, true, 0, 13); lineas(`NIT ${d.nit}`, N); lineas(oficial ? "Documento tributario electrónico" : `Reserva ${d.numeroBorrador}`, N, 8, true); lineas(`Fecha: ${d.fecha}`, N);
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
  if (oficial) { fila("Impuestos", q(d.impuestos ?? "0")); fila("Total", q(d.total!), true); } else if (d.iva) { fila("Base gravable", q(d.iva.gravable)); fila("IVA 12 % (incluido)", q(d.iva.iva)); if (d.iva.turismo) fila("Turismo hospedaje", q(d.iva.turismo)); fila("TOTAL", q(d.iva.total), true); } else fila("Base imponible", q(d.base), true);
  t += 4;
  if (!oficial) { lineas(d.iva ? (modo === "prueba" ? "Importes de una factura certificada en el ambiente de PRUEBAS." : "IVA 12 % incluido en el precio (estimado). El importe definitivo lo fija el certificador.") : "Impuestos y total: pendientes (régimen fiscal sin verificar).", S(50), 7, false, 0.35, 9); lineas("NO es una factura ni un DTE.", S(50), 7, false, 0.35, 9); t += 2;
    lineas(modo === "simulado" ? "Generado por NEXA Hotel en modo demostración. Sin firma electrónica, sin autorización de SAT, sin certificador. No lo uses como comprobante." : "Representación generada por NEXA de un documento certificado en PRUEBAS. Sin valor fiscal. El PDF original está en el panel de Digifact.", S(54), 6.5, false, 0.45, 8);
    t += 4; c.push(R(M, t, W - 2 * M, 16, "1 0.93 0.75"), T(M + 6, t + 11, "SIN VALOR FISCAL", 8.5, true, 0.3)); t += 16; }
  // franja de Nexa (opción 3, Carlos 11-dic-2026): logotipo oficial, invitación y teléfono, centrados
  t += 6; c.push(L(M, X2, t, 0.6, 0)); t += 8;
  const lg = chico ? 14 : 16, a1 = anchoTxt("Procesado por", 7), a2 = anchoTxt("Nexa", 9.5, true), x0 = (W - (a1 + 5 + lg + 4 + a2)) / 2;
  c.push(T(x0, t + lg / 2 + 2.5, "Procesado por", 7, false, 0.25), IMG_NEXA(x0 + a1 + 5, t, lg), T(x0 + a1 + 5 + lg + 4, t + lg / 2 + 3.4, "Nexa", 9.5, true)); t += lg + 6;
  const centro = (txt: string, tam: number, neg = false) => { c.push(T(Math.max(M, (W - anchoTxt(txt, tam, neg)) / 2), t + tam, txt, tam, neg)); t += tam + 3; };
  centro("¿Te gusta esta factura?", chico ? 7 : 7.5); centro("Pide Nexa para tu negocio", chico ? 7 : 7.5); centro(TEL_NEXA, chico ? 8.5 : 9.5, true);
  t += 10;
  return ensamblar(W, Math.ceil(t), c, [], LOGO_NEXA_GRIS);
}

/** IVA 12 % INCLUIDO en el precio a partir de los netos de cada línea (texto decimal): misma política y redondeo que el documento enviado a Digifact (por línea, 6 decimales, mitad hacia arriba). Los importes salen a 2 decimales. */
export function ivaIncluidoPdf(netos: string[]): { gravable: string; iva: string; total: string } {
  const micro = (t: string) => { const [e, dd = ""] = String(t).split("."); return BigInt(e || "0") * 1_000_000n + BigInt(dd.padEnd(6, "0").slice(0, 6)); };
  const cent = (m: bigint) => { const c = (m + 5_000n) / 10_000n; return `${c / 100n}.${String(c % 100n).padStart(2, "0")}`; };
  let total = 0n, iva = 0n; for (const n of netos) { const m = micro(n); total += m; iva += (m * 12n + 56n) / 112n; }
  return { gravable: cent(total - iva), iva: cent(iva), total: cent(total) };
}

/** Documento certificado en PRUEBAS con el estilo de la empresa: los mismos importes de siempre (IVA 12 % incluido, por línea) pasados al motor de estilos de NEXA FEL. */
function conEstilo(d: DatosPdf, f: FormatoPdf): Uint8Array {
  const iva: NonNullable<DatosPdf["iva"]> = d.iva ?? ivaIncluidoPdf(d.lineas.map((l) => l.neto)), fecha = (d.fecha || "").split("/").reverse().join("-");
  return pdfEstilo({ empresa: d.empresa, nit: d.nit, receptor: d.receptor, receptorId: d.receptorId, fecha: d.fecha, numeroBorrador: d.numeroBorrador, estado: d.estado, serie: d.serie, numero: d.numero, autorizacion: d.autorizacion,
    lineas: d.lineas, subtotal: d.subtotal, descuento: d.descuento, base: d.base, formato: f, modo: "prueba", estilo: d.estilo ?? {}, ...(d.logo ? { logo: d.logo.jpeg } : {}),
    fiscal: { impuestos: [{ nombre: "IVA", monto: iva.iva }, ...(iva.turismo ? [{ nombre: "TURISMO HOSPEDAJE", monto: iva.turismo }] : [])], total: iva.total, frases: [] },
    xml: { comercial: d.empresa, establecimiento: "1", direccion: "", receptorDireccion: "", fechaEmision: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : "", moneda: "GTQ" },
    certificador: { nombre: "Digifact (ambiente de PRUEBAS)", nit: "", fecha: "" },
    ...(d.anulacion ? { anulacion: d.anulacion, fechaAnulacion: d.fechaAnulacion } : {}), ...(d.tipo ? { tipo: d.tipo } : {}) });
}
