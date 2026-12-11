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
    if (f === "carta" || f === "a4" || f === "mediacarta") return cartaCorporativa(d, f === "a4" ? A4 : f === "mediacarta" ? MEDIA_CARTA : CARTA);
    return ticketCorporativo(d, f === "ticket58" ? ANCHO_TICKET58 : ANCHO_TICKET);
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
function cartaCorporativa(d: DatosPdf, dim: { w: number; h: number }): Uint8Array {
  const W = dim.w, H = dim.h, X0 = 40, X1 = W - 40, AN = X1 - X0, paginas: Cmd[][] = []; let c: Cmd[] = []; paginas.push(c);
  const x = d.xml, fiscal = d.fiscal!, titulo = (d.tipo?.titulo ?? "Factura").toUpperCase(), comercial = x?.comercial || d.empresa;
  // media carta (8.5 × 5.5 in): el mismo diseño con el encabezado y el pie más compactos; lo que no cabe pasa a otra media hoja, nunca se corta
  const mc = H < 500, V = mc ? { nom: 38, tit: 36, ser: 48, dte: 58, bar: 64, col: 74, cont: 74, paso: 9, lim: 112, tot: 96, pie: 92, qr: 50 } : { nom: 66, tit: 62, ser: 76, dte: 87, bar: 94, col: 112, cont: 112, paso: 10, lim: 172, tot: 152, pie: 142, qr: 78 };
  const encabezado = (cont: boolean) => {
    if (d.anulacion) c.push(TC(d.anulacion === "anulado" ? 70 : 60, d.anulacion === "anulado" ? 560 : 540, d.anulacion === "anulado" ? "ANULADO" : "ANULACION PENDIENTE", d.anulacion === "anulado" ? 96 : 44, d.anulacion === "anulado" ? ROJO_CLARO : AMBAR_CLARO, 28));
    const tc = Math.min(15, (AN - 300) / anchoF(comercial.slice(0, 48), 1, true)); c.push(T(X0, V.nom, comercial.slice(0, 48), tc, true));   // sin logotipo: el nombre comercial ocupa su lugar
    const tt = Math.min(20, 280 / anchoF(titulo, 1, true)); c.push(TDF(X1, V.tit, titulo, mc ? Math.min(tt, 16) : tt, true));
    c.push(TDF(X1, V.ser, `Serie ${d.serie} · No. ${d.numero}${cont ? " (continuación)" : ""}`, 8.5, true), TDF(X1, V.dte, "Documento Tributario Electrónico", 7.5, false, 0.4));
    c.push(R(X0, V.bar, AN * 0.72, 4, OSCURO), R(X0 + AN * 0.72, V.bar, AN * 0.28, 4, AZUL));
  };
  encabezado(false);
  // tres columnas: emisor, receptor, fechas
  const colW = (AN - 36) / 3, cx = [X0, X0 + colW + 18, X0 + 2 * (colW + 18)], chars = Math.floor(colW / 4.1);
  const col = (k: number, rot: string, filas: [string, boolean][]) => { c.push(L(cx[k], cx[k] + colW, V.col, 0.8, 0.1), T(cx[k], V.col + 10, rot, 6.5, false, 0.45)); let y = V.col + 21; for (const [t, neg] of filas) for (const s of envolver(t, chars)) { c.push(T(cx[k], y, s, 7.5, neg)); y += V.paso; } return y; };
  const y1 = col(0, "Emisor", [[comercial, true], [d.empresa, false], [`NIT ${d.nit}`, false], [`Establecimiento ${x?.establecimiento || "1"}${x?.direccion ? ` · ${x.direccion}` : ""}`, false]]);
  const y2 = col(1, "Receptor", [[d.receptor, true], [d.receptorId, false], ...(x?.receptorDireccion ? [[x.receptorDireccion, false] as [string, boolean]] : [])]);
  const y3 = col(2, "Fechas y moneda", [[`Emisión ${fechaHora(x?.fechaEmision || d.fecha)}`, false], ...(d.certificador?.fecha ? [[`Certificación ${fechaHora(d.certificador.fecha)}`, false] as [string, boolean]] : []), [`Moneda ${x?.moneda || "GTQ"}`, false]]);
  let t = Math.max(y1, y2, y3) + 8;
  c.push(T(X0, t, "Autorización", 6.5, false, 0.45), T(X0, t + 11, String(d.autorizacion), 8.5, true));
  if (d.tipo?.origen) { c.push(T(cx[1] + colW / 2, t, "Documento que se ajusta", 6.5, false, 0.45), T(cx[1] + colW / 2, t + 11, `${d.tipo.origen.tipo} · Serie ${d.tipo.origen.serie} · No. ${d.tipo.origen.numero} · ${d.tipo.origen.fecha}`, 7.5, true)); if (d.tipo.origen.motivo) c.push(T(cx[1] + colW / 2, t + 21, `Motivo: ${d.tipo.origen.motivo}`.slice(0, 70), 7.5)); }
  t += mc ? 26 : 32;
  // tabla de ítems
  const CC = { cant: X0 + 20, desc: X0 + 34, bs: X0 + 318, pu: X0 + 400, des: X0 + 462, tot: X1 - 6 };
  const cabTabla = () => { c.push(R(X0, t, AN, 16, OSCURO), TDF(CC.cant, t + 11, "Cant.", 7, true, 1), T(CC.desc, t + 11, "Descripción", 7, true, 1), T(CC.bs - 6, t + 11, "B/S", 7, true, 1), TDF(CC.pu, t + 11, "P. unitario", 7, true, 1), TDF(CC.des, t + 11, "Descuento", 7, true, 1), TDF(CC.tot, t + 11, "Total", 7, true, 1)); t += 16; };
  cabTabla();
  const limite = H - V.lim;
  d.lineas.forEach((l, k) => {
    const partes = envolver(l.descripcion, 58), alto = Math.max(1, partes.length) * 10 + (mc ? 5 : 9);
    if (t + alto > limite) { c = []; paginas.push(c); encabezado(true); t = V.cont; cabTabla(); }
    if (k % 2 === 1) c.push(R(X0, t, AN, alto, GRIS_F));
    const yb = t + (mc ? 10 : 12); c.push(TDF(CC.cant, yb, l.cantidad.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), 8));
    partes.forEach((s, j) => c.push(T(CC.desc, yb + j * 10, s, 8)));
    c.push(T(CC.bs, yb, (l.bs ?? "").slice(0, 1), 8), TDF(CC.pu, yb, a2(l.precio).replace(/\B(?=(\d{3})+(?!\d))/g, ","), 8), TDF(CC.des, yb, a2(l.descuento ?? "0"), 8), TDF(CC.tot, yb, a2(l.neto).replace(/\B(?=(\d{3})+(?!\d))/g, ","), 8));
    t += alto;
  });
  c.push(L(X0, X1, t, 0.5, 0.75));
  const altoTotales = mc ? 16 + (2 + fiscal.impuestos.length) * 12 + 22 : 40 + fiscal.impuestos.length * 14 + 30, altoFrases = mc ? 24 + fiscal.frases.length * 18 : 30 + fiscal.frases.length * 22;
  if (t + Math.max(altoTotales, altoFrases) + (mc ? 4 : 20) > H - V.tot) { c = []; paginas.push(c); encabezado(true); t = V.cont; }
  // izquierda: total en letras y frases (texto oficial del catálogo SAT); derecha: importes del XML
  const yIni = t + (mc ? 14 : 18); let yi = yIni;
  c.push(T(X0, yi, "Total en letras", 6.5, false, 0.45)); yi += 10;
  for (const s of envolver(totalEnLetras(fiscal.total), 60)) { c.push(T(X0, yi, s, 7.5, true)); yi += 10; }
  if (fiscal.frases.length) { yi += 8; c.push(T(X0, yi, "Frases", 6.5, false, 0.45)); yi += 10; for (const fr of fiscal.frases) for (const s of envolver(fr, 64)) { c.push(T(X0, yi, s, 7.5)); yi += 10; } }
  for (const a of fiscal.abonos ?? []) { c.push(T(X0, yi, `Abono ${a.numero}: ${q(a.monto)} · vence ${a.vencimiento.split("-").reverse().join("/")}`, 7.5)); yi += 10; }
  const XR = X0 + AN * 0.62; let yr = yIni;
  const fila = (et: string, v: string) => { c.push(T(XR, yr, et, 8), TDF(X1, yr, v, 8)); yr += mc ? 12 : 14; };
  fila("Subtotal", q(a2(d.subtotal))); fila("Descuentos", q(a2(d.descuento)));
  for (const im of fiscal.impuestos) fila(im.nombre === "IVA" ? "IVA 12 % (incluido)" : im.nombre.slice(0, 22), q(a2(im.monto)));
  c.push(R(XR - 6, yr - 4, X1 - XR + 6, 20, AZUL), T(XR, yr + 10, "TOTAL", 9, true, 1), TDF(X1 - 6, yr + 10, q(a2(fiscal.total)), 9, true, 1));
  // pie: QR del verificador de la SAT y datos del certificador (del XML); procesado por Nexa
  const pieTop = H - V.pie, lado = V.qr, ap = mc ? 7 : 8;
  const pie: Cmd[] = [R(X0, pieTop, AN, lado + 2 * ap, GRIS_F)];
  if (d.qr) pie.push(qrCmd(d.qr, X0 + 10, pieTop + ap, lado, false).cmd);
  const tx = X0 + (d.qr ? lado + 24 : 12); let yp = pieTop + (mc ? 16 : 26);
  if (d.certificador) { pie.push(T(tx, yp, `Certificador: ${d.certificador.nombre}${d.certificador.nit ? ` · NIT ${d.certificador.nit}` : ""}`.slice(0, 80), 7, true)); yp += 11; }
  pie.push(T(tx, yp, `Autorización ${d.autorizacion}`, 6.5, false, 0.3)); yp += 10;
  pie.push(T(tx, yp, `Serie ${d.serie} · Número ${d.numero}${d.certificador?.fecha ? ` · Certificado el ${fechaHora(d.certificador.fecha)}` : ""}`, 6.5, false, 0.3)); yp += 12;
  if (d.qr) { pie.push(T(tx, yp, "Verifica este documento escaneando el código QR en el portal de la SAT.", 6, false, 0.45)); yp += 9; }
  pie.push(T(tx, yp, "Representación impresa de un Documento Tributario Electrónico (FEL) certificado.", 6, false, 0.45));
  // franja final (opción 3, Carlos 11-dic-2026): «Procesado por» + logotipo OFICIAL de Nexa + invitación y teléfono de contacto, separada de los datos de la SAT y del certificador
  const fTop = pieTop + lado + 2 * ap + (mc ? 4 : 8), lg = mc ? 14 : 16, ym = fTop + (mc ? 3 : 6) + lg / 2;
  pie.push(L(X0, X1, fTop, 0.5, 0.8));
  pie.push(...franjaNexa((W) => W / 2, ym, lg, mc ? 6.5 : 7.5, W));
  const n = paginas.length, num = (k: number): Cmd => (h) => TDF(X1, mc ? 16 : 24, `Hoja ${k + 1} de ${n}`, mc ? 6 : 7, false, 0.45)(h);   // arriba a la derecha: el pie lleva la franja de Nexa
  return ensamblarN(W, H, paginas.map((cm, k) => [...cm, ...(k === n - 1 ? pie : []), ...(n > 1 ? [num(k)] : [])]), [LOGO_NEXA_COLOR]);
}

// ───────── Ticket OFICIAL · estilo «Centrado» del catálogo, a juego con «H · Corporativa» ─────────
// Solo negro (térmica): nombre comercial arriba, datos fiscales del XML certificado, QR grande, certificador y «Procesado por» con el logotipo OFICIAL de Nexa (Carlos, 11-dic-2026).
/** Franja «Procesado por [logo] Nexa · ¿Te gusta esta factura? Pide Nexa para tu negocio · Tel. 4226 5795», centrada en `cx(W)` a la altura media `ym`. */
const LEMA_NEXA = "¿Te gusta esta factura? Pide Nexa para tu negocio", TEL_NEXA = "Tel. 4226 5795";
function franjaNexa(cx: (W: number) => number, ym: number, lg: number, tam: number, W: number): Cmd[] {
  const p1 = "Procesado por", p2 = "Nexa", p3 = `·  ${LEMA_NEXA}  ·`, p4 = TEL_NEXA, sep = 5;
  const a1 = anchoF(p1, tam), a2 = anchoF(p2, tam + 2, true), a3 = anchoF(p3, tam), a4 = anchoF(p4, tam, true), tot = a1 + sep + lg + 4 + a2 + sep + a3 + sep + a4;
  let x = cx(W) - tot / 2; const yb = ym + tam * 0.36, out: Cmd[] = [];
  out.push(T(x, yb, p1, tam, false, 0.35)); x += a1 + sep; out.push(IMG(0, x, ym - lg / 2, lg)); x += lg + 4; out.push(T(x, ym + (tam + 2) * 0.36, p2, tam + 2, true)); x += a2 + sep;
  out.push(T(x, yb, p3, tam, false, 0.25)); x += a3 + sep; out.push(T(x, yb, p4, tam, true)); return out;
}

function ticketCorporativo(d: DatosPdf, W: number): Uint8Array {
  const M = W < 200 ? 6 : 8, X2 = W - M, U = X2 - M, chico = W < 200, c: Cmd[] = [], x = d.xml, fiscal = d.fiscal!;
  const titulo = (d.tipo?.titulo ?? "Factura").toUpperCase(), comercial = x?.comercial || d.empresa;
  let t = 10;
  const n = (tam: number, neg = false) => Math.max(10, Math.floor(U / (tam * (neg ? 0.56 : 0.52))));
  const centro = (txt: string, tam: number, neg = false, gris = 0, paso = tam + 2.5) => { for (const s of envolver(txt, n(tam, neg))) { c.push(T(Math.max(M, (W - anchoF(s, tam, neg)) / 2), t + tam, s, tam, neg, gris)); t += paso; } };
  const izq = (txt: string, tam: number, neg = false, gris = 0, paso = tam + 2.5) => { for (const s of envolver(txt, n(tam, neg))) { c.push(T(M, t + tam, s, tam, neg, gris)); t += paso; } };
  const kv = (k: string, v: string, tam = 7.5, neg = false) => { c.push(T(M, t + tam, k, tam), TDF(X2, t + tam, v, tam, true)); t += tam + (neg ? 5 : 3); };
  const raya = (g = 0.6) => { t += 3; c.push(L(M, X2, t, g, 0)); t += 6; };
  if (d.anulacion) { c.push(R(M, t, U, 20, "0 0 0"), T(M + 6, t + 14, d.anulacion === "anulado" ? "DOCUMENTO ANULADO" : "ANULACION PENDIENTE", 9.5, true, 1)); t += 24;
    if (d.fechaAnulacion && d.anulacion === "anulado") { centro(`Anulado el ${d.fechaAnulacion}`, 7.5, true); t += 2; } }
  centro(comercial, chico ? 10 : 11.5, true, 0, chico ? 12 : 13.5);
  if (d.empresa && d.empresa !== comercial) centro(d.empresa, 7.5);
  centro(`NIT ${d.nit}`, 7.5);
  centro(`Establecimiento ${x?.establecimiento || "1"}${x?.direccion ? ` · ${x.direccion}` : ""}`, 6.5, false, 0.2);
  raya();
  centro(titulo, chico ? 10.5 : 12, true, 0, chico ? 13 : 14.5); centro("Documento Tributario Electrónico", 6.5, false, 0.2); t += 3;
  kv("Serie", String(d.serie)); kv("Número", String(d.numero));
  izq("Autorización", 7.5); izq(String(d.autorizacion), chico ? 6.5 : 7, true, 0, chico ? 8.5 : 9);
  kv("Emisión", fechaHora(x?.fechaEmision || d.fecha));
  if (d.certificador?.fecha) kv("Certificación", fechaHora(d.certificador.fecha));
  kv("Moneda", x?.moneda || "GTQ");
  raya();
  izq(d.receptor, 8, true); izq(d.receptorId, 7.5); if (x?.receptorDireccion) izq(x.receptorDireccion, 7);
  if (d.tipo?.origen) { t += 2; izq(`Ajusta a: ${d.tipo.origen.tipo} · Serie ${d.tipo.origen.serie} · No. ${d.tipo.origen.numero} (${d.tipo.origen.fecha})`, 7, true); if (d.tipo.origen.motivo) izq(`Motivo: ${d.tipo.origen.motivo}`, 7); }
  raya();
  for (const l of d.lineas.slice(0, 200)) {
    izq(l.descripcion, 7.5, true);
    const iz = `${l.cantidad.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") || "0"} x ${q(a2(l.precio))}${l.bs ? ` · ${l.bs.slice(0, 1)}` : ""}`, nt = q(a2(l.neto));
    if (M + ancho(iz, 7.5) + ancho(nt, 7.5) + 12 > X2) { c.push(T(M, t + 7.5, iz, 7.5), TDF(X2, t + 18, nt, 7.5, true)); t += 23; }
    else { c.push(T(M, t + 7.5, iz, 7.5), TDF(X2, t + 7.5, nt, 7.5, true)); t += 12; }
  }
  raya();
  kv("Subtotal", q(a2(d.subtotal))); kv("Descuentos", q(a2(d.descuento)));
  for (const im of fiscal.impuestos) kv(im.nombre === "IVA" ? "IVA 12 % (incluido)" : im.nombre.slice(0, 24), q(a2(im.monto)));
  t += 2; c.push(L(M, X2, t, 1.6, 0)); t += 3; const tt = chico ? 11 : 13; c.push(T(M, t + tt, "TOTAL", tt, true), TDF(X2, t + tt, q(a2(fiscal.total)), tt, true)); t += tt + 5; c.push(L(M, X2, t, 1.6, 0)); t += 5;
  izq(totalEnLetras(fiscal.total), 6.5, false, 0.2);
  for (const a of fiscal.abonos ?? []) izq(`Abono ${a.numero}: ${q(a.monto)} · vence ${a.vencimiento.split("-").reverse().join("/")}`, 7);
  if (fiscal.frases.length) { raya(); for (const fr of fiscal.frases) centro(fr, 7, true); }
  if (d.qr) { t += 8; const lado = Math.min(140, U * 0.85), g0 = qrCmd(d.qr, 0, 0, lado, true), g = qrCmd(d.qr, (W - g0.lado) / 2, t, lado, true); c.push(g.cmd); t += g.lado + 6; centro("Verifica este documento en el portal de la SAT", chico ? 6.5 : 7.5, true); }
  raya();
  centro("Representación impresa de un Documento Tributario Electrónico (FEL) certificado.", 6.2, false, 0.25);
  if (d.certificador) { t += 1; centro(`Certificador: ${d.certificador.nombre}`, 7, true); if (d.certificador.nit) centro(`NIT ${d.certificador.nit}`, 7); }
  // «Procesado por» + logotipo oficial de Nexa, centrados
  t += 6; const lg = chico ? 14 : 16, a1 = anchoF("Procesado por", 7), a2n = anchoF("Nexa", 9.5, true), tot = a1 + 5 + lg + 4 + a2n, x0 = (W - tot) / 2;
  c.push(T(x0, t + lg / 2 + 2.5, "Procesado por", 7, false, 0.25), IMG(0, x0 + a1 + 5, t, lg), T(x0 + a1 + 5 + lg + 4, t + lg / 2 + 3.4, "Nexa", 9.5, true)); t += lg + 6;
  centro("¿Te gusta esta factura?", chico ? 7 : 7.5); centro("Pide Nexa para tu negocio", chico ? 7 : 7.5); centro(TEL_NEXA, chico ? 8.5 : 9.5, true); t += 8;
  return ensamblar(W, Math.ceil(t), c, [], [LOGO_NEXA_GRIS]);
}
